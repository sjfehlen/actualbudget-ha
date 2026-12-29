"""The integration against a real Actual server, using an API key."""

import datetime

from actual.queries import (
    create_account,
    create_transaction,
    get_budget,
    get_categories,
    get_transactions,
)
from homeassistant.config_entries import ConfigEntryState
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import (
    async_capture_events,
    async_mock_service,
)

from custom_components.actualbudget_ha.const import DOMAIN

from .conftest import Server

TODAY = datetime.date.today()
MONTH = TODAY.strftime("%Y-%m")


async def add(hass, server, **extra):
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "user"}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"],
        {"url": server.url, "api_key": server.key, "verify_ssl": True},
    )
    assert result["step_id"] == "budget", result
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"file_id": server.file_id, "currency": "usd", **extra}
    )
    await hass.async_block_till_done()
    return result


def state(hass, server, key):
    entity_id = er.async_get(hass).async_get_entity_id(
        "sensor", DOMAIN, f"{server.file_id}_{key}"
    )
    return hass.states.get(entity_id)


async def read(hass, server, function):
    def run():
        with server.client() as actual:
            return function(actual.session)

    return await hass.async_add_executor_job(run)


async def command(client, entry, kind, **data):
    await client.send_json_auto_id(
        {"type": f"{DOMAIN}/{kind}", "entry_id": entry.entry_id, **data}
    )
    message = await client.receive_json()
    while message["type"] == "event":
        message = await client.receive_json()
    return message


async def test_setup_and_sensors(hass, server):
    result = await add(hass, server)
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"]["currency"] == "USD"

    assert float(state(hass, server, f"account_{server.checking}").state) == 4330
    assert float(state(hass, server, f"category_{server.groceries}").state) == -50
    assert state(hass, server, "overspent").state == "1"
    assert state(hass, server, "uncategorized").state == "1"
    assert float(state(hass, server, "spent").state) == 650
    assert float(state(hass, server, "net_worth").state) == 4330
    assert DOMAIN in hass.data["frontend_panels"]
    assert hass.data["frontend_panels"][DOMAIN].require_admin

    entry = result["result"]
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert DOMAIN not in hass.data["frontend_panels"]


async def test_currency_must_be_a_code(hass, server):
    result = await add(hass, server, currency="<b>")
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"currency": "invalid_currency"}


async def test_panel_reads_and_writes(hass, server, hass_ws_client):
    entry = (await add(hass, server))["result"]
    client = await hass_ws_client(hass)

    await client.send_json_auto_id({"type": f"{DOMAIN}/subscribe"})
    assert (await client.receive_json())["success"]
    instance = (await client.receive_json())["event"]["instances"][0]
    assert instance["data"]["uncategorized"] == 1
    assert "transactions" not in instance["data"]

    found = await command(client, entry, "transactions", uncategorized=True)
    mystery = found["result"]["transactions"][0]
    assert mystery["payee"] == "Mystery"

    # Categorise, budget (an existing row and a new one) and add
    reply = await command(
        client,
        entry,
        "set_category",
        transaction_id=mystery["id"],
        category_id=server.dining,
    )
    assert reply["success"], reply
    for category, amount in ((server.groceries, 700.25), (server.dining, 80)):
        reply = await command(
            client,
            entry,
            "set_budget",
            month=MONTH,
            category_id=category,
            amount=amount,
        )
        assert reply["success"], reply
    reply = await command(
        client,
        entry,
        "add_transaction",
        account_id=server.checking,
        date=TODAY.isoformat(),
        amount=-12.34,
        payee="Bakery",
        category_id=server.groceries,
        notes="bread",
    )
    assert reply["success"], reply
    await hass.async_block_till_done()

    assert float(state(hass, server, f"category_{server.groceries}").state) == 37.91
    assert float(state(hass, server, f"category_{server.dining}").state) == 60
    assert state(hass, server, "uncategorized").state == "0"

    # What another client of the server sees
    def check(session):
        categories = {c.id: c for c in get_categories(session)}
        rows = {t.payee.name: t for t in get_transactions(session) if t.payee}
        return (
            float(
                get_budget(session, TODAY, categories[server.groceries]).get_amount()
            ),
            float(get_budget(session, TODAY, categories[server.dining]).get_amount()),
            rows["Mystery"].category_id,
            float(rows["Bakery"].get_amount()),
        )

    assert await read(hass, server, check) == (700.25, 80.0, server.dining, -12.34)


async def test_picks_up_changes_made_elsewhere(hass, server):
    entry = (await add(hass, server))["result"]

    def change():
        with server.client() as actual:
            next(
                t for t in get_transactions(actual.session) if t.amount == -2000
            ).set_amount(-30)
            actual.commit()

    await hass.async_add_executor_job(change)
    await entry.runtime_data.async_refresh()
    await hass.async_block_till_done()
    assert float(state(hass, server, f"account_{server.checking}").state) == 4320


