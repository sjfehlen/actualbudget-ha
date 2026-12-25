# Actual Budget for Home Assistant

[![Latest release](https://img.shields.io/github/v/release/sjfehlen/actualbudget-ha)](https://github.com/sjfehlen/actualbudget-ha/releases/latest)
[![Validate](https://github.com/sjfehlen/actualbudget-ha/actions/workflows/validate.yml/badge.svg?branch=main)](https://github.com/sjfehlen/actualbudget-ha/actions/workflows/validate.yml)
[![hassfest](https://github.com/sjfehlen/actualbudget-ha/actions/workflows/hassfest.yml/badge.svg?branch=main)](https://github.com/sjfehlen/actualbudget-ha/actions/workflows/hassfest.yml)

A custom integration for [Actual Budget](https://actualbudget.org) that signs in with an
**API key**, and adds an **Actual Budget** panel to the sidebar.

![Overview on a desktop](docs/images/overview-desktop.png)

| Overview on a phone | Budget | Transactions (dark) |
|---|---|---|
| ![Overview on a phone](docs/images/overview-phone.png) | ![Budget on a phone](docs/images/budget-phone.png) | ![Transactions on a phone](docs/images/transactions-phone.png) |

![Budget on a desktop, dark](docs/images/budget-desktop-dark.png)

*The screenshots show made-up data.*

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

### 1. Download

[![Open this repository in your Home Assistant Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=sjfehlen&repository=actualbudget-ha&category=integration)

Select **Install** (**Download** in HACS), then restart Home Assistant.

If the button does not work, add the repository by hand:

- **Home Assistant 2026.11 or later:** **Settings → Marketplace → Add from link**, enter
  `https://github.com/sjfehlen/actualbudget-ha`, then open it and install it.
- **Earlier, with HACS:** **HACS → ⋮ → Custom repositories**, add the same address as an
  *Integration*, then download it.

Without either, copy `custom_components/actualbudget_ha` from the
[latest release](https://github.com/sjfehlen/actualbudget-ha/releases/latest) into your
`config/custom_components` folder and restart.

### 2. Set up

[![Add the integration to your Home Assistant.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=actualbudget_ha)

Or go to **Settings → Devices & services → Add integration → actualbudget-ha**. Enter the server
URL and API key, then pick the budget. Turn off *Verify SSL certificate* for a server with a
self-signed certificate.

## The panel

| Tab | Shows | Can change |
|---|---|---|
| Overview | Your favorite categories, a cash flow (Sankey) chart, what needs attention, top spending, recent transactions | — |
| Budget | Each category's budgeted, spent and left, by month | Budgeted amounts, favorites |
| Transactions | Search and filter by account, category or uncategorized; possible transfers | Category, transfers |
| Accounts | On-budget, off-budget and closed balances | — |

The header buttons add a transaction, run a bank sync, refresh and open the settings. **Bank
sync** imports new transactions from the banks linked in Actual, and only shows when an account
is linked.

On a phone the tabs sit at the bottom of the screen.

**Back** (the browser button, the phone gesture or the arrow in the header) returns to the previous
view inside the panel and closes an open dialog first. From the home view it leaves the panel.

After 5 minutes without use the panel returns to the Overview, or to the tab chosen under **Open
on**. A dialog you have typed into is left as it is.

### Transfers

To turn two transactions into one transfer, open either of them and choose the other under
**Or make it a transfer with**. The amounts must cancel out and the accounts must differ.
Uncategorized pairs dated within 5 days are also listed under **Possible transfers**. Both
payees are replaced, so undo a mistake in Actual.

### Favorites

Tap the star next to a category on the Budget tab to show what is left in it on the Overview.

### Settings

The gear button holds theme, spacing, text size, card corners, header labels,
cents, blurred amounts, the home tab (**Open on**), which Overview sections show and in what order, and
cash flow options. These are saved for each Home Assistant user. On a phone the cash flow chart
stops at category groups.

Administrators also see the budget's options there.

## Notifications

Under the gear button (administrators). Choose where messages go (any `notify` action, or Home
Assistant's notification panel), then tick reasons for each category, or for all of them:

| Reason | Sent when |
|---|---|
| Overspent | The category drops below zero |
| Running low | What is left falls to the chosen percentage (default 20%) |
| Spending | A new purchase appears in the category |

Each message names its reason. They are checked after every sync, so they can lag by the sync
interval. Turning a rule on starts from how things are now. Every notification also fires an
`actualbudget_ha_notification` event with `category`, `reason` and `message`, for automations.

## Options

Under the gear button, or **Configure** on the integration. They apply to everyone.

| Option | Default | |
|---|---|---|
| Sync every (minutes) | 15 | |
| Show the sidebar panel to administrators only | On | |
| Allow changes | On | Covers the panel and Repairs, not the `bank_sync` action |
| Show uncategorized transactions in Repairs | Off | The newest 50, each fixable from Repairs |

Sensors are visible to Home Assistant users like any other entity, whatever the panel setting.

## Entities and actions

One device per budget: a sensor for each account and each visible expense category (the amount
left), plus net worth, to budget, budgeted and spent this month, overspent categories,
uncategorized transactions and last sync.

Actions: `actualbudget_ha.budget_sync` (pull changes) and `actualbudget_ha.bank_sync`.

## Data on disk

A copy of the budget is kept in `<config>/actualbudget_ha/`, and is deleted when the integration is
removed. For an end-to-end encrypted budget the local copy is **not** encrypted, and the
encryption password is stored with the integration's settings.

## Not supported

Split transactions (categorise them in Actual), creating a transfer from scratch, deleting
transactions, and
bank sync providers other than GoCardless and SimpleFIN.

## Tests

The tests need an **empty, throwaway** Actual server. They create budgets on it.

```bash
ACTUAL_DATA_DIR=$(mktemp -d) ACTUAL_PORT=5777 npx @actual-app/sync-server
pip install pytest-homeassistant-custom-component home-assistant-frontend actualpy==0.23.0
ACTUAL_TEST_URL=http://127.0.0.1:5777 pytest
```
