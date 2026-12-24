"""Fix an uncategorized transaction from Home Assistant's Repairs."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant import data_entry_flow
from homeassistant.components.repairs import RepairsFlow
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import selector

from .api import transfer_candidates
from .const import DEFAULT_ALLOW_EDITS, OPT_ALLOW_EDITS


class CategorizeFlow(RepairsFlow):
    """Pick a category, or the other side of a transfer."""

    def __init__(self, data: dict[str, Any]) -> None:
        self._data = data

    async def async_step_init(
        self, user_input: dict[str, str] | None = None
    ) -> data_entry_flow.FlowResult:
        return await self.async_step_choose()

    @staticmethod
    def _options(coordinator, transaction_id: str) -> list:
        rows = coordinator.data["transactions"]
        return [
            selector.SelectOptionDict(
                value=f"category:{c['id']}", label=f"{c['group']}: {c['name']}"
            )
            for c in coordinator.data["categories"]
            if not c["hidden"]
        ] + [
            selector.SelectOptionDict(
                value=f"transfer:{t['id']}",
                label=f"Transfer with {t['account']} on {t['date']} ({t['payee'] or 'no payee'})",
            )
            for t in transfer_candidates(rows, transaction_id)[:5]
        ]

    async def async_step_choose(
        self, user_input: dict[str, str] | None = None
    ) -> data_entry_flow.FlowResult:
        entry = self.hass.config_entries.async_get_entry(self._data["entry_id"])
        if entry is None or entry.state is not ConfigEntryState.LOADED:
            return self.async_abort(reason="not_loaded")
        if not entry.options.get(OPT_ALLOW_EDITS, DEFAULT_ALLOW_EDITS):
            return self.async_abort(reason="edits_off")
        coordinator = entry.runtime_data
        transaction_id = self._data["transaction_id"]
        rows = coordinator.data["transactions"]
        transaction = next((t for t in rows if t["id"] == transaction_id), None)
        if transaction is None or not transaction["needs_category"]:
            return self.async_create_entry(data={})  # already dealt with

        errors: dict[str, str] = {}
        placeholders = {
            "payee": transaction["payee"] or "No payee",
            "amount": f"{transaction['amount']:.2f}",
            "date": transaction["date"],
            "account": transaction["account"],
            "error": "",
        }
        options = self._options(coordinator, transaction_id)
        if user_input is not None:
            choice = user_input["choice"]
            kind, _, item_id = choice.partition(":")
            try:
                # The search box lets any text through
                if choice not in {o["value"] for o in options}:
                    raise HomeAssistantError("Pick one of the listed choices")
                if kind == "transfer":
                    await coordinator.async_change(
                        "link_transfer", transaction_id, item_id
                    )
                else:
                    await coordinator.async_change(
                        "set_category", transaction_id, item_id
                    )
            except HomeAssistantError as err:
                errors["base"] = "failed"
                placeholders["error"] = str(err)
            else:
                return self.async_create_entry(data={})

        return self.async_show_form(
            step_id="choose",
            data_schema=vol.Schema(
                {
                    vol.Required("choice"): selector.SelectSelector(
                        selector.SelectSelectorConfig(
                            options=options,
                            mode=selector.SelectSelectorMode.DROPDOWN,
                            # What gives the list a search box you can type in
                            custom_value=True,
                        )
                    )
                }
            ),
            errors=errors,
            description_placeholders=placeholders,
        )


async def async_create_fix_flow(
    hass: HomeAssistant, issue_id: str, data: dict[str, Any] | None
) -> RepairsFlow:
    return CategorizeFlow(data or {})