async def test_failed_write_changes_nothing(hass, server, hass_ws_client):
    entry = (await add(hass, server))["result"]
    client = await hass_ws_client(hass)
    reply = await command(
        client, entry, "set_category", transaction_id="nope", category_id=None
    )
    assert not reply["success"]
    await entry.runtime_data.async_refresh()
    assert entry.runtime_data.last_update_success


async def test_bank_sync_with_nothing_linked(hass, server):
    entry = (await add(hass, server))["result"]
    await hass.services.async_call(
        DOMAIN, "bank_sync", {"config_entry_id": entry.entry_id}, blocking=True
    )


async def test_options(hass, server, hass_ws_client, hass_read_only_access_token):
    entry = (await add(hass, server))["result"]
    reader = await hass_ws_client(hass, hass_read_only_access_token)
    await reader.send_json_auto_id({"type": f"{DOMAIN}/subscribe"})
    assert (await reader.receive_json())["error"]["code"] == "unauthorized"

    hass.config_entries.async_update_entry(
        entry, options={"scan_interval": 5, "admin_only": False, "allow_edits": False}
    )
    await hass.async_block_till_done()
    assert not hass.data["frontend_panels"][DOMAIN].require_admin
    client = await hass_ws_client(hass)
    reply = await command(
        client, entry, "set_budget", month=MONTH, category_id=server.dining, amount=1
    )
    assert "turned off" in reply["error"]["message"]


async def test_bad_key(hass, server):
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "user"}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"],
        {"url": server.url, "api_key": "actual_nope", "verify_ssl": True},
    )
    assert result["errors"] == {"base": "invalid_auth"}


async def test_revoked_key_asks_for_a_new_one(hass, server):
    entry = (await add(hass, server))["result"]
    await hass.async_add_executor_job(server.revoke)
    await entry.runtime_data.async_refresh()
    await hass.async_block_till_done()
    assert [
        f["context"]["source"] for f in hass.config_entries.flow.async_progress()
    ] == ["reauth"]


async def test_encrypted_budget(hass):
    server = await hass.async_add_executor_job(Server, "s3cret")
    result = await add(hass, server)
    assert result["errors"] == {"base": "encryption_failed"}
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"],
        {"file_id": server.file_id, "currency": "USD", "encryption_password": "s3cret"},
    )
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["result"].state is ConfigEntryState.LOADED
    assert float(state(hass, server, f"account_{server.checking}").state) == 4330


async def test_link_two_transactions_as_a_transfer(hass, server, hass_ws_client):
    def seed():
        with server.client() as actual:
            session = actual.session
            savings = create_account(session, "Savings")
            create_transaction(session, TODAY, savings, "Deposit", amount=20)
            actual.commit()
            return savings.id

    savings = await hass.async_add_executor_job(seed)
    entry = (await add(hass, server))["result"]
    client = await hass_ws_client(hass)

    data = entry.runtime_data.data
    assert data["bank_linked"] == 0
    [[out, back]] = data["transfer_suggestions"]
    assert (out["payee"], back["payee"]) == ("Mystery", "Deposit")
    found = await command(
        client, entry, "transfer_candidates", transaction_id=out["id"]
    )
    assert [t["id"] for t in found["result"]] == [back["id"]]

    reply = await command(
        client, entry, "link_transfer", first_id=out["id"], second_id=back["id"]
    )
    assert reply["success"], reply
    await hass.async_block_till_done()
    assert state(hass, server, "uncategorized").state == "0"
    assert entry.runtime_data.data["transfer_suggestions"] == []

    def check(session):
        rows = {t.id: t for t in get_transactions(session)}
        first, second = rows[out["id"]], rows[back["id"]]
        return (
            first.transferred_id,
            second.transferred_id,
            first.payee.transfer_acct,
            second.payee.transfer_acct,
            first.category_id,
            second.category_id,
        )

    assert await read(hass, server, check) == (
        back["id"],
        out["id"],
        savings,
        server.checking,
        None,
        None,
    )
    # Neither a second link nor a category is allowed now
    reply = await command(
        client, entry, "link_transfer", first_id=out["id"], second_id=back["id"]
    )
    assert "already a transfer" in reply["error"]["message"]
    reply = await command(
        client,
        entry,
        "set_category",
        transaction_id=out["id"],
        category_id=server.dining,
    )
    assert "takes no category" in reply["error"]["message"]


async def test_cash_flow(hass, server):
    entry = (await add(hass, server))["result"]
    flow = entry.runtime_data.data["cash_flow"][MONTH]
    assert [row[1:] for row in flow["income"]] == [["Employer", 5000.0]]
    assert sorted(flow["expense"], key=lambda row: row[1]) == [
        [server.groceries, -650.0],
        [None, -20.0],
    ]


