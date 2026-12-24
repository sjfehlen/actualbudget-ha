"""Websocket API that feeds the Actual Budget panel."""

from __future__ import annotations

from functools import wraps
from typing import Any

import voluptuous as vol
from homeassistant.components import frontend, websocket_api
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .api import transfer_candidates
from .const import (
    CONF_CURRENCY,
    DEFAULT_ADMIN_ONLY,
    DEFAULT_ALLOW_EDITS,
    DEFAULT_REPAIRS,
    DEFAULT_SCAN_INTERVAL,
    DOMAIN,
    OPT_ADMIN_ONLY,
    OPT_ALLOW_EDITS,
    OPT_NOTIFICATIONS,
    OPT_REPAIRS,
    OPT_SCAN_INTERVAL,
    SIGNAL_UPDATED,
)
from .notifications import ALL_CATEGORIES, REASONS, async_send, notify_services

OPTION_DEFAULTS = {
    OPT_SCAN_INTERVAL: DEFAULT_SCAN_INTERVAL,
    OPT_ADMIN_ONLY: DEFAULT_ADMIN_ONLY,
    OPT_ALLOW_EDITS: DEFAULT_ALLOW_EDITS,
    OPT_REPAIRS: DEFAULT_REPAIRS,
}

MONTH = vol.Match(r"^\d{4}-(0[1-9]|1[0-2])$")
AMOUNT = vol.All(vol.Coerce(float), vol.Range(min=-1e12, max=1e12))


@callback
def _check_access(hass: HomeAssistant, connection) -> None:
    """Follow the panel's admin-only setting."""
    panel = hass.data.get(frontend.DATA_PANELS, {}).get(DOMAIN)
    if not connection.user.is_admin and (panel is None or panel.require_admin):
        raise Unauthorized


def _allow_edits(entry) -> bool:
    return entry.options.get(OPT_ALLOW_EDITS, DEFAULT_ALLOW_EDITS)


def _coordinator(hass: HomeAssistant, entry_id: str):
    entry = hass.config_entries.async_get_entry(entry_id)
    if (
        entry is None
        or entry.domain != DOMAIN
        or entry.state is not ConfigEntryState.LOADED
    ):
        raise HomeAssistantError("That budget is not loaded")
    return entry.runtime_data


