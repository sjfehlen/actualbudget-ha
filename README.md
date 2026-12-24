# Actual Budget for Home Assistant

A custom integration for [Actual Budget](https://actualbudget.org) that signs in with an
**API key**, and adds an **Actual Budget** panel to the sidebar.

## Requirements

- Actual server **26.12** or later (the first release with API keys)
- Home Assistant 2026.8 or later

## Create an API key

In Actual, go to **Settings → General → Security → API keys → Add key**, select the budget, and
copy the key. It is shown once and starts with `actual_`.

Good to know:

- A key can read and change the budgets selected for it. There is no read-only key.
- Changing the server password, or turning OpenID on or off, revokes keys. Home Assistant then
  asks for a new one.
- **Bank sync** through bank credentials shared by the whole server also needs the key's global
  bank sync permission. Credentials saved on the budget itself do not.

## Install

1. HACS → ⋮ → **Custom repositories** → add `https://github.com/sjfehlen/actualbudget-ha` as an
   *Integration*, then download it.
2. Restart Home Assistant.
3. **Settings → Devices & services → Add integration → Actual Budget**.
4. Enter the server URL and API key, then pick the budget. Turn off *Verify SSL certificate* for
   a server with a self-signed certificate.

The domain is `actualbudget`. If another integration with that domain is installed, remove it
first.

## The panel

| Tab | Shows | Can change |
|---|---|---|
| Overview | Net worth and its last 12 months, to budget, income, spending, what needs attention | — |
| Budget | Each category's budgeted, spent and left, by month | Budgeted amounts |
| Transactions | Search and filter by account, category or uncategorized | Category |
| Accounts | On-budget, off-budget and closed balances | — |

The header buttons add a transaction, run a bank sync and refresh.

## Options

| Option | Default | |
|---|---|---|
| Sync every (minutes) | 15 | |
| Show the sidebar panel to administrators only | On | |
| Allow changes from the panel | On | Covers the panel only, not the `bank_sync` action |

Sensors are visible to Home Assistant users like any other entity, whatever the panel setting.

## Entities and actions

One device per budget: a sensor for each account and each visible expense category (the amount
left), plus net worth, to budget, budgeted and spent this month, overspent categories,
uncategorized transactions and last sync.

Actions: `actualbudget.budget_sync` (pull changes) and `actualbudget.bank_sync`.

## Data on disk

A copy of the budget is kept in `<config>/actualbudget/`, and is deleted when the integration is
removed. For an end-to-end encrypted budget the local copy is **not** encrypted, and the
encryption password is stored with the integration's settings.

## Not supported

Split transactions (categorise them in Actual), transfers, editing or deleting transactions, and
bank sync providers other than GoCardless and SimpleFIN.

## Tests

The tests need an **empty, throwaway** Actual server. They create budgets on it.

```bash
ACTUAL_DATA_DIR=$(mktemp -d) ACTUAL_PORT=5777 npx @actual-app/sync-server
pip install pytest-homeassistant-custom-component home-assistant-frontend actualpy==0.23.0
ACTUAL_TEST_URL=http://127.0.0.1:5777 pytest
```
