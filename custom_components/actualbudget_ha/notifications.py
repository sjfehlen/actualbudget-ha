"""Per-category notifications, each saying why it was sent."""

from __future__ import annotations

import datetime
import logging
from typing import Any

from homeassistant.components import persistent_notification
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import CONF_CURRENCY, DOMAIN, OPT_NOTIFICATIONS

_LOGGER = logging.getLogger(__name__)

REASONS = ("overspent", "low", "spent")
ALL_CATEGORIES = "*"
PERSISTENT = "persistent_notification"
DEFAULT_LOW_PERCENT = 20
SPENDING_DAYS = 14  # banks can post a purchase some days after it happens
MAX_PER_SYNC = 10
EVENT = f"{DOMAIN}_notification"


def evaluate(
    data: dict[str, Any],
    config: dict[str, Any],
    state: dict[str, list[str]],
    today: datetime.date,
    currency: str,
) -> tuple[list[dict[str, Any]], dict[str, list[str]]]:
    """Work out what is new since last time.

    A rule seen for the first time only records how things stand, so turning
    one on does not report what was already true.
    """
    month = data["months"].get(data["current_month"])
    chosen = config.get("categories", {})
    percent = config.get("low_percent", DEFAULT_LOW_PERCENT)
    old_rules = set(state.get("rules", []))
    was_active = set(state.get("active", []))
    seen = set(state.get("seen", []))
    since = (today - datetime.timedelta(days=SPENDING_DAYS)).isoformat()

    def money(value: float) -> str:
        return f"{value:,.2f} {currency}"

    rules: set[str] = set()
    active: set[str] = set()
    still_seen: set[str] = set()
    messages: list[dict[str, Any]] = []

    for group in (month or {}).get("groups", []):
        for category in group["categories"]:
            if category["hidden"]:
                continue
            reasons = set(chosen.get(category["id"], [])) | set(
                chosen.get(ALL_CATEGORIES, [])
            )
            left = category["balance"]
            spent = max(0.0, -category["spent"])
            funds = spent + max(0.0, left)

            def add(reason: str, text: str, category=category) -> None:
                messages.append(
                    {
                        "category_id": category["id"],
                        "category": category["name"],
                        "reason": reason,
                        "title": f"Budget: {category['name']}",
                        "message": text,
                    }
                )

            for reason in REASONS:
                if reason not in reasons:
                    continue
                rule = f"{category['id']}:{reason}"
                rules.add(rule)
                known = rule in old_rules

                if reason == "spent":
                    rows = [
                        t
                        for t in data["transactions"]
                        if t["category_id"] == category["id"]
                        and t["amount"] < 0
                        and not t["transfer"]
                        and t["date"] >= since
                    ]
                    still_seen.update(t["id"] for t in rows)
                    new = [t for t in rows if t["id"] not in seen]
                    if not known or not new:
                        continue
                    if len(new) == 1:
                        what = money(-new[0]["amount"])
                        if new[0]["payee"]:
                            what += f" at {new[0]['payee']}"
                    else:
                        total = -sum(t["amount"] for t in new)
                        what = f"{len(new)} purchases, {money(total)}"
                    remaining = (
                        f"{money(left)} left" if left >= 0 else f"{money(-left)} over"
                    )
                    add(reason, f"New spending: {what}. {remaining}.")
                    continue

                holds = (
                    left < 0
                    if reason == "overspent"
                    else funds > 0 and 0 <= left <= funds * percent / 100
                )
                if not holds:
                    continue
                active.add(rule)
                if not known or rule in was_active:
                    continue
                if reason == "overspent":
                    add(reason, f"Overspent: {money(-left)} over budget.")
                else:
                    add(
                        reason,
                        f"Running low: {money(left)} left "
                        f"({left / funds:.0%}, alert at {percent}%).",
                    )

    return messages, {
        "rules": sorted(rules),
        "active": sorted(active),
        "seen": sorted(still_seen),
    }


@callback
def notify_services(hass: HomeAssistant) -> list[str]:
    """The notify actions a message can be sent to."""
    services = hass.services.async_services().get("notify", {})
    return sorted(s for s in services if s not in ("send_message", PERSISTENT))


async def async_send(
    hass: HomeAssistant, targets: list[str], title: str, message: str
) -> None:
    for target in targets:
        if target == PERSISTENT:
            persistent_notification.async_create(hass, message, title)
        elif hass.services.has_service("notify", target):
            try:
                await hass.services.async_call(
                    "notify",
                    target,
                    {"title": title, "message": message},
                    blocking=True,
                )
            except Exception:
                _LOGGER.warning("Could not notify through %s", target, exc_info=True)
        else:
            _LOGGER.warning("notify.%s does not exist", target)


class Notifier:
    """Checks one budget after each sync, remembering what it has reported."""

    def __init__(self, hass: HomeAssistant, entry) -> None:
        self.hass = hass
        self.entry = entry
        self._store: Store = Store(hass, 1, f"{DOMAIN}.{entry.entry_id}.notifications")
        self._state: dict[str, list[str]] = {}

    async def async_load(self) -> None:
        self._state = await self._store.async_load() or {}

    async def async_remove(self) -> None:
        await self._store.async_remove()

    @callback
    def async_check(self) -> None:
        coordinator = self.entry.runtime_data
        if not coordinator.last_update_success:
            return
        config = self.entry.options.get(OPT_NOTIFICATIONS, {})
        messages, state = evaluate(
            coordinator.data,
            config,
            self._state,
            dt_util.now().date(),
            self.entry.data[CONF_CURRENCY],
        )
        if state != self._state:
            self._state = state
            self._store.async_delay_save(lambda: self._state, 1)
        if not messages:
            return

        for item in messages:
            self.hass.bus.async_fire(EVENT, {"entry_id": self.entry.entry_id, **item})
        targets = config.get("targets", [])
        if len(messages) > MAX_PER_SYNC:
            rest = messages[MAX_PER_SYNC - 1 :]
            messages = messages[: MAX_PER_SYNC - 1] + [
                {
                    "title": "Budget",
                    "message": f"{len(rest)} more: "
                    + ", ".join(sorted({m["category"] for m in rest})),
                }
            ]
        for item in messages:
            self.entry.async_create_task(
                self.hass,
                async_send(self.hass, targets, item["title"], item["message"]),
            )
