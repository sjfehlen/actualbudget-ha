"""DataUpdateCoordinator for Actual Budget."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed, HomeAssistantError
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .api import ActualClient, ActualClientError, InvalidAuth
from .const import DEFAULT_SCAN_INTERVAL, OPT_SCAN_INTERVAL, SIGNAL_UPDATED

_LOGGER = logging.getLogger(__name__)

type ActualBudgetConfigEntry = ConfigEntry[ActualBudgetCoordinator]


class ActualBudgetCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Holds the latest snapshot of one budget."""

    config_entry: ActualBudgetConfigEntry

    def __init__(
        self, hass: HomeAssistant, entry: ActualBudgetConfigEntry, client: ActualClient
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=f"Actual Budget {entry.title}",
            update_interval=timedelta(
                minutes=entry.options.get(OPT_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL)
            ),
        )
        self.client = client
        self.last_sync: datetime | None = None
        self.syncing = False

    async def _async_update_data(self) -> dict[str, Any]:
        try:
            data = await self.hass.async_add_executor_job(
                self.client.fetch, dt_util.now().date()
            )
        except InvalidAuth as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except ActualClientError as err:
            raise UpdateFailed(str(err)) from err
        self.last_sync = dt_util.utcnow()
        return data

    async def async_change(self, method: str, *args: Any) -> Any:
        """Run a client method that changes the budget and publish the result."""
        self._set_syncing(True)
        try:
            data, result = await self.hass.async_add_executor_job(
                getattr(self.client, method), dt_util.now().date(), *args
            )
        except InvalidAuth as err:
            self.config_entry.async_start_reauth(self.hass)
            raise HomeAssistantError(str(err)) from err
        except ActualClientError as err:
            raise HomeAssistantError(str(err)) from err
        else:
            self.last_sync = dt_util.utcnow()
            self.async_set_updated_data(data)
            return result
        finally:
            self._set_syncing(False)

    def _set_syncing(self, value: bool) -> None:
        self.syncing = value
        self.async_update_listeners()
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)
