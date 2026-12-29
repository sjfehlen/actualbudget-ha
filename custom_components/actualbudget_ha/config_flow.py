"""Config flow for Actual Budget."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

import voluptuous as vol
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.core import callback
from homeassistant.helpers import selector
from homeassistant.util import dt as dt_util

from .api import ActualClient, ActualClientError, list_budgets
from .const import (
    CONF_API_KEY,
    CONF_CURRENCY,
    CONF_ENCRYPTION_PASSWORD,
    CONF_FILE_ID,
    CONF_URL,
    CONF_VERIFY_SSL,
    DEFAULT_ADMIN_ONLY,
    DEFAULT_ALLOW_EDITS,
    DEFAULT_REPAIRS,
    DEFAULT_SCAN_INTERVAL,
    DOMAIN,
    OPT_ADMIN_ONLY,
    OPT_ALLOW_EDITS,
    OPT_REPAIRS,
    OPT_SCAN_INTERVAL,
)

PASSWORD = selector.TextSelector(
    selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
)


def _server_schema(defaults: Mapping[str, Any]) -> vol.Schema:
    return vol.Schema(
        {
            vol.Required(CONF_URL, default=defaults.get(CONF_URL, "")): str,
            vol.Required(CONF_API_KEY): PASSWORD,
            vol.Required(
                CONF_VERIFY_SSL, default=defaults.get(CONF_VERIFY_SSL, True)
            ): bool,
        }
    )


def _clean(user_input: dict[str, Any]) -> dict[str, Any]:
    return {
        **user_input,
        CONF_URL: user_input[CONF_URL].strip().rstrip("/"),
        CONF_API_KEY: user_input[CONF_API_KEY].strip(),
    }


class ActualBudgetConfigFlow(ConfigFlow, domain=DOMAIN):
    """Add a budget: server and API key, then which budget."""

    VERSION = 1

    def __init__(self) -> None:
        self._server: dict[str, Any] = {}
        self._budgets: list[dict[str, Any]] = []

    async def _async_list(self, server: dict[str, Any]) -> list[dict[str, Any]]:
        return await self.hass.async_add_executor_job(
            list_budgets,
            server[CONF_URL],
            server[CONF_API_KEY],
            server[CONF_VERIFY_SSL],
        )

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            self._server = _clean(user_input)
            try:
                self._budgets = await self._async_list(self._server)
            except ActualClientError as err:
                errors["base"] = err.key
            else:
                if self._budgets:
                    return await self.async_step_budget()
                errors["base"] = "no_budgets"
        return self.async_show_form(
            step_id="user", data_schema=_server_schema(user_input or {}), errors=errors
        )

    async def async_step_budget(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            budget = next(
                b for b in self._budgets if b["file_id"] == user_input[CONF_FILE_ID]
            )
            await self.async_set_unique_id(budget["file_id"])
            self._abort_if_unique_id_configured()
            data = {**self._server, **user_input}
            data[CONF_CURRENCY] = data[CONF_CURRENCY].strip().upper()
            client = ActualClient(
                data[CONF_URL],
                data[CONF_API_KEY],
                data[CONF_FILE_ID],
                self.hass.config.path(DOMAIN, data[CONF_FILE_ID]),
                data[CONF_VERIFY_SSL],
                data.get(CONF_ENCRYPTION_PASSWORD),
            )
            try:
                if not re.fullmatch("[A-Z]{3}", data[CONF_CURRENCY]):
                    errors[CONF_CURRENCY] = "invalid_currency"
                elif budget["encrypted"] and not data.get(CONF_ENCRYPTION_PASSWORD):
                    errors["base"] = "encryption_failed"
                else:
                    await self.hass.async_add_executor_job(
                        client.fetch, dt_util.now().date()
                    )
            except ActualClientError as err:
                errors["base"] = err.key
            finally:
                await self.hass.async_add_executor_job(client.close)
            if not errors:
                return self.async_create_entry(title=budget["name"], data=data)

        options = [
            selector.SelectOptionDict(value=b["file_id"], label=b["name"])
            for b in self._budgets
        ]
        return self.async_show_form(
            step_id="budget",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        CONF_FILE_ID, default=options[0]["value"]
                    ): selector.SelectSelector(
                        selector.SelectSelectorConfig(options=options)
                    ),
                    vol.Required(CONF_CURRENCY, default=self.hass.config.currency): str,
                    vol.Optional(CONF_ENCRYPTION_PASSWORD): PASSWORD,
                }
            ),
            errors=errors,
        )

    async def _async_update_server(
        self,
        entry: ConfigEntry,
        step_id: str,
        user_input: dict[str, Any] | None,
        schema,
    ) -> ConfigFlowResult:
        """Shared by reauth and reconfigure: check the key still reaches the budget."""
        errors: dict[str, str] = {}
        if user_input is not None:
            data = _clean({**entry.data, **user_input})
            try:
                budgets = await self._async_list(data)
            except ActualClientError as err:
                errors["base"] = err.key
            else:
                if any(b["file_id"] == entry.data[CONF_FILE_ID] for b in budgets):
                    self.hass.config_entries.async_update_entry(entry, data=data)
                    self.hass.config_entries.async_schedule_reload(entry.entry_id)
                    return self.async_abort(reason=f"{self.source}_successful")
                errors["base"] = "budget_not_found"
        return self.async_show_form(
            step_id=step_id,
            data_schema=schema,
            errors=errors,
            description_placeholders={"name": entry.title},
        )

    async def async_step_reauth(
        self, entry_data: Mapping[str, Any]
    ) -> ConfigFlowResult:
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        return await self._async_update_server(
            self._get_reauth_entry(),
            "reauth_confirm",
            user_input,
            vol.Schema({vol.Required(CONF_API_KEY): PASSWORD}),
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        entry = self._get_reconfigure_entry()
        return await self._async_update_server(
            entry, "reconfigure", user_input, _server_schema(entry.data)
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return ActualBudgetOptionsFlow()


class ActualBudgetOptionsFlow(OptionsFlow):
    """Sync interval and what the panel allows."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if user_input is not None:
            # Keep what only the panel edits, such as notifications
            return self.async_create_entry(
                data={**self.config_entry.options, **user_input}
            )
        options = self.config_entry.options
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        OPT_SCAN_INTERVAL,
                        default=options.get(OPT_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL),
                    ): vol.All(vol.Coerce(int), vol.Range(min=1, max=1440)),
                    vol.Required(
                        OPT_ADMIN_ONLY,
                        default=options.get(OPT_ADMIN_ONLY, DEFAULT_ADMIN_ONLY),
                    ): bool,
                    vol.Required(
                        OPT_ALLOW_EDITS,
                        default=options.get(OPT_ALLOW_EDITS, DEFAULT_ALLOW_EDITS),
                    ): bool,
                    vol.Required(
                        OPT_REPAIRS,
                        default=options.get(OPT_REPAIRS, DEFAULT_REPAIRS),
                    ): bool,
                }
            ),
        )