@callback
def _payload(hass: HomeAssistant) -> dict[str, Any]:
    instances = []
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is not ConfigEntryState.LOADED:
            continue
        coordinator = entry.runtime_data
        data = {k: v for k, v in coordinator.data.items() if k != "transactions"}
        instances.append(
            {
                "entry_id": entry.entry_id,
                "title": entry.title,
                "currency": entry.data[CONF_CURRENCY],
                "allow_edits": _allow_edits(entry),
                "options": {**OPTION_DEFAULTS, **entry.options},
                "syncing": coordinator.syncing,
                "error": None
                if coordinator.last_update_success
                else str(coordinator.last_exception),
                "last_sync": coordinator.last_sync
                and coordinator.last_sync.isoformat(),
                "data": data,
                # Lets an open transaction list know when to reload
                "revision": coordinator.last_sync and coordinator.last_sync.timestamp(),
            }
        )
    return {"instances": instances, "notify_targets": notify_services(hass)}


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/subscribe"})
@callback
def ws_subscribe(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    _check_access(hass, connection)

    @callback
    def push() -> None:
        connection.send_message(websocket_api.event_message(msg["id"], _payload(hass)))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(
        hass, SIGNAL_UPDATED, push
    )
    connection.send_result(msg["id"])
    push()


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/transactions",
        vol.Required("entry_id"): str,
        vol.Optional("search", default=""): str,
        vol.Optional("account_id"): str,
        vol.Optional("category_id"): str,
        vol.Optional("month"): MONTH,
        vol.Optional("uncategorized", default=False): bool,
        vol.Optional("limit", default=100): vol.All(int, vol.Range(min=1, max=1000)),
    }
)
@websocket_api.async_response
async def ws_transactions(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    _check_access(hass, connection)
    rows = _coordinator(hass, msg["entry_id"]).data["transactions"]
    if account_id := msg.get("account_id"):
        rows = [t for t in rows if t["account_id"] == account_id]
    if category_id := msg.get("category_id"):
        rows = [t for t in rows if t["category_id"] == category_id]
    if month := msg.get("month"):
        rows = [t for t in rows if t["date"].startswith(month)]
    if msg["uncategorized"]:
        rows = [t for t in rows if t["needs_category"]]
    if search := msg["search"].strip().casefold():
        rows = [
            t
            for t in rows
            if search
            in f"{t['payee']} {t['category'] or ''} {t['notes']} {t['account']} {t['amount']:.2f} {t['date']}".casefold()
        ]
    connection.send_result(
        msg["id"], {"total": len(rows), "transactions": rows[: msg["limit"]]}
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/transfer_candidates",
        vol.Required("entry_id"): str,
        vol.Required("transaction_id"): str,
    }
)
@callback
def ws_transfer_candidates(
    hass: HomeAssistant, connection, msg: dict[str, Any]
) -> None:
    _check_access(hass, connection)
    rows = _coordinator(hass, msg["entry_id"]).data["transactions"]
    connection.send_result(
        msg["id"], transfer_candidates(rows, msg["transaction_id"])[:20]
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_options",
        vol.Required("entry_id"): str,
        vol.Optional(OPT_SCAN_INTERVAL): vol.All(int, vol.Range(min=1, max=1440)),
        vol.Optional(OPT_ADMIN_ONLY): bool,
        vol.Optional(OPT_ALLOW_EDITS): bool,
        vol.Optional(OPT_REPAIRS): bool,
        vol.Optional(OPT_NOTIFICATIONS): {
            vol.Required("targets"): [str],
            vol.Required("low_percent"): vol.All(int, vol.Range(min=1, max=90)),
            vol.Required("categories"): {
                vol.Any(ALL_CATEGORIES, str): [vol.In(REASONS)]
            },
        },
    }
)
@websocket_api.require_admin
@callback
def ws_set_options(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    entry = _coordinator(hass, msg["entry_id"]).config_entry
    keys = (*OPTION_DEFAULTS, OPT_NOTIFICATIONS)
    changes = {key: msg[key] for key in keys if key in msg}
    hass.config_entries.async_update_entry(entry, options={**entry.options, **changes})
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/test_notification",
        vol.Required("entry_id"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_test_notification(
    hass: HomeAssistant, connection, msg: dict[str, Any]
) -> None:
    entry = _coordinator(hass, msg["entry_id"]).config_entry
    targets = entry.options.get(OPT_NOTIFICATIONS, {}).get("targets", [])
    if not targets:
        raise HomeAssistantError("Choose where to send notifications first")
    await async_send(
        hass, targets, f"Budget: {entry.title}", "Test: notifications are working."
    )
    connection.send_result(msg["id"])


def _change_command(command: str, schema: dict, method: str, args):
    """A websocket command that changes the budget through the coordinator."""

    @websocket_api.websocket_command(
        {
            vol.Required("type"): f"{DOMAIN}/{command}",
            vol.Required("entry_id"): str,
            **schema,
        }
    )
    @websocket_api.async_response
    @wraps(args)
    async def handler(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
        _check_access(hass, connection)
        coordinator = _coordinator(hass, msg["entry_id"])
        if method is None:
            await coordinator.async_refresh()
            if not coordinator.last_update_success:
                raise HomeAssistantError(str(coordinator.last_exception))
        else:
            if not _allow_edits(coordinator.config_entry):
                raise HomeAssistantError(
                    "Changes are turned off in this budget's options"
                )
            result = await coordinator.async_change(method, *args(msg))
            return connection.send_result(msg["id"], result)
        connection.send_result(msg["id"])

    return handler


COMMANDS = (
    ws_subscribe,
    ws_transactions,
    ws_transfer_candidates,
    ws_set_options,
    ws_test_notification,
    _change_command(
        "link_transfer",
        {vol.Required("first_id"): str, vol.Required("second_id"): str},
        "link_transfer",
        lambda msg: (msg["first_id"], msg["second_id"]),
    ),
    _change_command("sync", {}, None, lambda msg: ()),
    _change_command("bank_sync", {}, "bank_sync", lambda msg: ()),
    _change_command(
        "set_budget",
        {
            vol.Required("month"): MONTH,
            vol.Required("category_id"): str,
            vol.Required("amount"): AMOUNT,
        },
        "set_budget",
        lambda msg: (msg["month"], msg["category_id"], msg["amount"]),
    ),
    _change_command(
        "set_category",
        {
            vol.Required("transaction_id"): str,
            vol.Required("category_id"): vol.Any(str, None),
        },
        "set_category",
        lambda msg: (msg["transaction_id"], msg["category_id"]),
    ),
    _change_command(
        "add_transaction",
        {
            vol.Required("account_id"): str,
            vol.Required("date"): cv.date,
            vol.Required("amount"): AMOUNT,
            vol.Optional("payee", default=""): str,
            vol.Optional("category_id"): vol.Any(str, None),
            vol.Optional("notes", default=""): str,
        },
        "add_transaction",
        lambda msg: (
            msg["account_id"],
            msg["date"],
            msg["amount"],
            msg["payee"],
            msg.get("category_id"),
            msg["notes"],
        ),
    ),
)


@callback
def async_register(hass: HomeAssistant) -> None:
    for command in COMMANDS:
        websocket_api.async_register_command(hass, command)
