// Actual Budget panel for Home Assistant.
// Totals come from the actualbudget/subscribe feed; transaction lists are
// fetched on demand. No external imports.

const TABS = [
  ["overview", "Overview", "mdi:view-dashboard"],
  ["budget", "Budget", "mdi:wallet"],
  ["transactions", "Transactions", "mdi:swap-horizontal"],
  ["accounts", "Accounts", "mdi:bank"],
];
const PAGE = 100;

const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

const monthName = (key, style = "long") => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: style, year: style === "long" ? "numeric" : undefined });
};

const dayName = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};

const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

const STYLE = `
:host { display:block; height:100%; overflow:auto; background:var(--primary-background-color);
  color:var(--primary-text-color); font-family:var(--ha-font-family-body, Roboto, sans-serif); }
* { box-sizing:border-box; }
[hidden] { display:none !important; }
header { position:sticky; top:0; z-index:2; background:var(--app-header-background-color, var(--primary-color));
  color:var(--app-header-text-color, #fff); }
.bar { display:flex; align-items:center; gap:8px; min-height:56px; padding:0 12px; }
.bar h1 { font-size:20px; font-weight:500; margin:0; flex:1; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.icon { background:none; border:0; color:inherit; cursor:pointer; min-width:40px; min-height:40px; border-radius:20px; }
.icon:disabled { opacity:.45; cursor:default; }
select, input { font:inherit; color:var(--primary-text-color); background:var(--card-background-color);
  border:1px solid var(--divider-color); border-radius:8px; padding:8px 10px; min-height:40px; max-width:100%; }
nav { display:flex; overflow-x:auto; scrollbar-width:none; }
nav button { flex:1 0 auto; background:none; border:0; border-bottom:3px solid transparent; color:inherit;
  opacity:.75; padding:10px 14px; min-height:44px; font:inherit; cursor:pointer; display:flex; gap:6px;
  align-items:center; justify-content:center; }
nav button[aria-selected="true"] { opacity:1; border-bottom-color:currentColor; }
main { padding:12px; max-width:1100px; margin:0 auto; padding-bottom:calc(32px + env(safe-area-inset-bottom)); }
h2 { font-size:16px; font-weight:500; margin:20px 4px 8px; display:flex; justify-content:space-between; gap:8px; }
.tiles { display:grid; gap:8px; grid-template-columns:repeat(auto-fill, minmax(150px, 1fr)); }
.card { background:var(--card-background-color); border-radius:var(--ha-card-border-radius, 12px);
  border:1px solid var(--divider-color); padding:14px; min-width:0; }
.label { color:var(--secondary-text-color); font-size:13px; }
.big { font-size:22px; margin-top:4px; overflow-wrap:anywhere; }
.good { color:var(--success-color, #2e7d32); } .bad { color:var(--error-color, #db4437); }
.banner { display:block; width:100%; text-align:left; font:inherit; color:inherit; margin-bottom:8px;
  border-left:4px solid var(--warning-color, #b26a00); overflow-wrap:anywhere; }
button.banner { cursor:pointer; }
.banner.bad { border-left-color:var(--error-color, #db4437); color:inherit; }
.list { padding:0; overflow:hidden; }
.item { display:flex; gap:12px; align-items:center; width:100%; min-height:52px; padding:8px 14px; font:inherit;
  color:inherit; background:none; border:0; border-top:1px solid var(--divider-color); text-align:left; }
.item:first-child { border-top:0; }
button.item { cursor:pointer; }
button.item:hover { background:var(--secondary-background-color); }
.grow { flex:1; min-width:0; overflow-wrap:anywhere; }
.amount { white-space:nowrap; font-variant-numeric:tabular-nums; }
.pill { font-size:12px; border-radius:12px; padding:1px 8px; border:1px solid var(--warning-color, #b26a00);
  color:var(--warning-color, #b26a00); white-space:nowrap; }
.meter { height:6px; border-radius:3px; background:var(--divider-color); overflow:hidden; margin-top:6px; }
.meter i { display:block; height:100%; background:var(--primary-color); }
.meter i.bad { background:var(--error-color, #db4437); }
.bars { display:flex; align-items:stretch; gap:6px; height:140px; }
.bars > div { flex:1; display:flex; flex-direction:column; min-width:0; text-align:center; font-size:11px;
  color:var(--secondary-text-color); }
.bars .plot { flex:1; position:relative; }
.bars i { position:absolute; left:10%; right:10%; background:var(--primary-color); border-radius:3px; }
.bars i.bad { background:var(--error-color, #db4437); }
.table { width:100%; border-collapse:collapse; font-size:14px; table-layout:fixed; color:inherit; }
.table th, .table td { padding:8px 6px; border-top:1px solid var(--divider-color); text-align:right;
  font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.table th { border-top:0; font-size:12px; font-weight:500; color:var(--secondary-text-color); }
.table th:first-child, .table td:first-child { text-align:left; width:40%; padding-left:14px; }
.table th:last-child, .table td:last-child { padding-right:14px; }
.link { background:none; border:0; padding:4px 0; font:inherit; color:inherit; cursor:pointer; text-align:left; }
.link.edit { color:var(--primary-color); text-align:right; }
.toolbar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:12px; }
.toolbar input[type=search] { flex:1; min-width:160px; }
.act { font:inherit; cursor:pointer; min-height:40px; padding:6px 16px; border-radius:20px;
  border:1px solid var(--divider-color); background:none; color:var(--primary-color); }
.act.solid, .act[aria-pressed="true"] { background:var(--primary-color); color:var(--text-primary-color, #fff); border-color:transparent; }
.act:disabled { opacity:.45; cursor:default; }
.month { display:flex; align-items:center; justify-content:center; gap:12px; margin-bottom:12px; font-size:18px; }
.month span { min-width:180px; text-align:center; }
.empty { color:var(--secondary-text-color); text-align:center; padding:24px; }
dialog { border:0; border-radius:16px; padding:20px; width:min(440px, calc(100vw - 24px)); max-height:85vh;
  overflow-y:auto; background:var(--card-background-color); color:var(--primary-text-color); }
dialog::backdrop { background:rgba(0,0,0,.5); }
dialog h3 { margin:0 0 10px; font-size:18px; overflow-wrap:anywhere; }
dialog label { display:block; margin:10px 0; font-size:13px; color:var(--secondary-text-color); }
dialog label > input, dialog label > select { display:block; width:100%; margin-top:4px; font-size:15px; }
.buttons { display:flex; gap:8px; justify-content:flex-end; margin-top:16px; }
.toast { position:fixed; left:12px; right:12px; bottom:calc(12px + env(safe-area-inset-bottom)); margin:auto;
  max-width:520px; background:var(--primary-text-color); color:var(--primary-background-color);
  border-radius:8px; padding:12px 16px; z-index:3; }
@media (max-width: 700px) {
  nav { position:fixed; left:0; right:0; bottom:0; z-index:2; padding-bottom:env(safe-area-inset-bottom);
    background:var(--app-header-background-color, var(--primary-color)); }
  nav button { flex:1 1 0; flex-direction:column; gap:2px; padding:6px 2px; font-size:12px; min-height:56px;
    border-bottom:0; border-top:3px solid transparent; }
  nav button[aria-selected="true"] { border-top-color:currentColor; }
  main { padding-bottom:calc(88px + env(safe-area-inset-bottom)); }
  .table { font-size:13px; }
  .table th, .table td { padding-left:3px; padding-right:3px; }
  .toast { bottom:calc(72px + env(safe-area-inset-bottom)); }
}
`;

class ActualBudgetPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._instances = null;
    this._error = "";
    this._tab = localStorage.getItem("actualbudget.tab") || "overview";
    if (!TABS.some(([id]) => id === this._tab)) this._tab = "overview";
    this._selected = localStorage.getItem("actualbudget.entry");
    this._month = null;
    this._filter = { search: "" };
    this._limit = PAGE;
    this._list = null;
    this._listKey = "";
    this._unsub = null;
    this._connection = null;
    this._busy = false;
  }

  set hass(hass) {
    this._hass = hass;
    this._syncMenu();
    if (hass.connection !== this._connection) this._subscribe();
  }

  get hass() {
    return this._hass;
  }

  set narrow(narrow) {
    this._narrow = narrow;
    this._syncMenu();
  }

  connectedCallback() {
    this._build();
    this._subscribe();
  }

  disconnectedCallback() {
    this._unsubscribe();
    clearTimeout(this._toastTimer);
    clearTimeout(this._searchTimer);
  }

  // ------------------------------------------------------------------ data

  async _subscribe() {
    if (!this._hass || !this.isConnected) return;
    if (this._connection === this._hass.connection) return;
    this._unsubscribe();
    const connection = this._hass.connection;
    this._connection = connection;
    try {
      const unsub = await connection.subscribeMessage(
        (message) => {
          this._instances = message.instances;
          this._error = "";
          this._render();
        },
        { type: "actualbudget/subscribe" }
      );
      // The panel may have closed while subscribing
      if (this._connection === connection) this._unsub = unsub;
      else unsub();
    } catch (err) {
      this._connection = null;
      this._error = `Couldn't load Actual Budget: ${err?.message || err}`;
      this._render();
    }
  }

  _unsubscribe() {
    if (this._unsub) Promise.resolve(this._unsub()).catch(() => {});
    this._unsub = null;
    this._connection = null;
  }

  get _inst() {
    const all = this._instances || [];
    return all.find((i) => i.entry_id === this._selected) || all[0];
  }

  // Run a command; returns true when it worked
  async _call(type, extra = {}, done = "") {
    const inst = this._inst;
    if (!inst || this._busy) return false;
    this._busy = true;
    this._syncButtons();
    try {
      await this._hass.callWS({ type: `actualbudget/${type}`, entry_id: inst.entry_id, ...extra });
      if (done) this._notify(done);
      return true;
    } catch (err) {
      this._notify(err?.message || String(err));
      return false;
    } finally {
      this._busy = false;
      this._syncButtons();
    }
  }

  async _loadList(query) {
    const inst = this._inst;
    const key = JSON.stringify([inst.entry_id, inst.revision, query]);
    if (key === this._listKey) return;
    this._listKey = key;
    try {
      const result = await this._hass.callWS({ type: "actualbudget/transactions", entry_id: inst.entry_id, ...query });
      if (this._listKey !== key) return; // a newer request has started
      this._list = result;
    } catch (err) {
      this._listKey = "";
      this._notify(err?.message || String(err));
      return;
    }
    this._renderList();
  }

  // ----------------------------------------------------------------- shell

  _build() {
    if (this._main) return;
    this.shadowRoot.innerHTML = `<style>${STYLE}</style>
      <header>
        <div class="bar">
          <ha-menu-button></ha-menu-button>
          <h1>Actual Budget</h1>
          <select id="instance" aria-label="Budget" hidden></select>
          <button class="icon" data-action="add" title="Add transaction" aria-label="Add transaction"><ha-icon icon="mdi:plus"></ha-icon></button>
          <button class="icon" data-action="bank_sync" title="Bank sync" aria-label="Bank sync"><ha-icon icon="mdi:bank-transfer"></ha-icon></button>
          <button class="icon" data-action="sync" title="Refresh" aria-label="Refresh"><ha-icon icon="mdi:refresh"></ha-icon></button>
        </div>
        <nav role="tablist">${TABS.map(
          ([id, label, icon]) =>
            `<button role="tab" data-tab="${id}"><ha-icon icon="${icon}"></ha-icon>${label}</button>`
        ).join("")}</nav>
      </header>
      <main></main>
      <dialog></dialog>
      <div class="toast" role="status" hidden></div>`;
    this._main = this.shadowRoot.querySelector("main");
    this._dialog = this.shadowRoot.querySelector("dialog");
    this._toast = this.shadowRoot.querySelector(".toast");
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
    this.shadowRoot.addEventListener("submit", (ev) => this._onSubmit(ev));
    this.shadowRoot.addEventListener("change", (ev) => {
      if (ev.target.id === "instance") {
        this._selected = ev.target.value;
        localStorage.setItem("actualbudget.entry", this._selected);
        this._filter = { search: "" };
        this._month = null;
        this._list = null;
        this._main.innerHTML = "";
        this._render();
      } else if (ev.target.id === "account") {
        this._filter.account_id = ev.target.value || undefined;
        this._limit = PAGE;
        this._render();
      }
    });
    this.shadowRoot.addEventListener("input", (ev) => {
      if (ev.target.id !== "search") return;
      this._filter.search = ev.target.value;
      this._limit = PAGE;
      clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(() => this._loadList(this._query()), 250);
    });
    this._syncMenu();
    this._render();
  }

  _syncMenu() {
    const menu = this.shadowRoot?.querySelector("ha-menu-button");
    if (!menu) return;
    menu.hass = this._hass;
    menu.narrow = this._narrow;
  }

  _syncButtons() {
    const inst = this._inst;
    const busy = this._busy || inst?.syncing;
    for (const button of this.shadowRoot.querySelectorAll(".bar [data-action]")) {
      button.hidden = !inst || (button.dataset.action !== "sync" && !inst.allow_edits);
      button.disabled = busy;
    }
  }

  _notify(text) {
    this._toast.textContent = text;
    this._toast.hidden = false;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => (this._toast.hidden = true), 5000);
  }

  _go(tab) {
    this._tab = tab;
    localStorage.setItem("actualbudget.tab", tab);
    this._main.innerHTML = "";
    this._listKey = "";
    this._list = null;
    this._render();
    this.scrollTop = 0;
  }

  // ---------------------------------------------------------------- render

  _money(value, blank = "—") {
    if (value === null || value === undefined) return blank;
    value = value || 0; // negating zero spending would print "-$0.00"
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency: this._inst.currency }).format(value);
    } catch {
      return `${value.toFixed(2)} ${this._inst.currency}`;
    }
  }

  _render() {
    if (!this._main) return;
    const inst = this._inst;
    for (const tab of this.shadowRoot.querySelectorAll("nav button")) {
      tab.setAttribute("aria-selected", String(tab.dataset.tab === this._tab));
    }
    const select = this.shadowRoot.querySelector("#instance");
    select.hidden = (this._instances?.length || 0) < 2;
    if (!select.hidden) {
      select.innerHTML = this._instances
        .map((i) => `<option value="${esc(i.entry_id)}" ${i === inst ? "selected" : ""}>${esc(i.title)}</option>`)
        .join("");
    }
    this._syncButtons();
    if (!inst) {
      const text = this._error || (this._instances ? "No budget is loaded." : "Loading…");
      this._main.innerHTML = `<div class="empty">${esc(text)}</div>`;
      return;
    }
    const error = inst.error ? `<div class="card banner bad">Sync failed: ${esc(inst.error)}</div>` : "";
    if (this._tab === "transactions") return this._renderTransactions(error);
    this._main.innerHTML = error + this[`_${this._tab}`](inst.data);
    if (this._tab === "overview") this._loadList({ limit: 8 });
    this._renderList();
  }

  _tile(label, value, tone = "") {
    return `<div class="card"><div class="label">${label}</div><div class="big ${tone}">${value}</div></div>`;
  }

  _overview(data) {
    const month = data.months[data.current_month];
    const overspent = (month?.groups || []).flatMap((g) => g.categories).filter((c) => c.balance < 0);
    const spending = (month?.groups || [])
      .flatMap((g) => g.categories)
      .filter((c) => c.spent < 0)
      .sort((a, b) => a.spent - b.spent)
      .slice(0, 8);
    const most = spending.length ? -spending[0].spent : 0;
    const values = data.net_worth_history.map((p) => p.value);
    const high = Math.max(0, ...values);
    const low = Math.min(0, ...values);
    const range = high - low || 1;

    return `
      <div class="tiles">
        ${this._tile("Net worth", this._money(data.net_worth), data.net_worth < 0 ? "bad" : "")}
        ${month?.to_budget === null || !month ? "" : this._tile("To budget", this._money(month.to_budget), month.to_budget < 0 ? "bad" : "good")}
        ${this._tile("Income this month", this._money(month?.income))}
        ${this._tile("Spent this month", this._money(month ? -month.spent : null))}
        ${this._tile("Budgeted this month", this._money(month?.budgeted))}
      </div>
      <h2>Needs attention</h2>
      ${
        data.uncategorized
          ? `<button class="card banner" data-action="uncategorized">${data.uncategorized} transaction${data.uncategorized === 1 ? "" : "s"} without a category</button>`
          : ""
      }
      ${overspent
        .map(
          (c) =>
            `<button class="card banner bad" data-action="category" data-id="${esc(c.id)}">${esc(c.name)} is overspent by ${this._money(-c.balance)}</button>`
        )
        .join("")}
      ${data.uncategorized || overspent.length ? "" : `<div class="card">All categorised and nothing overspent.</div>`}
      <h2>Net worth</h2>
      <div class="card"><div class="bars">${data.net_worth_history
        .map((p) => {
          const top = ((high - Math.max(p.value, 0)) / range) * 100;
          const height = (Math.abs(p.value) / range) * 100;
          return `<div title="${esc(monthName(p.month))}: ${esc(this._money(p.value))}"><div class="plot">
            <i class="${p.value < 0 ? "bad" : ""}" style="top:${top}%;height:${height}%"></i></div>${esc(monthName(p.month, "narrow"))}</div>`;
        })
        .join("")}</div></div>
      <h2>Top spending this month</h2>
      <div class="card list">${
        spending
          .map(
            (c) => `<button class="item" data-action="category" data-id="${esc(c.id)}">
              <div class="grow">${esc(c.name)}<div class="meter"><i style="width:${(-c.spent / most) * 100}%"></i></div></div>
              <span class="amount">${this._money(-c.spent)}</span></button>`
          )
          .join("") || `<div class="empty">Nothing spent yet.</div>`
      }</div>
      <h2>Recent transactions</h2>
      <div class="card list" id="list"><div class="empty">Loading…</div></div>`;
  }

  _budget(data) {
    const months = Object.keys(data.months).sort();
    if (!months.includes(this._month)) {
      this._month = months.includes(data.current_month) ? data.current_month : months.at(-1);
    }
    const month = data.months[this._month];
    if (!month) return `<div class="empty">This budget has no months yet.</div>`;
    const at = months.indexOf(this._month);
    const editable = this._inst.allow_edits;

    return `
      <div class="month">
        <button class="icon" data-action="month" data-id="${esc(months[at - 1] || "")}" aria-label="Previous month" ${at > 0 ? "" : "disabled"}><ha-icon icon="mdi:chevron-left"></ha-icon></button>
        <span>${esc(monthName(this._month))}</span>
        <button class="icon" data-action="month" data-id="${esc(months[at + 1] || "")}" aria-label="Next month" ${at < months.length - 1 ? "" : "disabled"}><ha-icon icon="mdi:chevron-right"></ha-icon></button>
      </div>
      <div class="tiles">
        ${month.to_budget === null ? "" : this._tile("To budget", this._money(month.to_budget), month.to_budget < 0 ? "bad" : "good")}
        ${this._tile("Budgeted", this._money(month.budgeted))}
        ${this._tile("Spent", this._money(-month.spent))}
        ${this._tile("Income", this._money(month.income))}
      </div>
      ${month.groups
        .filter((g) => !g.hidden)
        .map((group) => {
          const rows = group.categories.filter((c) => !c.hidden);
          return `<h2>${esc(group.name)}</h2><div class="card list"><table class="table">
            <thead><tr><th>Category</th><th>Budgeted</th><th>Spent</th><th>Left</th></tr></thead>
            <tbody>${rows
              .map((c) => {
                const spent = Math.max(0, -c.spent);
                const funds = spent + Math.max(0, c.balance);
                const width = funds ? Math.min(100, (spent / funds) * 100) : 0;
                return `<tr>
                  <td><button class="link" data-action="category" data-id="${esc(c.id)}" data-month="${esc(this._month)}">${esc(c.name)}</button>
                    <div class="meter"><i class="${c.balance < 0 ? "bad" : ""}" style="width:${c.balance < 0 ? 100 : width}%"></i></div></td>
                  <td>${
                    editable
                      ? `<button class="link edit" data-action="budget" data-id="${esc(c.id)}" aria-label="Change budget for ${esc(c.name)}">${this._money(c.budgeted)}</button>`
                      : this._money(c.budgeted)
                  }</td>
                  <td>${this._money(-c.spent)}</td>
                  <td class="${c.balance < 0 ? "bad" : ""}">${this._money(c.balance)}</td></tr>`;
              })
              .join("")}</tbody></table></div>`;
        })
        .join("")}`;
  }

  _accounts(data) {
    const groups = [
      ["On budget", data.accounts.filter((a) => !a.closed && !a.off_budget)],
      ["Off budget", data.accounts.filter((a) => !a.closed && a.off_budget)],
      ["Closed", data.accounts.filter((a) => a.closed)],
    ];
    return (
      groups
        .filter(([, accounts]) => accounts.length)
        .map(
          ([title, accounts]) => `
        <h2><span>${title}</span><span class="amount">${this._money(accounts.reduce((sum, a) => sum + a.balance, 0))}</span></h2>
        <div class="card list">${accounts
          .map(
            (a) => `<button class="item" data-action="account" data-id="${esc(a.id)}">
              <div class="grow">${esc(a.name)}</div>
              <span class="amount ${a.balance < 0 ? "bad" : ""}">${this._money(a.balance)}</span></button>`
          )
          .join("")}</div>`
        )
        .join("") || `<div class="empty">No accounts yet.</div>`
    );
  }

  _query() {
    const query = { limit: this._limit };
    for (const [key, value] of Object.entries(this._filter)) if (value) query[key] = value;
    return query;
  }

  // The toolbar is built once so typing in the search box is never interrupted
  _renderTransactions(error) {
    const data = this._inst.data;
    if (!this._main.querySelector("#search")) {
      this._main.innerHTML = `<div id="error"></div>
        <div class="toolbar">
          <input id="search" type="search" placeholder="Search payee, category, amount…" value="${esc(this._filter.search)}">
          <select id="account" aria-label="Account"></select>
          <button class="act" data-action="toggle_uncategorized">Uncategorized</button>
        </div>
        <div class="toolbar" id="chips"></div>
        <div class="card list" id="list"><div class="empty">Loading…</div></div>
        <div class="buttons"><button class="act" data-action="more" hidden>Show more</button></div>`;
    }
    this._main.querySelector("#error").innerHTML = error;
    this._main.querySelector("#account").innerHTML =
      `<option value="">All accounts</option>` +
      data.accounts
        .map((a) => `<option value="${esc(a.id)}" ${a.id === this._filter.account_id ? "selected" : ""}>${esc(a.name)}</option>`)
        .join("");
    this._main
      .querySelector('[data-action="toggle_uncategorized"]')
      .setAttribute("aria-pressed", String(Boolean(this._filter.uncategorized)));
    const category = data.categories.find((c) => c.id === this._filter.category_id);
    const chips = [category?.name, this._filter.month && monthName(this._filter.month)].filter(Boolean);
    this._main.querySelector("#chips").innerHTML = chips.length
      ? `<button class="act solid" data-action="clear">${esc(chips.join(" · "))} ✕</button>`
      : "";
    this._loadList(this._query());
    this._renderList();
  }

  _renderList() {
    const list = this._main.querySelector("#list");
    if (!list || !this._list) return;
    const editable = this._inst.allow_edits;
    list.innerHTML =
      this._list.transactions
        .map((t) => {
          const tag = editable ? "button" : "div";
          const category = t.needs_category
            ? `<span class="pill">No category</span>`
            : esc(t.category || (t.transfer ? "Transfer" : ""));
          return `<${tag} class="item" data-action="transaction" data-id="${esc(t.id)}">
            <div class="grow">${esc(t.payee || "No payee")} ${category ? `· ${category}` : ""}
              <div class="label">${esc(dayName(t.date))} · ${esc(t.account)}${t.notes ? ` · ${esc(t.notes)}` : ""}</div></div>
            <span class="amount ${t.amount > 0 ? "good" : ""}">${this._money(t.amount)}</span></${tag}>`;
        })
        .join("") || `<div class="empty">No transactions.</div>`;
    const more = this._main.querySelector('[data-action="more"]');
    if (more) more.hidden = this._list.total <= this._list.transactions.length || this._limit >= 1000;
  }

  // --------------------------------------------------------------- actions

  _onClick(ev) {
    const tab = ev.target.closest("[data-tab]");
    if (tab) {
      if (tab.dataset.tab === "transactions") {
        this._filter = { search: "" };
        this._limit = PAGE;
      }
      return this._go(tab.dataset.tab);
    }
    const target = ev.target.closest("[data-action]");
    if (!target || target.disabled) return;
    const { action, id, month } = target.dataset;
    const show = (filter) => {
      this._filter = { search: "", ...filter };
      this._limit = PAGE;
      this._go("transactions");
    };
    if (action === "sync") this._call("sync", {}, "Up to date");
    else if (action === "bank_sync") this._call("bank_sync", {}, "Bank sync finished");
    else if (action === "add") this._addDialog();
    else if (action === "uncategorized") show({ uncategorized: true });
    else if (action === "category") show({ category_id: id, month: month || this._inst.data.current_month });
    else if (action === "account") show({ account_id: id });
    else if (action === "clear") show({});
    else if (action === "toggle_uncategorized") {
      this._filter.uncategorized = !this._filter.uncategorized;
      this._limit = PAGE;
      this._render();
    } else if (action === "more") {
      this._limit += PAGE;
      this._loadList(this._query());
    } else if (action === "month") {
      this._month = id;
      this._render();
    } else if (action === "budget") this._budgetDialog(id);
    else if (action === "transaction" && this._inst.allow_edits) this._categoryDialog(id);
    else if (action === "cancel") this._dialog.close();
  }

  _categoryOptions(selected) {
    const groups = new Map();
    for (const c of this._inst.data.categories) {
      if (c.hidden && c.id !== selected) continue;
      if (!groups.has(c.group)) groups.set(c.group, []);
      groups.get(c.group).push(c);
    }
    return (
      `<option value="">No category</option>` +
      [...groups]
        .map(
          ([group, categories]) =>
            `<optgroup label="${esc(group)}">${categories
              .map((c) => `<option value="${esc(c.id)}" ${c.id === selected ? "selected" : ""}>${esc(c.name)}</option>`)
              .join("")}</optgroup>`
        )
        .join("")
    );
  }

  _open(kind, id, title, fields, save = "Save") {
    // Remember which budget the dialog was opened for
    this._dialog.innerHTML = `<form data-kind="${kind}" data-id="${esc(id)}" data-entry="${esc(this._inst.entry_id)}">
      <h3>${esc(title)}</h3>${fields}
      <div class="buttons"><button type="button" class="act" data-action="cancel">Cancel</button>
      <button type="submit" class="act solid">${save}</button></div></form>`;
    this._dialog.showModal();
  }

  _budgetDialog(categoryId) {
    const category = this._inst.data.months[this._month].groups
      .flatMap((g) => g.categories)
      .find((c) => c.id === categoryId);
    this._open(
      "budget",
      categoryId,
      `${category.name} · ${monthName(this._month)}`,
      `<label>Budgeted<input name="amount" type="number" step="0.01" inputmode="decimal" required value="${category.budgeted}"></label>
       <input type="hidden" name="month" value="${esc(this._month)}">`
    );
  }

  _categoryDialog(transactionId) {
    const t = this._list?.transactions.find((row) => row.id === transactionId);
    if (!t) return;
    this._open(
      "category",
      transactionId,
      `${t.payee || "No payee"} · ${this._money(t.amount)}`,
      `<div class="label">${esc(dayName(t.date))} · ${esc(t.account)}</div>
       <label>Category<select name="category">${this._categoryOptions(t.category_id)}</select></label>`
    );
  }

  _addDialog() {
    const data = this._inst.data;
    const accounts = data.accounts.filter((a) => !a.closed);
    if (!accounts.length) return this._notify("Add an account in Actual first");
    this._open(
      "add",
      "",
      "Add transaction",
      `<label>Account<select name="account">${accounts
        .map((a) => `<option value="${esc(a.id)}" ${a.id === this._filter.account_id ? "selected" : ""}>${esc(a.name)}</option>`)
        .join("")}</select></label>
       <label>Type<select name="sign"><option value="-1">Payment</option><option value="1">Deposit</option></select></label>
       <label>Amount<input name="amount" type="number" step="0.01" min="0.01" inputmode="decimal" required></label>
       <label>Date<input name="date" type="date" required value="${today()}"></label>
       <label>Payee<input name="payee" list="payees" autocomplete="off"></label>
       <datalist id="payees">${data.payees.map((p) => `<option value="${esc(p)}">`).join("")}</datalist>
       <label>Category<select name="category">${this._categoryOptions(null)}</select></label>
       <label>Notes<input name="notes"></label>`,
      "Add"
    );
  }

  async _onSubmit(ev) {
    ev.preventDefault();
    const form = ev.target;
    const { kind, id, entry } = form.dataset;
    if (entry !== this._inst?.entry_id) return this._dialog.close();
    const v = Object.fromEntries(new FormData(form));
    let ok;
    if (kind === "budget") {
      ok = await this._call("set_budget", { month: v.month, category_id: id, amount: Number(v.amount) }, "Budget updated");
    } else if (kind === "category") {
      ok = await this._call("set_category", { transaction_id: id, category_id: v.category || null }, "Category saved");
    } else {
      ok = await this._call(
        "add_transaction",
        {
          account_id: v.account,
          date: v.date,
          amount: Number(v.sign) * Math.abs(Number(v.amount)),
          payee: v.payee,
          category_id: v.category || null,
          notes: v.notes,
        },
        "Transaction added"
      );
    }
    if (ok) this._dialog.close();
  }
}

customElements.define("actualbudget-panel", ActualBudgetPanel);