async def test_bank_sync_reports_what_happened(hass, server, hass_ws_client):
    entry = (await add(hass, server))["result"]
    client = await hass_ws_client(hass)
    reply = await command(client, entry, "bank_sync")
    assert reply["result"] == {"new": 0, "accounts": 0, "skipped": []}


async def test_uncategorized_repairs(hass, server, hass_ws_client, hass_client):
    assert await async_setup_component(hass, "repairs", {})
    entry = (await add(hass, server))["result"]
    registry = ir.async_get(hass)
    mine = lambda: [i for i in registry.issues.values() if i.domain == DOMAIN]
    assert mine() == []

    # Turned on from the panel, without reloading the entry
    coordinator = entry.runtime_data
    client = await hass_ws_client(hass)
    reply = await command(client, entry, "set_options", uncategorized_repairs=True)
    assert reply["success"], reply
    await hass.async_block_till_done()
    assert entry.runtime_data is coordinator
    [issue] = mine()
    assert issue.is_fixable
    assert issue.translation_placeholders["payee"] == "Mystery"

    http = await hass_client()
    response = await http.post(
        "/api/repairs/issues/fix", json={"handler": DOMAIN, "issue_id": issue.issue_id}
    )
    flow = await response.json()
    assert flow["step_id"] == "choose", flow
    assert flow["data_schema"][0]["selector"]["select"]["custom_value"]
    # Text typed into the search box that matches nothing changes nothing
    response = await http.post(
        f"/api/repairs/issues/fix/{flow['flow_id']}", json={"choice": "groc"}
    )
    flow = await response.json()
    assert flow["errors"] == {"base": "failed"}, flow
    assert len(mine()) == 1
    response = await http.post(
        f"/api/repairs/issues/fix/{flow['flow_id']}",
        json={"choice": f"category:{server.dining}"},
    )
    assert (await response.json())["type"] == "create_entry"
    await hass.async_block_till_done()
    assert mine() == []
    assert state(hass, server, "uncategorized").state == "0"


async def test_repairs_go_away_when_turned_off(hass, server):
    entry = (await add(hass, server))["result"]
    registry = ir.async_get(hass)
    for on in (True, False):
        hass.config_entries.async_update_entry(
            entry, options={"uncategorized_repairs": on}
        )
        await hass.async_block_till_done()
        assert sum(i.domain == DOMAIN for i in registry.issues.values()) == int(on)


async def test_category_notifications(hass, server, hass_ws_client):
    sent = async_mock_service(hass, "notify", "phone")
    events = async_capture_events(hass, "actualbudget_ha_notification")
    entry = (await add(hass, server))["result"]
    client = await hass_ws_client(hass)

    rules = {
        "targets": ["phone"],
        "low_percent": 20,
        "categories": {"*": ["overspent"], server.dining: ["low", "spent"]},
    }
    reply = await command(client, entry, "set_options", notifications=rules)
    assert reply["success"], reply
    await hass.async_block_till_done()
    # Groceries was overspent already, so turning the rule on says nothing
    assert sent == []

    async def change(kind, **data):
        reply = await command(client, entry, kind, **data)
        assert reply["success"], reply
        await hass.async_block_till_done()
        messages = [call.data["message"] for call in sent]
        sent.clear()
        return messages

    await change("set_budget", month=MONTH, category_id=server.dining, amount=100)

    def buy(amount, payee):
        return {
            "account_id": server.checking,
            "date": TODAY.isoformat(),
            "amount": -amount,
            "payee": payee,
            "category_id": server.dining,
        }

    assert await change("add_transaction", **buy(85, "Diner")) == [
        "Running low: 15.00 USD left (15%, alert at 20%).",
        "New spending: 85.00 USD at Diner. 15.00 USD left.",
    ]
    assert await change("add_transaction", **buy(40, "Cafe")) == [
        "Overspent: 25.00 USD over budget.",
        "New spending: 40.00 USD at Cafe. 25.00 USD over.",
    ]
    # Nothing is repeated on the next sync
    assert await change("sync") == []
    assert [e.data["reason"] for e in events] == ["low", "spent", "overspent", "spent"]

    # The options dialog keeps what only the panel edits
    result = await hass.config_entries.options.async_init(entry.entry_id)
    await hass.config_entries.options.async_configure(
        result["flow_id"],
        {
            "scan_interval": 30,
            "admin_only": True,
            "allow_edits": True,
            "uncategorized_repairs": False,
        },
    )
    await hass.async_block_till_done()
    assert entry.options["notifications"]["targets"] == ["phone"]

    reply = await command(client, entry, "test_notification")
    assert reply["success"], reply
    assert sent[0].data["message"] == "Test: notifications are working."
