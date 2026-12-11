"use strict";
// Small view records bridge existing selectors while DOM ownership is virtualized.
window.DashboardGameRecords = {
  createRegistry(context) {
    let records = new Map();
    class Record {
      constructor(data, previous) {
        this.data = data; this.style = { display: previous?.style.display || "" };
        this.dataset = {};
        this.playable = !data.blacklisted && !!data.executable && previous?.playable === true;
        this.availabilityPending = !!data.executable && (previous?.availabilityPending || data.executable !== previous?.data.executable);
        this.sync();
      }
      sync() {
        const d = this.data, p = d.progress || {};
        Object.assign(this.dataset, { name: d.name, display: d.displayName || d.name, appid: String(d.appid || ""),
          platform: d.platform || "", pct: String(p.pct || 0), unlocked: String(p.unlocked || 0), total: String(p.total || 0),
          updated: String(p.updated || 0), added: String(d.addedAt || 0), blacklisted: d.blacklisted ? "1" : "0",
          playable: this.playable ? "1" : "0", _search: `${d.displayName || d.name} ${d.name} ${d.appid || ""}`.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "") });
      }
      get node() { return context.node(this.data.name); }
      get isConnected() { return records.get(this.data.name) === this; }
      get nodeType() { return 0; }
      get offsetParent() { return this.node?.offsetParent || null; }
      get classList() { return this.node?.classList || { contains: value => value === "selected" && context.selected(this.data.name), toggle() {}, add() {}, remove() {} }; }
      getAttribute(key) { return key.startsWith("data-") ? this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] || null : this.node?.getAttribute(key); }
      setAttribute(key, value) { this.node?.setAttribute(key, value); }
      querySelector(selector) { return this.node?.querySelector(selector) || null; }
      querySelectorAll(selector) { return this.node?.querySelectorAll(selector) || []; }
      getClientRects() { return this.node?.getClientRects() || []; }
      getBoundingClientRect() { return this.node?.getBoundingClientRect() || { x: 0, y: 0, top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; }
      contains(element) { return this.node?.contains(element) || false; }
      focus(options) { context.ensure(this.data.name)?.focus(options); }
      scrollIntoView(options) { context.ensure(this.data.name)?.scrollIntoView(options); }
    }
    return {
      set(items) { records = new Map(items.map(data => [data.name, new Record(data, records.get(data.name))])); },
      get: name => records.get(name), all: () => [...records.values()],
      update(name, patch) { const row = records.get(name); if (!row) return null; Object.assign(row.data, patch); row.sync(); return row; },
      playable(name, value) { const row = records.get(name); if (row) { row.playable = value === true; row.availabilityPending = false; row.sync(); } },
    };
  },
};
