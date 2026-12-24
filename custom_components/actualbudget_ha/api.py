"""Blocking client for one budget on an Actual server, using an API key.

Every public method does network and SQLite work, so call them from the executor.
"""

from __future__ import annotations

import datetime
import logging
import shutil
import threading
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx
from actual import Actual
from actual.api import ActualServer
from actual.budgets import get_budget_history
from actual.database import (
    Accounts,
    Categories,
    Payees,
    ReflectBudgets,
    Transactions,
    ZeroBudgets,
)
from actual.exceptions import (
    ActualBankSyncError,
    ActualDecryptionError,
    ActualError,
    AuthorizationError,
    UnknownFileId,
)
from actual.queries import (
    create_transaction,
    get_accounts,
    get_budget,
    get_category_groups,
    get_payees,
    get_preference,
    get_transactions,
)
from sqlmodel import select

_LOGGER = logging.getLogger(__name__)

API_KEY_PREFIX = "actual_"
HISTORY_MONTHS = 13  # months of budget data sent to the panel, plus next month
SUGGESTION_DAYS = 5  # how far apart the two sides of a suggested transfer may be
CANDIDATE_DAYS = 31


class ActualClientError(Exception):
    """Something went wrong talking to Actual."""

    key = "unknown"


class CannotConnect(ActualClientError):
    key = "cannot_connect"


class SSLFailed(CannotConnect):
    key = "ssl_error"


class InvalidAuth(ActualClientError):
    key = "invalid_auth"


class BudgetNotFound(ActualClientError):
    key = "budget_not_found"


class EncryptionFailed(ActualClientError):
    key = "encryption_failed"


class PermissionDenied(ActualClientError):
    key = "permission_denied"


@contextmanager
def _translate_errors():
    """Turn library and HTTP errors into the exceptions above."""
    try:
        yield
    except ActualClientError:
        raise
    except httpx.HTTPStatusError as err:
        code = err.response.status_code
        if code == 401:
            raise InvalidAuth("The server rejected the API key") from err
        if code == 403:
            raise PermissionDenied(
                f"The API key may not do this: {err.response.text}"
            ) from err
        raise CannotConnect(f"Server returned HTTP {code}") from err
    except httpx.HTTPError as err:
        if "CERTIFICATE_VERIFY_FAILED" in str(err):
            raise SSLFailed(str(err)) from err
        raise CannotConnect(str(err) or type(err).__name__) from err
    except ActualDecryptionError as err:
        raise EncryptionFailed(str(err)) from err
    except AuthorizationError as err:
        raise InvalidAuth(str(err)) from err
    except UnknownFileId as err:
        raise BudgetNotFound(str(err)) from err
    except ActualBankSyncError as err:
        raise ActualClientError(f"Bank sync failed: {err}") from err
    except ActualError as err:
        raise ActualClientError(str(err)) from err
    except Exception as err:
        raise ActualClientError(f"{type(err).__name__}: {err}") from err


def list_budgets(url: str, api_key: str, verify_ssl: bool) -> list[dict[str, Any]]:
    """Return the budgets the API key can open."""
    if not api_key.startswith(API_KEY_PREFIX):
        raise InvalidAuth("Not an Actual API key")
    with _translate_errors():
        server = ActualServer(base_url=url, token=api_key, cert=verify_ssl)
        try:
            return [
                {
                    "file_id": f.file_id,
                    "name": f.name,
                    "encrypted": bool(f.encrypt_key_id),
                }
                for f in server.list_user_files().data
                if not f.deleted
            ]
        finally:
            server._requests_session.close()


def _money(value: Decimal | None) -> float:
    return float(round(value or Decimal(0), 2))


def _month_key(month: datetime.date) -> str:
    return month.strftime("%Y-%m")


def _days_apart(a: dict[str, Any], b: dict[str, Any]) -> int:
    first = datetime.date.fromisoformat(a["date"])
    return abs((first - datetime.date.fromisoformat(b["date"])).days)


