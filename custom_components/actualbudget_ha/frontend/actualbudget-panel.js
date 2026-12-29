// Actual Budget panel for Home Assistant.
// Totals come from the actualbudget_ha/subscribe feed; transaction lists are
// fetched on demand. No external imports.

const TABS = [
  ["overview", "Overview", "mdi:view-dashboard"],
  ["budget", "Budget", "mdi:wallet"],
  ["transactions", "Transactions", "mdi:swap-horizontal"],
  ["accounts", "Accounts", "mdi:bank"],
];
const PAGE = 100;
const IDLE = 5 * 60 * 1000; // after this long untouched the panel goes home
const VIEW_KEY = "actualbudget.view"; // last view and when it was last used
const STATE_KEY = "actualbudgetPanel"; // our part of history.state

const HUES = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#4a3aa7", "#e34948", "#e87ba4", "#008300"];
const PREFS_KEY = "actualbudget_panel";
const SECTIONS = {
  summary: "Summary tiles",
  favorites: "Favorites",
  attention: "Needs attention",
  cashflow: "Cash flow",
  spending: "Top spending",
  recent: "Recent transactions",
};
const PERIODS = [
  ["month", "This month"],
  ["last", "Last month"],
  ["3", "Last 3 months"],
  ["ytd", "Year to date"],
  ["12", "Last 12 months"],
];
const DEFAULT_PREFS = {
  theme: "auto",
  density: "comfortable",
  text: "normal",
  corners: "default",
  labels: true,
  cents: true,
  privacy: false,
  startTab: "overview",
  sections: Object.keys(SECTIONS),
  hiddenSections: [],
  recent: 8,
  flowPeriod: "month",
  flowDetail: "categories",
  flowIncome: "payee",
  flowColors: "multi",
  showHidden: false,
  favorites: {}, // category ids, per budget
};
const REASONS = [
  ["overspent", "Overspent"],
  ["low", "Running low"],
  ["spent", "Spending"],
];
const THEMES = {
  light: ["#fafafa", "#ffffff", "#212121", "#727272", "#e0e0e0", "#eeeeee"],
  dark: ["#111111", "#1c1c1c", "#e1e1e1", "#9b9b9b", "#333333", "#282828"],
};
const THEME_VARS = [
  "--primary-background-color",
  "--card-background-color",
  "--primary-text-color",
  "--secondary-text-color",
  "--divider-color",
  "--secondary-background-color",
];
const CHOICES = {
  theme: [["auto", "Follow Home Assistant"], ["light", "Light"], ["dark", "Dark"]],
  density: [["comfortable", "Comfortable"], ["compact", "Compact"]],
  text: [["small", "Small"], ["normal", "Normal"], ["large", "Large"]],
  corners: [["default", "Theme default"], ["square", "Square"], ["round", "Rounded"]],
  startTab: TABS.map(([id, label]) => [id, label]),
  recent: [[5, "5"], [8, "8"], [15, "15"]],
  flowPeriod: PERIODS,
  flowDetail: [["categories", "Categories"], ["groups", "Groups only"]],
  flowIncome: [["payee", "Who paid"], ["category", "Income category"]],
  flowColors: [["multi", "One per group"], ["accent", "Accent only"]],
};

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
main > .tiles:not(:first-child) { margin-top:20px; }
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
.link { background:none; border:0; padding:4px 0; min-height:32px; font:inherit; color:inherit; cursor:pointer; text-align:left; }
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
:host(.privacy) .money { filter:blur(7px); }
:host(.compact) .card { padding:8px 10px; }
:host(.compact) .card.list { padding:0; }
:host(.compact) .item { min-height:40px; padding:4px 10px; }
:host(.compact) .table th, :host(.compact) .table td { padding-top:3px; padding-bottom:3px; }
:host(.compact) .big { font-size:18px; }
:host(.compact) h2 { margin-top:12px; }
.bar .icon { display:flex; gap:6px; align-items:center; justify-content:center; padding:0 10px; font:inherit; font-size:14px; }
.star { background:none; border:0; padding:4px 6px 4px 0; min-width:28px; min-height:32px; font:inherit; font-size:17px; cursor:pointer;
  color:var(--secondary-text-color); }
