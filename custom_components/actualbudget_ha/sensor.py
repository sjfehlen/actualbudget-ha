"""Sensors for accounts, budget categories and budget totals."""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import CONF_CURRENCY, CONF_FILE_ID, CONF_URL, DOMAIN
from .coordinator import ActualBudgetConfigEntry, ActualBudgetCoordinator


def _current(data: dict[str, Any]) -> dict[str, Any] | None:
    return data["months"].get(data["current_month"])


def _categories(month: dict[str, Any] | None):
    for group in (month or {}).get("groups", []):
        yield from group["categories"]


# key, name, monetary, value
SUMMARIES = (
    ("net_worth", "Net worth", True, lambda d: d["net_worth"]),
    ("to_budget", "To budget", True, lambda d: (_current(d) or {}).get("to_budget")),
    (
        "budgeted",
        "Budgeted this month",
        True,
        lambda d: (_current(d) or {}).get("budgeted"),
    ),
    (
        "spent",
        "Spent this month",
        True,
        lambda d: None if _current(d) is None else round(-_current(d)["spent"], 2),
    ),
    (
        "overspent",
        "Overspent categories",
        False,
        lambda d: sum(1 for c in _categories(_current(d)) if c["balance"] < 0),
    ),
    (
        "uncategorized",
        "Uncategorized transactions",
        False,
        lambda d: d["uncategorized"],
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ActualBudgetConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    coordinator = entry.runtime_data
    async_add_entities(
        [
            LastSyncSensor(coordinator),
            *(SummarySensor(coordinator, *summary) for summary in SUMMARIES),
        ]
    )
    known: set[str] = set()

    @callback
    def add_new() -> None:
        """Add accounts and categories as they appear in the budget."""
        data = coordinator.data
        new: list[SensorEntity] = []
        for account in data["accounts"]:
            if account["id"] not in known:
                known.add(account["id"])
                new.append(AccountSensor(coordinator, account))
        for category in data["categories"]:
            if (
                category["id"] not in known
                and not category["hidden"]
                and not category["is_income"]
            ):
                known.add(category["id"])
                new.append(CategorySensor(coordinator, category))
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(coordinator.async_add_listener(add_new))


class ActualBudgetEntity(CoordinatorEntity[ActualBudgetCoordinator], SensorEntity):
    _attr_has_entity_name = True

    def __init__(self, coordinator: ActualBudgetCoordinator, key: str) -> None:
        super().__init__(coordinator)
        entry = coordinator.config_entry
        file_id = entry.data[CONF_FILE_ID]
        self._attr_unique_id = f"{file_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, file_id)},
            name=entry.title,
            manufacturer="Actual Budget",
            entry_type=DeviceEntryType.SERVICE,
            configuration_url=entry.data[CONF_URL],
        )

    def _monetary(self) -> None:
        self._attr_device_class = SensorDeviceClass.MONETARY
        self._attr_state_class = SensorStateClass.TOTAL
        self._attr_native_unit_of_measurement = self.coordinator.config_entry.data[
            CONF_CURRENCY
        ]
        self._attr_suggested_display_precision = 2


class AccountSensor(ActualBudgetEntity):
    _attr_icon = "mdi:bank"

    def __init__(self, coordinator, account: dict[str, Any]) -> None:
        super().__init__(coordinator, f"account_{account['id']}")
        self._id = account["id"]
        self._attr_name = account["name"]
        self._monetary()

    def _account(self) -> dict[str, Any] | None:
        return next(
            (a for a in self.coordinator.data["accounts"] if a["id"] == self._id), None
        )

    @property
    def available(self) -> bool:
        return super().available and self._account() is not None

    @property
    def native_value(self) -> float | None:
        account = self._account()
        return account and account["balance"]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        account = self._account()
        if account is None:
            return {}
        return {"off_budget": account["off_budget"], "closed": account["closed"]}


class CategorySensor(ActualBudgetEntity):
    """What is left in a budget category, including carried-over money."""

    _attr_icon = "mdi:cash-multiple"

    def __init__(self, coordinator, category: dict[str, Any]) -> None:
        super().__init__(coordinator, f"category_{category['id']}")
        self._id = category["id"]
        self._attr_name = f"{category['name']} budget"
        self._monetary()

    def _category(self, month: str) -> dict[str, Any] | None:
        data = self.coordinator.data["months"].get(month)
        return next((c for c in _categories(data) if c["id"] == self._id), None)

    @property
    def available(self) -> bool:
        return (
            super().available
            and self._category(self.coordinator.data["current_month"]) is not None
        )

    @property
    def native_value(self) -> float | None:
        category = self._category(self.coordinator.data["current_month"])
        return category and category["balance"]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        current = self.coordinator.data["current_month"]
        earlier = sorted(m for m in self.coordinator.data["months"] if m < current)
        attrs: dict[str, Any] = {}
        for prefix, month in (
            ("current", current),
            *(("previous", m) for m in earlier[-1:]),
        ):
            if category := self._category(month):
                attrs[f"{prefix}_month"] = month
                attrs[f"{prefix}_budgeted"] = category["budgeted"]
                attrs[f"{prefix}_spent"] = category["spent"]
        return attrs


class SummarySensor(ActualBudgetEntity):
    def __init__(self, coordinator, key, name, monetary, value) -> None:
        super().__init__(coordinator, key)
        self._attr_name = name
        self._value = value
        if monetary:
            self._monetary()
        else:
            self._attr_state_class = SensorStateClass.MEASUREMENT

    @property
    def native_value(self):
        return self._value(self.coordinator.data)


class LastSyncSensor(ActualBudgetEntity):
    _attr_device_class = SensorDeviceClass.TIMESTAMP
    _attr_name = "Last sync"

    def __init__(self, coordinator) -> None:
        super().__init__(coordinator, "last_sync")

    @property
    def available(self) -> bool:
        return True

    @property
    def native_value(self):
        return self.coordinator.last_sync

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {"syncing": self.coordinator.syncing}