def _can_link(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """Whether two transactions could be the two sides of one transfer."""
    return (
        a["account_id"] != b["account_id"]
        and a["amount"] != 0
        and a["amount"] == -b["amount"]
        and not (a["transfer"] or b["transfer"] or a["split"] or b["split"])
    )


def transfer_candidates(
    transactions: list[dict[str, Any]], transaction_id: str
) -> list[dict[str, Any]]:
    """Possible other sides for one transaction, most likely first."""
    one = next((t for t in transactions if t["id"] == transaction_id), None)
    if one is None:
        return []
    found = [
        t
        for t in transactions
        if _can_link(one, t) and _days_apart(one, t) <= CANDIDATE_DAYS
    ]
    return sorted(found, key=lambda t: (not t["needs_category"], _days_apart(one, t)))


def _suggest_transfers(
    transactions: list[dict[str, Any]],
) -> list[list[dict[str, Any]]]:
    """Pair up uncategorized transactions that look like one transfer."""
    by_amount: dict[float, list[dict[str, Any]]] = {}
    for t in transactions:
        if t["needs_category"]:
            by_amount.setdefault(t["amount"], []).append(t)
    pairs = [
        (out, back)
        for amount, group in by_amount.items()
        if amount < 0
        for out in group
        for back in by_amount.get(-amount, [])
        if _can_link(out, back) and _days_apart(out, back) <= SUGGESTION_DAYS
    ]
    used: set[str] = set()
    result = []
    for out, back in sorted(pairs, key=lambda p: _days_apart(*p)):
        if out["id"] not in used and back["id"] not in used:
            used.update((out["id"], back["id"]))
            result.append([out, back])
    return result[:50]


def _cash_flow(
    transactions: list[dict[str, Any]],
    off_budget: set[str],
    income_categories: set[str],
    first_month: str,
) -> dict[str, dict[str, list]]:
    """Money into and out of the budget, per month."""
    months: dict[str, dict[tuple, float]] = {}
    for t in transactions:
        month = t["date"][:7]
        if (
            month < first_month
            or t["account_id"] in off_budget
            or t["starting_balance"]
            # A transfer only counts when it leaves the budget
            or (t["transfer"] and t["category_id"] is None and not t["needs_category"])
        ):
            continue
        category = t["category_id"]
        if category in income_categories or (category is None and t["amount"] > 0):
            key = ("income", category, t["payee"])
        else:
            key = ("expense", category, None)
        totals = months.setdefault(month, {})
        totals[key] = totals.get(key, 0) + t["amount"]
    return {
        month: {
            "income": [
                [category, payee, round(amount, 2)]
                for (kind, category, payee), amount in totals.items()
                if kind == "income"
            ],
            "expense": [
                [category, round(amount, 2)]
                for (kind, category, _), amount in totals.items()
                if kind == "expense"
            ],
        }
        for month, totals in months.items()
    }


def _add_months(month: datetime.date, count: int) -> datetime.date:
    total = month.year * 12 + month.month - 1 + count
    return datetime.date(total // 12, total % 12 + 1, 1)


class ActualClient:
    """Keeps a local copy of one budget in step with the server."""

    def __init__(
        self,
        url: str,
        api_key: str,
        file_id: str,
        data_dir: Path,
        verify_ssl: bool = True,
        encryption_password: str | None = None,
    ) -> None:
        self._url = url
        self._api_key = api_key
        self._file_id = file_id
        self._data_dir = Path(data_dir)
        self._verify_ssl = verify_ssl
        self._encryption_password = encryption_password or None
        self._actual: Actual | None = None
        self._lock = threading.RLock()

    # -- session ------------------------------------------------------------

    def _connect(self) -> None:
        actual = Actual(
            base_url=self._url,
            token=self._api_key,
            file=self._file_id,
            cert=self._verify_ssl,
            encryption_password=self._encryption_password,
            data_dir=self._data_dir,
        )
        # Bank sync needs to know which budget an API key is acting on, and
        # actualpy does not send this header on those requests.
        actual._requests_session.headers["X-ACTUAL-FILE-ID"] = self._file_id
        try:
            self._data_dir.mkdir(parents=True, exist_ok=True)
            actual.__enter__()
        except BaseException:
            actual.__exit__(None, None, None)
            raise
        self._actual = actual

    def close(self) -> None:
        with self._lock:
            if self._actual is not None:
                try:
                    self._actual.__exit__(None, None, None)
                except Exception:
                    _LOGGER.debug("Error closing Actual session", exc_info=True)
                self._actual = None

    def _discard(self) -> None:
        """Drop the session and the local copy, so the next call downloads afresh."""
        self.close()
        shutil.rmtree(self._data_dir, ignore_errors=True)

    def _sync(self) -> None:
        """Bring the local copy up to date, reconnecting once if that fails."""
        if self._actual is not None:
            try:
                # Fails if the key was revoked, or the budget's sync was reset
                self._actual.validate()
                self._actual.sync()
                self._actual.session.expire_all()
                return
            except Exception:
                _LOGGER.debug("Sync failed, reconnecting", exc_info=True)
                self.close()
        self._connect()

    # -- reading ------------------------------------------------------------

    def fetch(self, today: datetime.date) -> dict[str, Any]:
        """Sync and return everything the sensors and the panel show."""
        with self._lock, _translate_errors():
            self._sync()
            return self._snapshot(today)

    def _snapshot(self, today: datetime.date) -> dict[str, Any]:
        session = self._actual.session
        this_month = today.replace(day=1)

        records = get_accounts(session)
        bank_linked = sum(
            1
            for a in records
            if a.account_sync_source and a.account_id and not a.closed
        )
        accounts = [
            {
                "id": a.id,
                "name": a.name or "Unnamed account",
                "balance": _money(a.balance),
                "off_budget": bool(a.offbudget),
                "closed": bool(a.closed),
            }
            for a in records
        ]
        account_names = {a["id"]: a["name"] for a in accounts}
        off_budget = {a["id"] for a in accounts if a["off_budget"]}

        transactions = []
        for t in get_transactions(session):
            payee = t.payee
            transfer_to = payee.transfer_acct if payee else None
            if transfer_to:
                payee_name = f"Transfer: {account_names.get(transfer_to, 'account')}"
            else:
                payee_name = payee.name if payee else None
            # Transfers between two on-budget accounts never take a category
            needs_category = (
                t.category_id is None
                and t.acct not in off_budget
                and (not transfer_to or transfer_to in off_budget)
            )
            transactions.append(
                {
                    "id": t.id,
                    "date": t.get_date().isoformat(),
                    "account_id": t.acct,
                    "account": account_names.get(t.acct, ""),
                    "payee": payee_name or "",
                    "category_id": t.category_id,
                    "category": t.category.name if t.category else None,
                    "amount": _money(t.get_amount()),
                    "notes": t.notes or "",
                    "cleared": bool(t.cleared),
                    "transfer": bool(transfer_to),
                    "needs_category": needs_category,
                    "split": bool(t.is_child),
                    "starting_balance": bool(t.starting_balance_flag),
                }
            )

        categories = []
        for group in get_category_groups(session):
            for category in sorted(group.categories, key=lambda c: c.sort_order or 0):
                if category.tombstone:
                    continue
                categories.append(
                    {
                        "id": category.id,
                        "name": category.name,
                        "group": group.name,
                        "is_income": bool(group.is_income),
                        "hidden": bool(category.hidden or group.hidden),
                    }
                )

        first_month = _add_months(this_month, -(HISTORY_MONTHS - 1))
        history = get_budget_history(session, _add_months(this_month, 1))
        months = {
            _month_key(m.month): self._month(m)
            for m in history
            if m.month >= first_month
        }

        currency = get_preference(session, "defaultCurrencyCode")
        return {
            "current_month": _month_key(this_month),
            "budget_type": "tracking" if history.is_tracking_budget else "envelope",
            "server_currency": currency.value if currency else None,
            "accounts": accounts,
            "categories": categories,
            "payees": sorted(
                {p.name for p in get_payees(session) if p.name and not p.transfer_acct},
                key=str.casefold,
            ),
            "months": months,
            "net_worth": round(sum(a["balance"] for a in accounts), 2),
            "cash_flow": _cash_flow(
                transactions,
                off_budget,
                {c["id"] for c in categories if c["is_income"]},
                _month_key(first_month),
            ),
            "bank_linked": bank_linked,
            "transfer_suggestions": _suggest_transfers(transactions),
            "uncategorized": sum(1 for t in transactions if t["needs_category"]),
            "transactions": transactions,
        }

    @staticmethod
    def _month(month) -> dict[str, Any]:
        to_budget = getattr(month, "to_budget", None)
        return {
            "to_budget": None if to_budget is None else _money(to_budget),
            "income": _money(month.received),
            "budgeted": _money(month.budgeted),
            "spent": _money(month.spent),
            "groups": [
                {
                    "id": group.id,
                    "name": group.name,
                    "hidden": group.hidden,
                    "categories": [
                        {
                            "id": c.id,
                            "name": c.name,
                            "hidden": c.hidden,
                            "budgeted": _money(c.budgeted),
                            "spent": _money(c.spent),
                            "balance": _money(c.accumulated_balance),
                            "carryover": c.carryover,
                        }
                        for c in group.categories
                    ],
                }
                for group in month.category_groups
            ],
        }

    # -- writing ------------------------------------------------------------

    def _write(self, today: datetime.date, change) -> tuple[dict[str, Any], Any]:
        """Sync, apply a change, push it and return the snapshot and result."""
        with self._lock, _translate_errors():
            self._sync()
            try:
                result = change(self._actual.session)
                self._actual.commit()
            except BaseException:
                # The local copy may now differ from the server
                self._discard()
                raise
            return self._snapshot(today), result

    def _require(self, session, model, item_id: str, what: str):
        item = session.exec(select(model).where(model.id == item_id)).first()
        if item is None or item.tombstone:
            raise ActualClientError(f"That {what} no longer exists")
        return item

    def set_budget(
        self, today: datetime.date, month: str, category_id: str, amount: float
    ) -> tuple[dict[str, Any], Any]:
        first = datetime.datetime.strptime(month, "%Y-%m").date()

        def change(session) -> None:
            category = self._require(session, Categories, category_id, "category")
            budget = get_budget(session, first, category)
            if budget is None:
                tracking = get_budget_history(session, first).is_tracking_budget
                table = ReflectBudgets if tracking else ZeroBudgets
                # Same id scheme as the Actual app, so it finds this row later
                budget = table(
                    id=f"{first:%Y%m}-{category.id}", category_id=category.id
                )
                budget.set_date(first)
                session.add(budget)
            budget.set_amount(Decimal(str(round(amount, 2))))

        return self._write(today, change)

    def set_category(
        self, today: datetime.date, transaction_id: str, category_id: str | None
    ) -> tuple[dict[str, Any], Any]:
        def change(session) -> None:
            transaction = self._require(
                session, Transactions, transaction_id, "transaction"
            )
            if transaction.is_parent:
                raise ActualClientError("Split transactions are categorised in Actual")
            if category_id:
                self._require(session, Categories, category_id, "category")
                if transaction.transferred_id:
                    other = self._require(
                        session, Transactions, transaction.transferred_id, "transfer"
                    )
                    accounts = [
                        self._require(session, Accounts, t.acct, "account")
                        for t in (transaction, other)
                    ]
                    if not any(a.offbudget for a in accounts):
                        raise ActualClientError(
                            "A transfer between budget accounts takes no category"
                        )
            transaction.category_id = category_id

        return self._write(today, change)

    def add_transaction(
        self,
        today: datetime.date,
        account_id: str,
        date: datetime.date,
        amount: float,
        payee: str | None = None,
        category_id: str | None = None,
        notes: str = "",
    ) -> tuple[dict[str, Any], Any]:
        def change(session) -> None:
            account = self._require(session, Accounts, account_id, "account")
            category = (
                self._require(session, Categories, category_id, "category")
                if category_id
                else None
            )
            create_transaction(
                session,
                date,
                account,
                payee=(payee or "").strip() or None,
                notes=notes,
                category=category,
                amount=Decimal(str(round(amount, 2))),
            )

        return self._write(today, change)

    def link_transfer(
        self, today: datetime.date, first_id: str, second_id: str
    ) -> tuple[dict[str, Any], Any]:
        """Turn two existing transactions into the two sides of a transfer."""

        def change(session) -> None:
            first = self._require(session, Transactions, first_id, "transaction")
            second = self._require(session, Transactions, second_id, "transaction")
            if first.acct == second.acct:
                raise ActualClientError("A transfer needs two different accounts")
            if not first.amount or first.amount != -(second.amount or 0):
                raise ActualClientError("The two amounts must cancel out")
            if first.transferred_id or second.transferred_id:
                raise ActualClientError("One of these is already a transfer")
            if first.is_parent or second.is_parent or first.is_child or second.is_child:
                raise ActualClientError("Split transactions are linked in Actual")

            accounts = {
                t.id: self._require(session, Accounts, t.acct, "account")
                for t in (first, second)
            }
            both_on_budget = not any(a.offbudget for a in accounts.values())
            for one, other in ((first, second), (second, first)):
                payee = session.exec(
                    select(Payees).where(
                        Payees.transfer_acct == other.acct, Payees.tombstone == 0
                    )
                ).first()
                if payee is None:
                    raise ActualClientError("That account has no transfer payee")
                one.payee_id = payee.id
                one.transferred_id = other.id
                # Money leaving the budget keeps its category on the budget side
                if both_on_budget or accounts[one.id].offbudget:
                    one.category_id = None

        return self._write(today, change)

    def bank_sync(self, today: datetime.date) -> tuple[dict[str, Any], Any]:
        """Sync every linked account, reporting what came in and what did not."""

        def change(session) -> dict[str, Any]:
            result: dict[str, Any] = {"new": 0, "accounts": 0, "skipped": []}
            linked = [
                a
                for a in get_accounts(session)
                if a.account_sync_source and a.account_id and not a.closed
            ]
            for account in linked:
                try:
                    status = self._actual.bank_sync_status(
                        account.account_sync_source.lower()
                    )
                    if not status.data.configured:
                        result["skipped"].append(
                            f"{account.name}: this API key has no access to the bank connection"
                        )
                        continue
                    imported = self._actual.run_bank_sync(
                        account=account, run_rules=True, strict_rules=False
                    )
                except Exception as err:  # noqa: BLE001 - one bank must not stop the rest
                    _LOGGER.warning("Bank sync failed for %s: %s", account.name, err)
                    result["skipped"].append(f"{account.name}: {err}"[:200])
                    continue
                result["accounts"] += 1
                result["new"] += len(imported)
            return result

        return self._write(today, change)