.star[aria-pressed="true"] { color:#eda100; }
button.favorite { font:inherit; color:inherit; text-align:left; cursor:pointer; }
.flow { overflow-x:auto; }
.flow svg { display:block; }
.flow text { font-size:12px; fill:var(--primary-text-color); }
.flow text.money { font-size:11px; fill:var(--secondary-text-color); }
.flow .node[data-action] { cursor:pointer; }
h2 select { font-size:13px; min-height:32px; padding:2px 8px; }
.setting { display:flex; gap:12px; align-items:center; justify-content:space-between; min-height:44px; }
.setting + .setting { border-top:1px solid var(--divider-color); }
.setting input[type=checkbox] { min-height:20px; width:20px; flex:none; }
.setting input[type=number] { width:90px; }
.setting input[type=color] { width:56px; padding:2px; }
.setting .act { min-height:32px; padding:2px 10px; }
.pair .item + .item { border-top:0; }
details summary { cursor:pointer; min-height:44px; line-height:44px; font-weight:500; padding:0 4px; margin-top:12px; }
details .table input { width:20px; min-height:20px; }
details .table th:not(:first-child), details .table td:not(:first-child) { text-align:center; }
@media (max-width: 700px) {
  .bar { gap:4px; padding:0 8px; }
  .bar .icon { padding:0 8px; }
  .bar .text { display:none; }
  .toolbar input[type=search] { flex-basis:100%; }
  nav { position:fixed; left:0; right:0; bottom:0; z-index:2; padding-bottom:env(safe-area-inset-bottom);
    background:var(--app-header-background-color, var(--primary-color)); }
  nav button { flex:1 1 0; flex-direction:column; gap:2px; padding:6px 2px; font-size:12px; min-height:56px;
    border-bottom:0; border-top:3px solid transparent; }
  nav button[aria-selected="true"] { border-top-color:currentColor; }
  main { padding-bottom:calc(88px + env(safe-area-inset-bottom)); }
  .table { font-size:13px; }
  .table th, .table td { padding-left:3px; padding-right:3px; }
  .table th:first-child, .table td:first-child { width:34%; padding-left:10px; }
  .table th:last-child, .table td:last-child { padding-right:8px; }
  .setting .act { min-height:40px; min-width:40px; }
  .toast { bottom:calc(72px + env(safe-area-inset-bottom)); }
}
`;

class ActualBudgetPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._instances = null;
    this._error = "";
    this._tab = "overview";
    this._ready = false; // the opening view is chosen once preferences are in
    this._restored = false;
    this._popping = false;
    this._dirty = false;
    this._depth = 0;
    this._active = Date.now();
    this._saved = 0;
    this._onPop = () => this._popped();
    this._onLocation = () => this._located();
    this._onVisible = () => document.visibilityState === "visible" && this._checkIdle();
    this._onActivity = () => this._touch();
    this._prefs = { ...DEFAULT_PREFS };
    this._prefsLoaded = false;
    this._flowPeriod = null;
    this._candidates = [];
    this._targets = [];
    this._notifyOpen = false;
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
    if (!this._prefsLoaded) this._loadPrefs();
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
    this._path = location.pathname.split("/")[1];
    window.addEventListener("popstate", this._onPop);
    window.addEventListener("location-changed", this._onLocation);
    document.addEventListener("visibilitychange", this._onVisible);
    this._idleTimer = setInterval(() => this._checkIdle(), 10000);
    this._restore();
  }

  disconnectedCallback() {
    this._unsubscribe();
    clearTimeout(this._toastTimer);
    clearTimeout(this._searchTimer);
    clearInterval(this._idleTimer);
    window.removeEventListener("popstate", this._onPop);
    window.removeEventListener("location-changed", this._onLocation);
    document.removeEventListener("visibilitychange", this._onVisible);
    // Leaving closes any dialog; choose the view afresh if this element comes back
    this._dialog?.open && this._dialog.close();
    this._restored = this._ready = this._popping = false;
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
          this._targets = message.notify_targets || [];
          this._error = "";
          this._render();
        },
        { type: "actualbudget_ha/subscribe" }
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

  // Preferences follow the Home Assistant user across devices
  async _loadPrefs() {
    this._prefsLoaded = true;
    try {
      const result = await this._hass.callWS({ type: "frontend/get_user_data", key: PREFS_KEY });
      this._prefs = { ...DEFAULT_PREFS, ...(result?.value || {}) };
    } catch {
      this._prefs = { ...DEFAULT_PREFS };
    }
    this._prefsReady = true;
    this._restore();
    if (this._main) this._redraw();
  }

  async _savePrefs(changes, redraw = true) {
    this._prefs = { ...this._prefs, ...changes };
    if (redraw) this._redraw();
    else this._render();
    try {
      await this._hass.callWS({ type: "frontend/set_user_data", key: PREFS_KEY, value: this._prefs });
    } catch (err) {
      this._notify(err?.message || String(err));
    }
  }

  _redraw() {
    this._applyLook();
    this._main.innerHTML = "";
    this._listKey = "";
    this._list = null;
    this._render();
  }

  _applyLook() {
    const prefs = this._prefs;
    const style = this.style;
    THEME_VARS.forEach((name, i) => {
      if (THEMES[prefs.theme]) style.setProperty(name, THEMES[prefs.theme][i]);
      else style.removeProperty(name);
    });
    style.colorScheme = THEMES[prefs.theme] ? prefs.theme : "";
    const radius = { square: "0px", round: "22px" }[prefs.corners];
    if (radius) style.setProperty("--ha-card-border-radius", radius);
    else style.removeProperty("--ha-card-border-radius");
    this.classList.toggle("compact", prefs.density === "compact");
    this.classList.toggle("privacy", prefs.privacy);
    if (this._main) this._main.style.zoom = { small: 0.9, large: 1.15 }[prefs.text] || 1;
  }

  _notifications() {
    return { targets: [], low_percent: 20, categories: {}, ...(this._inst.options.notifications || {}) };
  }

  async _setOptions(changes) {
    const inst = this._inst;
    inst.options = { ...inst.options, ...changes }; // so a second click builds on the first
    try {
      await this._hass.callWS({ type: "actualbudget_ha/set_options", entry_id: inst.entry_id, ...changes });
      this._notify("Saved");
    } catch (err) {
      this._notify(err?.message || String(err));
    }
  }

  // Run a command; returns true when it worked
  async _call(type, extra = {}, done = "") {
    const inst = this._inst;
    if (!inst || this._busy) return false;
    this._busy = true;
    this._syncButtons();
    try {
      const result = await this._hass.callWS({ type: `actualbudget_ha/${type}`, entry_id: inst.entry_id, ...extra });
      if (done) this._notify(typeof done === "function" ? done(result) : done);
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
      const result = await this._hass.callWS({ type: "actualbudget_ha/transactions", entry_id: inst.entry_id, ...query });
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
          <button class="icon back" data-action="back" title="Back" aria-label="Back" hidden><ha-icon icon="mdi:arrow-left"></ha-icon></button>
          <h1>Actual Budget</h1>
          <select id="instance" aria-label="Budget" hidden></select>
          ${[
            ["add", "mdi:plus", "Add", "Add transaction"],
            ["bank_sync", "mdi:bank-transfer", "Bank sync", "Import new transactions from your bank"],
            ["sync", "mdi:refresh", "Refresh", "Fetch the latest from Actual"],
            ["settings", "mdi:cog", "", "Settings"],
          ]
            .map(
              ([action, icon, label, title]) =>
                `<button class="icon" data-action="${action}" title="${title}" aria-label="${title}"><ha-icon icon="${icon}"></ha-icon><span class="text">${label}</span></button>`
            )
            .join("")}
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
      const { pref, option, section } = ev.target.dataset;
      const value = ev.target.type === "checkbox" ? ev.target.checked : ev.target.value;
      if (pref) {
        this._savePrefs({ [pref]: pref === "recent" ? Number(value) : value });
      } else if (section) {
        const hidden = new Set(this._prefs.hiddenSections);
        hidden[value ? "delete" : "add"](section);
        this._savePrefs({ hiddenSections: [...hidden] });
      } else if (option) {
        const number = ev.target.type === "number" ? Math.round(Number(value)) : value;
        this._setOptions({ [option]: number });
      } else if (ev.target.dataset.target) {
        const mine = this._notifications();
        const targets = new Set(mine.targets);
        targets[value ? "add" : "delete"](ev.target.dataset.target);
        this._setOptions({ notifications: { ...mine, targets: [...targets] } });
      } else if (ev.target.dataset.reason) {
        const mine = this._notifications();
        const { category, reason } = ev.target.dataset;
        const reasons = new Set(mine.categories[category] || []);
        reasons[value ? "add" : "delete"](reason);
        const categories = { ...mine.categories, [category]: [...reasons] };
        if (!reasons.size) delete categories[category];
        this._setOptions({ notifications: { ...mine, categories } });
      } else if (ev.target.id === "low") {
        const percent = Math.min(90, Math.max(1, Math.round(Number(value)) || 20));
        this._setOptions({ notifications: { ...this._notifications(), low_percent: percent } });
      } else if (ev.target.id === "period") {
        this._flowPeriod = value;
        this._render();
      } else if (ev.target.id === "instance") {
        this._selected = ev.target.value;
        localStorage.setItem("actualbudget.entry", this._selected);
        this._filter = { search: "" };
        this._month = null;
        this._list = null;
        this._main.innerHTML = "";
        this._render();
        this._remember();
      } else if (ev.target.id === "account") {
        this._filter.account_id = ev.target.value || undefined;
        this._limit = PAGE;
        this._render();
        this._remember();
      }
    });
    this.shadowRoot.addEventListener("input", (ev) => {
      if (ev.target.id !== "search") return;
      this._filter.search = ev.target.value;
      this._limit = PAGE;
      clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(() => {
        this._loadList(this._query());
        this._remember();
      }, 250);
    });
    for (const type of ["pointerdown", "keydown", "input", "wheel", "touchmove", "scroll"]) {
      this.addEventListener(type, this._onActivity, { passive: true });
    }
    this.shadowRoot.addEventListener("scroll", this._onActivity, { capture: true, passive: true });
    this._dialog.addEventListener("input", () => (this._dirty = true));
    this._dialog.addEventListener("change", () => (this._dirty = true));
    // Escape, Cancel and Save also take the dialog's history step back
    this._dialog.addEventListener("close", () => {
      if (this.isConnected && history.state?.[STATE_KEY]?.dialog) this._back();
    });
    this._syncMenu();
    this._applyLook();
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
    for (const button of this.shadowRoot.querySelectorAll(".bar [data-action]:not(.back)")) {
      const action = button.dataset.action;
      button.querySelector(".text").hidden = !this._prefs.labels;
      if (action === "settings") continue;
      button.hidden =
        !inst ||
        (action !== "sync" && !inst.allow_edits) ||
        (action === "bank_sync" && !inst.data.bank_linked);
      button.disabled = busy;
    }
  }

  _notify(text) {
    this._toast.textContent = text;
    this._toast.hidden = false;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => (this._toast.hidden = true), 5000);
  }

  // ------------------------------------------------------------ navigation
  // The history entry at depth 0 is always the home view; every step away from
  // it (a tab, a drill-down, a dialog) is one more entry, so Back undoes it.

  get _homeTab() {
    return TABS.some(([id]) => id === this._prefs.startTab) ? this._prefs.startTab : "overview";
  }

  _homeView() {
    return { tab: this._homeTab, filter: { search: "" }, month: null };
  }

  _view() {
    return { tab: this._tab, filter: { ...this._filter }, month: this._month };
  }

  _sameView(a, b) {
    const key = (v) =>
      JSON.stringify([v.tab, Object.entries(v.filter || {}).filter(([, x]) => x).sort(), v.tab === "budget" ? v.month : null]);
    return key(a) === key(b);
  }

  _write(method, depth, dialog = false) {
    const state = { ...this._view(), depth, ...(dialog ? { dialog } : {}) };
    history[method]({ ...history.state, [STATE_KEY]: state }, "");
    this._depth = depth;
    this._syncBack();
  }

  // Keep the current history entry and the stored last view up to date
  _remember() {
    const state = history.state?.[STATE_KEY];
    if (state && !this._popping) this._write("replaceState", state.depth, state.dialog);
    this._store();
  }

  _store() {
    this._saved = Date.now();
    localStorage.setItem(VIEW_KEY, JSON.stringify({ ...this._view(), active: this._active }));
  }

  _touch() {
    this._active = Date.now();
    this._idled = false;
    if (this._ready && this._active - this._saved > 2000) this._store();
  }

  _syncBack() {
    const back = this.shadowRoot.querySelector(".back");
    if (!back) return;
    back.hidden = !this._depth;
    this.shadowRoot.querySelector("ha-menu-button").hidden = !!this._depth;
  }

  // Choose the view to open on: where this history entry or the last visit left
  // off, unless that was too long ago
  _restore() {
    if (this._restored || !this._prefsReady || !this.isConnected) return;
    this._restored = this._ready = true;
    let last = null;
    try {
      last = JSON.parse(localStorage.getItem(VIEW_KEY));
    } catch {
      /* nothing usable stored */
    }
    const fresh = !!last && Date.now() - last.active < IDLE && TABS.concat([["settings"]]).some(([id]) => id === last.tab);
    this._active = Date.now();
    const state = history.state?.[STATE_KEY];
    if (state?.depth) {
      // Back on an entry of ours, after a reload or a visit to another page
      this._depth = state.depth;
      if (fresh && !state.dialog) this._apply(state);
      else {
        this._apply(fresh ? state : this._homeView());
        this._back(fresh ? 1 : state.depth);
      }
    } else {
      this._apply(this._homeView());
      this._write("replaceState", 0);
      if (fresh && !this._sameView(last, this._homeView())) {
        this._apply(last);
        this._write("pushState", 1);
      }
    }
    this._store();
  }

  _apply(view) {
    this._tab = view.tab;
    this._filter = { search: "", ...view.filter };
    this._month = view.month;
    this._limit = PAGE;
    this._listKey = "";
    this._list = null;
    this._syncBack();
    if (!this._main) return;
    this._main.innerHTML = "";
    this._render();
    this.scrollTop = 0;
  }

  // Open a view as a new history step
  _go(tab, filter = {}) {
    if (!this._ready || this._popping) return;
    const view = { tab, filter: { search: "", ...filter }, month: tab === "budget" ? this._month : null };
    if (this._sameView(view, this._view())) return void (this.scrollTop = 0);
    // Going home unwinds to the first entry, so Back there leaves the panel
    if (this._depth && this._sameView({ ...view, month: null }, this._homeView())) return this._back(this._depth);
    this._apply(view);
    this._write("pushState", this._depth + 1);
    this._store();
  }

  _back(steps = 1) {
    if (this._popping || !steps) return;
    this._popping = true;
    history.go(-steps);
  }

  _ours() {
    return location.pathname.split("/")[1] === this._path;
  }

  _popped() {
    this._popping = false;
    if (!this._ready || !this._ours()) return;
    const state = history.state?.[STATE_KEY];
    if (!state) return;
    // A dialog can't be reopened by going forward
    if (state.dialog && !this._dialog.open) return this._back();
    this._depth = state.depth;
    if (!state.dialog && this._dialog.open) this._dialog.close();
    const view = state.depth ? state : this._homeView();
    if (this._sameView(view, this._view())) this._syncBack();
    else this._apply(view);
    this._remember();
  }

  // Home Assistant navigated here again (its sidebar): that entry is a fresh start
  _located() {
    if (!this._ready || !this._ours() || history.state?.[STATE_KEY]) return;
    if (this._dialog.open) this._dialog.close();
    this._apply(this._homeView());
    this._write("replaceState", 0);
    this._store();
  }

  _checkIdle() {
    if (!this._ready || this._idled || this._popping || this._busy || Date.now() - this._active < IDLE) return;
    // Never throw away something half typed
    if (this._dialog.open && this._dirty) return;
    const field = this.shadowRoot.activeElement;
    if (this._tab === "settings" && field?.type === "number" && field.value !== field.defaultValue) return;
    this._idled = true;
    if (this._dialog.open) this._dialog.close();
    this._flowPeriod = null;
    const steps = history.state?.[STATE_KEY]?.depth;
    this._apply(this._homeView());
    if (steps) this._back(steps);
    else this._store();
  }

  // ---------------------------------------------------------------- render

  // For HTML; blurred when amounts are hidden
  _money(value, blank = "—") {
    return `<span class="money">${esc(this._amount(value, blank))}</span>`;
  }

  // Plain text, for titles and other places that can't hold markup
  _amount(value, blank = "—") {
    if (value === null || value === undefined) return blank;
    value = value || 0; // negating zero spending would print "-$0.00"
    try {
      const whole = this._prefs.cents ? {} : { minimumFractionDigits: 0, maximumFractionDigits: 0 };
      return new Intl.NumberFormat(undefined, { style: "currency", currency: this._inst.currency, ...whole }).format(value);
    } catch {
      return `${value.toFixed(2)} ${this._inst.currency}`;
    }
  }

  _render() {
    if (!this._main) return;
    const inst = this._ready ? this._inst : undefined;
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
      const text = this._error || (this._ready && this._instances ? "No budget is loaded." : "Loading…");
      this._main.innerHTML = `<div class="empty">${esc(text)}</div>`;
      return;
    }
    const error = inst.error ? `<div class="card banner bad">Sync failed: ${esc(inst.error)}</div>` : "";
    if (this._tab === "settings") {
      // Don't rebuild a form that is being typed into
      if (this.shadowRoot.activeElement?.type !== "number" || !this._main.firstChild) this._main.innerHTML = error + this._settings();
      return;
    }
    if (this._tab === "transactions") return this._renderTransactions(error);
    this._main.innerHTML = error + this[`_${this._tab}`](inst.data);
    if (this._tab === "overview") this._loadList({ limit: this._prefs.recent });
    this._renderList();
  }

  _tile(label, value, tone = "") {
    return `<div class="card"><div class="label">${label}</div><div class="big ${tone}">${value}</div></div>`;
  }

  _overview(data) {
    const month = data.months[data.current_month];
    const categories = (month?.groups || []).flatMap((g) => g.categories);
    const overspent = categories.filter((c) => c.balance < 0);
    const spending = categories
      .filter((c) => c.spent < 0)
      .sort((a, b) => a.spent - b.spent)
      .slice(0, 8);
    const most = spending.length ? -spending[0].spent : 0;
    const transfers = data.transfer_suggestions.length;
    const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

    const favorites = this._favorites()
      .map((id) => categories.find((c) => c.id === id))
      .filter(Boolean);

    const sections = {
      favorites: () => `<h2>Favorites</h2>${
        favorites.length
          ? `<div class="tiles">${favorites
              .map((c) => {
                const spent = Math.max(0, -c.spent);
                const funds = spent + Math.max(0, c.balance);
                const used = c.balance < 0 ? 100 : funds ? (spent / funds) * 100 : 0;
                return `<button class="card favorite" data-action="category" data-id="${esc(c.id)}">
                  <div class="label">${esc(c.name)}</div>
                  <div class="big ${c.balance < 0 ? "bad" : "good"}">${this._money(c.balance)}</div>
                  <div class="label">${c.balance < 0 ? "over" : "left"} · ${this._money(spent)} spent</div>
                  <div class="meter"><i class="${c.balance < 0 ? "bad" : ""}" style="width:${used}%"></i></div></button>`;
              })
              .join("")}</div>`
          : `<div class="card label">Star a category on the Budget tab to see what's left in it here.</div>`
      }`,
      summary: () => `<div class="tiles">
        ${!month || month.to_budget === null ? "" : this._tile("To budget", this._money(month.to_budget), month.to_budget < 0 ? "bad" : "good")}
        ${this._tile("Income this month", this._money(month?.income))}
        ${this._tile("Spent this month", this._money(month ? -month.spent : null))}
        ${this._tile("Budgeted this month", this._money(month?.budgeted))}
      </div>`,
      attention: () => `<h2>Needs attention</h2>
        ${
          data.uncategorized
            ? `<button class="card banner" data-action="uncategorized">${plural(data.uncategorized, "transaction")} without a category</button>`
            : ""
        }
        ${transfers ? `<button class="card banner" data-action="uncategorized">${plural(transfers, "possible transfer")} to link</button>` : ""}
        ${overspent
          .map(
            (c) =>
              `<button class="card banner bad" data-action="category" data-id="${esc(c.id)}">${esc(c.name)} is overspent by ${this._money(-c.balance)}</button>`
          )
          .join("")}
        ${data.uncategorized || overspent.length ? "" : `<div class="card">All categorised and nothing overspent.</div>`}`,
      cashflow: () => this._cashFlow(data),
      spending: () => `<h2>Top spending this month</h2>
        <div class="card list">${
          spending
            .map(
              (c) => `<button class="item" data-action="category" data-id="${esc(c.id)}">
                <div class="grow">${esc(c.name)}<div class="meter"><i style="width:${(-c.spent / most) * 100}%"></i></div></div>
                <span class="amount">${this._money(-c.spent)}</span></button>`
            )
            .join("") || `<div class="empty">Nothing spent yet.</div>`
        }</div>`,
      recent: () => `<h2>Recent transactions</h2>
        <div class="card list" id="list"><div class="empty">Loading…</div></div>`,
    };
    const hidden = new Set(this._prefs.hiddenSections);
    return this._sectionOrder()
      .filter((id) => !hidden.has(id))
      .map((id) => sections[id]())
      .join("");
  }

  _favorites() {
    return this._prefs.favorites?.[this._inst.entry_id] || [];
  }

  _toggleFavorite(categoryId) {
    const mine = this._favorites();
    const next = mine.includes(categoryId) ? mine.filter((id) => id !== categoryId) : [...mine, categoryId];
    this._savePrefs({ favorites: { ...this._prefs.favorites, [this._inst.entry_id]: next } }, false);
  }

  _sectionOrder() {
    const known = this._prefs.sections.filter((id) => SECTIONS[id]);
    return [...known, ...Object.keys(SECTIONS).filter((id) => !known.includes(id))];
  }

  // ------------------------------------------------------------- cash flow

  _flowMonths(data, period) {
    const [year, month] = data.current_month.split("-").map(Number);
    const key = (back) => {
      const d = new Date(year, month - 1 - back, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    };
    if (period === "last") return [key(1)];
    const count = period === "ytd" ? month : period === "month" ? 1 : Number(period);
    return Array.from({ length: count }, (_, i) => key(i));
  }

  // Sources, the income pool, category groups and categories, with their totals
  _flowGraph(data, months) {
    const byId = new Map(data.categories.map((c) => [c.id, c]));
    const add = (map, key, value) => map.set(key, (map.get(key) || 0) + value);
    const sources = new Map();
    const spent = new Map();
    for (const key of months) {
      const flow = data.cash_flow[key];
      if (!flow) continue;
      for (const [category, payee, amount] of flow.income) {
        const name =
          this._prefs.flowIncome === "payee"
            ? payee || "No payee"
            : byId.get(category)?.name || "Uncategorized";
        add(sources, name, amount);
      }
      for (const [category, amount] of flow.expense) add(spent, category || "", -amount);
    }
    for (const [name, value] of sources) if (value <= 0) sources.delete(name);
    const groups = new Map();
    for (const [id, value] of spent) {
      if (value < 0) add(sources, "Refunds", -value);
      if (value <= 0) continue;
      const category = byId.get(id);
      const name = category?.group || "Uncategorized";
      if (!groups.has(name)) groups.set(name, { name, value: 0, children: [] });
      const group = groups.get(name);
      group.value += value;
      group.children.push({ id, name: category?.name || "Uncategorized", value });
    }
    let income = [...sources].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
    if (income.length > 8) {
      const rest = income.slice(7).reduce((sum, n) => sum + n.value, 0);
      income = [...income.slice(0, 7), { name: "Other income", value: rest }];
    }
    const out = [...groups.values()].sort((a, b) => b.value - a.value);
    for (const g of out) g.children.sort((a, b) => b.value - a.value);
    const totalIn = income.reduce((sum, n) => sum + n.value, 0);
    const totalOut = out.reduce((sum, n) => sum + n.value, 0);
    if (totalIn - totalOut > 0.005) out.push({ name: "Left over", value: totalIn - totalOut, children: [], rest: true });
    if (totalOut - totalIn > 0.005) income.push({ name: "From savings", value: totalOut - totalIn, rest: true });
    return { income, out, total: Math.max(totalIn, totalOut), totalIn, totalOut };
  }

  _cashFlow(data) {
    const period = this._flowPeriod || this._prefs.flowPeriod;
    const months = this._flowMonths(data, period);
    const graph = this._flowGraph(data, months);
    const picker = `<select id="period" aria-label="Cash flow period">${PERIODS.map(
      ([id, label]) => `<option value="${id}" ${id === period ? "selected" : ""}>${label}</option>`
    ).join("")}</select>`;
    const head = `<h2><span>Cash flow</span>${picker}</h2>`;
    if (!graph.total) return `${head}<div class="card empty">No money moved in this period.</div>`;
    return `${head}<div class="card">
      <div class="label">In ${this._money(graph.totalIn)} · Out ${this._money(graph.totalOut)}</div>
      <div class="flow">${this._sankey(graph, months.length === 1 ? months[0] : null)}</div></div>`;
  }

  _sankey(graph, month) {
    const room = Math.min(this.clientWidth || 800, 1100) - 52;
    // A phone has no room for a column per category
    const detail = this._prefs.flowDetail === "categories" && room >= 600;
    const width = Math.max(room, 300);
    const NODE = 10;
    const SLOT = 32; // room for a name and an amount
    const scale = 300 / graph.total;
    const x = detail ? [0, 0.27, 0.52, 0.77] : [0, 0.34, 0.66];
    const color = (i) => (this._prefs.flowColors === "multi" ? HUES[i % HUES.length] : "var(--primary-color)");

    // Stack one column; a node's slot is never shorter than its label
    const stack = (nodes, column) => {
      let y = 0;
      for (const node of nodes) {
        node.h = Math.max(node.value * scale, 2);
        const slot = Math.max(node.h, SLOT);
        node.x = x[column] * width;
        node.y = y + (slot - node.h) / 2;
        y += slot + 6;
      }
      return y;
    };
    const children = [];
    graph.out.forEach((group, i) => {
      group.color = group.rest ? "var(--success-color, #2e7d32)" : color(i);
      for (const child of group.children) children.push(Object.assign(child, { parent: group, color: group.color }));
    });
    for (const node of graph.income) node.color = node.rest ? "var(--warning-color, #b26a00)" : "var(--success-color, #2e7d32)";
    const height = Math.max(stack(graph.income, 0), stack(graph.out, 2), detail ? stack(children, 3) : 0, 60);
    const hub = { name: "Income", value: graph.total, x: x[1] * width, h: graph.total * scale, color: "var(--primary-color)" };
    hub.y = Math.max(0, (Math.min(height, 360) - hub.h) / 2);

    const band = (from, fromY, to, toY, h, fill) => {
      const a = from + NODE;
      const mid = (a + to) / 2;
      return `<path fill="${fill}" fill-opacity=".3" d="M${a},${fromY}C${mid},${fromY} ${mid},${toY} ${to},${toY}v${h}C${mid},${toY + h} ${mid},${fromY + h} ${a},${fromY + h}Z"/>`;
    };
    let links = "";
    let at = hub.y;
    for (const node of graph.income) {
      const h = node.value * scale;
      links += band(node.x, node.y, hub.x, at, h, node.color);
      at += h;
    }
    at = hub.y;
    for (const group of graph.out) {
      const h = group.value * scale;
      links += band(hub.x, at, group.x, group.y, h, group.color);
      at += h;
      if (!detail) continue;
      let inside = group.y;
      for (const child of group.children) {
        const share = child.value * scale;
        links += band(group.x, inside, child.x, child.y, share, child.color);
        inside += share;
      }
    }

    const span = (x[1] - x[0]) * width - NODE - 8;
    const clip = (text) => {
      const most = Math.max(8, Math.floor(span / 7));
      return text.length > most ? `${text.slice(0, most - 1)}…` : text;
    };
    const draw = (node) => {
      const middle = node.y + node.h / 2;
      const link = node.id
        ? `data-action="flow" data-id="${esc(node.id)}" ${month ? `data-month="${month}"` : ""}`
        : "";
      return `<g class="node" ${link}><title>${esc(node.name)}${this._prefs.privacy ? "" : `: ${esc(this._amount(node.value))}`}</title>
        <rect x="${node.x}" y="${node.y}" width="${NODE}" height="${node.h}" rx="2" fill="${node.color}"/>
        <text x="${node.x + NODE + 6}" y="${middle - 2}">${esc(clip(node.name))}</text>
        <text class="money" x="${node.x + NODE + 6}" y="${middle + 12}">${esc(this._amount(node.value))}</text></g>`;
    };
    const nodes = [...graph.income, hub, ...graph.out, ...(detail ? children : [])].map(draw).join("");
    return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Cash flow from income to spending">${links}${nodes}</svg>`;
  }

  // -------------------------------------------------------------- settings

  _notificationSettings() {
    const mine = this._notifications();
    const targets = [["persistent_notification", "Home Assistant's notification panel"]].concat(
      [...new Set([...this._targets, ...mine.targets.filter((t) => t !== "persistent_notification")])].map((t) => [t, `notify.${t}`])
    );
    const row = (id, name) => `<tr><td>${esc(name)}</td>${REASONS.map(
      ([reason, label]) =>
        `<td><input type="checkbox" data-category="${esc(id)}" data-reason="${reason}" aria-label="${esc(name)}: ${label}" ${
          (mine.categories[id] || []).includes(reason) ? "checked" : ""
        }></td>`
    ).join("")}</tr>`;
    const categories = this._inst.data.categories.filter(
      (c) => !c.is_income && (!c.hidden || mine.categories[c.id])
    );
    const groups = [...new Set(categories.map((c) => c.group))];
    const chosen = Object.keys(mine.categories).length;

    return `<h2>Notifications</h2><div class="card">
        <div class="label">Send to</div>
        ${targets
          .map(
            ([id, label]) =>
              `<label class="setting"><span>${esc(label)}</span><input type="checkbox" data-target="${esc(id)}" ${mine.targets.includes(id) ? "checked" : ""}></label>`
          )
          .join("")}
        <label class="setting"><span>"Running low" at this % left</span><input type="number" id="low" min="1" max="90" value="${mine.low_percent}"></label>
        <div class="buttons"><button class="act" data-action="test">Send a test</button></div>
      </div>
      <details ${this._notifyOpen ? "open" : ""}><summary data-action="notify_open">Categories to watch${chosen ? ` (${chosen} set)` : ""}</summary>
        <div class="card list"><table class="table">
          <thead><tr><th>Category</th>${REASONS.map(([, label]) => `<th>${label}</th>`).join("")}</tr></thead>
          <tbody>${row("*", "All categories")}${groups
            .map(
              (group) =>
                `<tr><th colspan="4">${esc(group)}</th></tr>${categories
                  .filter((c) => c.group === group)
                  .map((c) => row(c.id, c.name))
                  .join("")}`
            )
            .join("")}</tbody></table></div>
        <div class="label">Each message says why it was sent. Turning one on starts from how things are now. Checked after every sync.</div>
      </details>`;
  }

  _settings() {
    const prefs = this._prefs;
    const select = (name, label) => `<label class="setting"><span>${label}</span><select data-pref="${name}">${CHOICES[name]
      .map(([value, text]) => `<option value="${value}" ${String(value) === String(prefs[name]) ? "selected" : ""}>${text}</option>`)
      .join("")}</select></label>`;
    const toggle = (name, label) =>
      `<label class="setting"><span>${label}</span><input type="checkbox" data-pref="${name}" ${prefs[name] ? "checked" : ""}></label>`;
    const hidden = new Set(prefs.hiddenSections);
    const order = this._sectionOrder();
    const sections = order
      .map(
        (id, i) => `<div class="setting"><label class="grow"><input type="checkbox" data-section="${id}" ${hidden.has(id) ? "" : "checked"}> ${SECTIONS[id]}</label>
          <span><button class="act" data-action="up" data-id="${id}" aria-label="Move ${SECTIONS[id]} up" ${i ? "" : "disabled"}>↑</button>
          <button class="act" data-action="down" data-id="${id}" aria-label="Move ${SECTIONS[id]} down" ${i < order.length - 1 ? "" : "disabled"}>↓</button></span></div>`
      )
      .join("");

    let integration = "";
    if (this._hass.user?.is_admin) {
      const options = this._inst.options;
      const option = (name, label) =>
        `<label class="setting"><span>${label}</span><input type="checkbox" data-option="${name}" ${options[name] ? "checked" : ""}></label>`;
      integration = `<h2>${esc(this._inst.title)} · for everyone</h2><div class="card">
        ${option("uncategorized_repairs", "Show uncategorized transactions in Repairs")}
        ${option("allow_edits", "Allow changes from this panel and Repairs")}
        ${option("admin_only", "Show the panel to administrators only")}
        <label class="setting"><span>Sync every (minutes)</span><input type="number" min="1" max="1440" data-option="scan_interval" value="${options.scan_interval}"></label>
      </div>${this._notificationSettings()}`;
    }
    return `
      <h2>Appearance</h2><div class="card">
        ${select("theme", "Theme")}
        ${select("density", "Spacing")}
        ${select("text", "Text size")}
        ${select("corners", "Card corners")}
        ${toggle("labels", "Label the header buttons")}
        ${toggle("cents", "Show cents")}
        ${toggle("privacy", "Blur amounts")}
        ${select("startTab", "Open on")}
      </div>
      <h2>Overview sections</h2><div class="card">${sections}
        ${select("recent", "Recent transactions shown")}</div>
      <h2>Cash flow</h2><div class="card">
        ${select("flowPeriod", "Default period")}
        ${select("flowDetail", "Detail")}
        ${select("flowIncome", "Group income by")}
        ${select("flowColors", "Colours")}
      </div>
      <h2>Budget</h2><div class="card">${toggle("showHidden", "Show hidden categories")}</div>
      ${integration}
      <div class="buttons"><button class="act" data-action="reset">Reset appearance and layout</button></div>`;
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
    const mine = new Set(this._favorites());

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
        .filter((g) => this._prefs.showHidden || !g.hidden)
        .map((group) => {
          const rows = group.categories.filter((c) => this._prefs.showHidden || !c.hidden);
          return `<h2>${esc(group.name)}</h2><div class="card list"><table class="table">
            <thead><tr><th>Category</th><th>Budgeted</th><th>Spent</th><th>Left</th></tr></thead>
            <tbody>${rows
              .map((c) => {
                const spent = Math.max(0, -c.spent);
                const funds = spent + Math.max(0, c.balance);
                const width = funds ? Math.min(100, (spent / funds) * 100) : 0;
                return `<tr>
                  <td><button class="star" data-action="favorite" data-id="${esc(c.id)}" aria-pressed="${mine.has(c.id)}" aria-label="Favorite ${esc(c.name)}" title="Show on Overview">${mine.has(c.id) ? "★" : "☆"}</button><button class="link" data-action="category" data-id="${esc(c.id)}" data-month="${esc(this._month)}">${esc(c.name)}</button>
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
        <div id="suggestions"></div>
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
    const side = (t) => `<div class="item"><div class="grow">${esc(t.account)} · ${esc(t.payee || "No payee")}
      <div class="label">${esc(dayName(t.date))}</div></div><span class="amount">${this._money(t.amount)}</span></div>`;
    this._main.querySelector("#suggestions").innerHTML =
      this._inst.allow_edits && data.transfer_suggestions.length
        ? `<h2>Possible transfers</h2>${data.transfer_suggestions
            .slice(0, 5)
            .map(
              ([out, back]) => `<div class="card list pair">${side(out)}${side(back)}
                <div class="item"><div class="grow"></div><button class="act" data-action="suggest" data-id="${esc(out.id)}">Make transfer</button></div></div>`
            )
            .join("")}<h2>Transactions</h2>`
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
    if (!this._ready) return;
    const tab = ev.target.closest("[data-tab]");
    if (tab) {
      return this._go(tab.dataset.tab);
    }
    const target = ev.target.closest("[data-action]");
    if (!target || target.disabled) return;
    const { action, id, month } = target.dataset;
    const show = (filter) => this._go("transactions", filter);
    if (action === "back") this._back();
    else if (action === "sync") this._call("sync", {}, "Up to date");
    else if (action === "bank_sync") {
      this._notify("Asking your bank for new transactions…");
      this._call("bank_sync", {}, (r) => {
        const got = r.new ? `${r.new} new transaction${r.new === 1 ? "" : "s"}` : "No new transactions";
        const skipped = r.skipped.length ? ` Skipped ${r.skipped.join("; ")}` : "";
        return `${got} from ${r.accounts} bank account${r.accounts === 1 ? "" : "s"}.${skipped}`;
      });
    } else if (action === "settings") this._go("settings");
    else if (action === "reset") this._savePrefs({ ...DEFAULT_PREFS, favorites: this._prefs.favorites });
    else if (action === "favorite") this._toggleFavorite(id);
    else if (action === "up" || action === "down") {
      const order = this._sectionOrder();
      const from = order.indexOf(id);
      const to = from + (action === "up" ? -1 : 1);
      [order[from], order[to]] = [order[to], order[from]];
      this._savePrefs({ sections: order });
    } else if (action === "flow") show({ category_id: id, month });
    else if (action === "suggest") this._suggestDialog(id);
    else if (action === "test") this._call("test_notification", {}, "Test sent");
    else if (action === "notify_open") this._notifyOpen = !target.parentElement.open;
    else if (action === "add") this._addDialog();
    else if (action === "uncategorized") show({ uncategorized: true });
    else if (action === "category") show({ category_id: id, month: month || this._inst.data.current_month });
    else if (action === "account") show({ account_id: id });
    else if (action === "clear") {
      this._filter = { search: "" };
      this._limit = PAGE;
      this._main.innerHTML = "";
      this._listKey = "";
      this._list = null;
      this._render();
      this._remember();
    } else if (action === "toggle_uncategorized") {
      this._filter.uncategorized = !this._filter.uncategorized;
      this._limit = PAGE;
      this._render();
      this._remember();
    } else if (action === "more") {
      this._limit += PAGE;
      this._loadList(this._query());
    } else if (action === "month") {
      this._month = id;
      this._render();
      this._remember();
    } else if (action === "budget") this._budgetDialog(id);
    else if (action === "transaction" && this._inst.allow_edits) this._transactionDialog(id);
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
    this._dirty = false;
    if (!this._dialog.open) {
      this._dialog.showModal();
      this._write("pushState", this._depth + 1, true);
    }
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

  async _transactionDialog(transactionId) {
    const t = this._list?.transactions.find((row) => row.id === transactionId);
    if (!t) return;
    const entry = this._inst.entry_id;
    const view = this._view();
    let candidates = [];
    if (!t.transfer && !t.split) {
      try {
        candidates = await this._hass.callWS({
          type: "actualbudget_ha/transfer_candidates",
          entry_id: entry,
          transaction_id: transactionId,
        });
      } catch (err) {
        this._notify(err?.message || String(err));
      }
    }
    // The user may have moved on while the list was loading
    if (this._inst.entry_id !== entry || !this.isConnected || this._popping || !this._sameView(view, this._view())) return;
    const takesCategory = !t.transfer || t.needs_category || t.category_id;
    const category = takesCategory
      ? `<label>Category<select name="category">${this._categoryOptions(t.category_id)}</select></label>`
      : `<p class="label">A transfer between budget accounts takes no category.</p>`;
    const transfer = candidates.length
      ? `<label>Or make it a transfer with<select name="transfer"><option value="">—</option>${candidates
          .map(
            (c) =>
              `<option value="${esc(c.id)}">${esc(c.account)} · ${esc(dayName(c.date))} · ${esc(c.payee || "No payee")}${c.category ? ` (${esc(c.category)})` : ""}</option>`
          )
          .join("")}</select></label>`
      : t.transfer || t.split
        ? ""
        : `<p class="label">No matching transaction in another account to make a transfer with.</p>`;
    this._open(
      "transaction",
      transactionId,
      `${t.payee || "No payee"} · ${this._privateAmount(t.amount)}`,
      `<div class="label">${esc(dayName(t.date))} · ${esc(t.account)}</div>${category}${transfer}`
    );
  }

  _privateAmount(value) {
    return this._prefs.privacy ? "•••" : this._amount(value);
  }

  _suggestDialog(outId) {
    const pair = this._inst.data.transfer_suggestions.find(([out]) => out.id === outId);
    if (!pair) return;
    const [out, back] = pair;
    this._open(
      "link",
      out.id,
      `Transfer ${this._privateAmount(back.amount)}`,
      `<p>From ${esc(out.account)} (${esc(dayName(out.date))}) to ${esc(back.account)} (${esc(dayName(back.date))}).</p>
       <p class="label">Both payees are replaced by the transfer. To undo it, edit the transactions in Actual.</p>
       <input type="hidden" name="second" value="${esc(back.id)}">`,
      "Make transfer"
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
    } else if (kind === "link") {
      ok = await this._call("link_transfer", { first_id: id, second_id: v.second }, "Transfer made");
    } else if (kind === "transaction") {
      if (v.transfer) ok = await this._call("link_transfer", { first_id: id, second_id: v.transfer }, "Transfer made");
      else if (v.category !== undefined)
        ok = await this._call("set_category", { transaction_id: id, category_id: v.category || null }, "Category saved");
      else ok = true;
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
