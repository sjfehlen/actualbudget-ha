"""The Actual Budget integration."""

from __future__ import annotations

import shutil
from datetime import timedelta
from pathlib import Path

import voluptuous as vol
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.typing import ConfigType

from . import panel, panel_api, problem_repairs
from .api import ActualClient
from .const import (
    CONF_API_KEY,
    CONF_ENCRYPTION_PASSWORD,
    CONF_FILE_ID,
    CONF_URL,
    CONF_VERIFY_SSL,
    DEFAULT_ADMIN_ONLY,
    DEFAULT_SCAN_INTERVAL,
    DOMAIN,
    OPT_ADMIN_ONLY,
    OPT_SCAN_INTERVAL,
    SIGNAL_UPDATED,
)
from .coordinator import ActualBudgetConfigEntry, ActualBudgetCoordinator
from .notifications import Notifier

PLATFORMS = [Platform.SENSOR]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
ATTR_CONFIG_ENTRY_ID = "config_entry_id"


def _data_dir(hass: HomeAssistant, file_id: str) -> Path:
    return Path(hass.config.path(DOMAIN, file_id))


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the actions, the panel's files and its websocket commands."""

    async def handle(call: ServiceCall) -> None:
        entry = hass.config_entries.async_get_entry(call.data[ATTR_CONFIG_ENTRY_ID])
        if (
            entry is None
            or entry.domain != DOMAIN
            or entry.state is not ConfigEntryState.LOADED
        ):
            raise ServiceValidationError("That Actual Budget instance is not loaded")
        coordinator: ActualBudgetCoordinator = entry.runtime_data
        if call.service == "bank_sync":
            await coordinator.async_change("bank_sync")
        else:
            await coordinator.async_refresh()

    schema = vol.Schema({vol.Required(ATTR_CONFIG_ENTRY_ID): str})
    for service in ("bank_sync", "budget_sync"):
        hass.services.async_register(DOMAIN, service, handle, schema=schema)

    await panel.async_register_static(hass)
    panel_api.async_register(hass)
    return True


def _loaded_entries(hass: HomeAssistant, skip: str | None = None):
    return [
        e
        for e in hass.config_entries.async_entries(DOMAIN)
        if e.entry_id != skip and e.state is ConfigEntryState.LOADED
    ]


async def async_setup_entry(
    hass: HomeAssistant, entry: ActualBudgetConfigEntry
) -> bool:
    """Set up one budget."""
    client = ActualClient(
        entry.data[CONF_URL],
        entry.data[CONF_API_KEY],
        entry.data[CONF_FILE_ID],
        _data_dir(hass, entry.data[CONF_FILE_ID]),
        entry.data[CONF_VERIFY_SSL],
        entry.data.get(CONF_ENCRYPTION_PASSWORD),
    )
    coordinator = ActualBudgetCoordinator(hass, entry, client)
    try:
        await coordinator.async_config_entry_first_refresh()
    except Exception:
        await hass.async_add_executor_job(client.close)
        raise
    entry.runtime_data = coordinator
    notifier = Notifier(hass, entry)
    await notifier.async_load()

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    @callback
    def updated() -> None:
        problem_repairs.async_sync(hass, entry)
        notifier.async_check()
        async_dispatcher_send(hass, SIGNAL_UPDATED)

    entry.async_on_unload(coordinator.async_add_listener(updated))
    entry.async_on_unload(entry.add_update_listener(_async_apply_options))
    await _async_register_panel(hass, entry)
    updated()
    return True


async def _async_register_panel(
    hass: HomeAssistant, entry: ActualBudgetConfigEntry
) -> None:
    """The sidebar entry is admin-only if any budget asks for that."""
    admin_only = any(
        e.options.get(OPT_ADMIN_ONLY, DEFAULT_ADMIN_ONLY)
        for e in [entry, *_loaded_entries(hass, entry.entry_id)]
    )
    await panel.async_register_panel(hass, admin_only)


async def _async_apply_options(
    hass: HomeAssistant, entry: ActualBudgetConfigEntry
) -> None:
    """Apply changed options without a reload, so an open panel stays put."""
    coordinator = entry.runtime_data
    coordinator.update_interval = timedelta(
        minutes=entry.options.get(OPT_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL)
    )
    await _async_register_panel(hass, entry)
    coordinator.async_update_listeners()
    await coordinator.async_request_refresh()


async def async_unload_entry(
    hass: HomeAssistant, entry: ActualBudgetConfigEntry
) -> bool:
    """Unload one budget, removing the panel with the last one."""
    if not await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        return False
    await hass.async_add_executor_job(entry.runtime_data.client.close)
    if not _loaded_entries(hass, entry.entry_id):
        panel.async_remove_panel(hass)
    async_dispatcher_send(hass, SIGNAL_UPDATED)
    return True


async def async_remove_entry(
    hass: HomeAssistant, entry: ActualBudgetConfigEntry
) -> None:
    """Delete the local copy of the budget and its repairs."""
    problem_repairs.async_clear(hass, entry.entry_id)
    await Notifier(hass, entry).async_remove()
    await hass.async_add_executor_job(
        shutil.rmtree, _data_dir(hass, entry.data[CONF_FILE_ID]), True
    )
