"""One repair per uncategorized transaction, when the option is on."""

from __future__ import annotations

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import issue_registry as ir

from .const import (
    CONF_CURRENCY,
    DEFAULT_ALLOW_EDITS,
    DEFAULT_REPAIRS,
    DOMAIN,
    OPT_ALLOW_EDITS,
    OPT_REPAIRS,
)

MAX_REPAIRS = 50  # newest first; the rest appear as these are dealt with


def _prefix(entry_id: str) -> str:
    return f"uncategorized_{entry_id}_"


@callback
def async_clear(
    hass: HomeAssistant, entry_id: str, keep: set[str] = frozenset()
) -> None:
    """Remove this budget's repairs, apart from those in keep."""
    registry = ir.async_get(hass)
    for domain, issue_id in list(registry.issues):
        if (
            domain == DOMAIN
            and issue_id.startswith(_prefix(entry_id))
            and issue_id not in keep
        ):
            ir.async_delete_issue(hass, DOMAIN, issue_id)


@callback
def async_sync(hass: HomeAssistant, entry) -> None:
    """Match the repairs to what is uncategorized now."""
    wanted: set[str] = set()
    if entry.options.get(OPT_REPAIRS, DEFAULT_REPAIRS):
        fixable = entry.options.get(OPT_ALLOW_EDITS, DEFAULT_ALLOW_EDITS)
        rows = [
            t for t in entry.runtime_data.data["transactions"] if t["needs_category"]
        ]
        for t in rows[:MAX_REPAIRS]:
            issue_id = f"{_prefix(entry.entry_id)}{t['id']}"
            wanted.add(issue_id)
            ir.async_create_issue(
                hass,
                DOMAIN,
                issue_id,
                is_fixable=fixable,
                severity=ir.IssueSeverity.WARNING,
                translation_key="uncategorized"
                if fixable
                else "uncategorized_readonly",
                translation_placeholders={
                    "payee": t["payee"] or "No payee",
                    "amount": f"{t['amount']:.2f} {entry.data[CONF_CURRENCY]}",
                    "date": t["date"],
                    "account": t["account"],
                    "budget": entry.title,
                },
                data={"entry_id": entry.entry_id, "transaction_id": t["id"]},
            )
    async_clear(hass, entry.entry_id, wanted)
