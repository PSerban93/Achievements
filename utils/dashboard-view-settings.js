"use strict";
(function expose(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DashboardViewSettings = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const keys = Object.freeze(["configs", "collections", "lastPlayed", "almostComplete", "recentUnlocks"]);
  const valid = value => typeof value === "string" && keys.includes(value);
  const normalize = value => {
    const selected = keys.filter(key => (Array.isArray(value) ? value : String(value || "").split(",")).includes(key));
    return selected.length === 1 ? selected : ["configs"];
  };
  function migrateSelection(value) {
    const parts = String(value || "").split(",");
    return parts.every(key => keys.includes(key)) ? normalize(parts) : null;
  }
  function migrate(mode) {
    return mode === "collections" ? ["collections"] : ["configs"];
  }
  function toggle(value, key) {
    const current = normalize(value);
    if (key === "all" || key === "configs") return ["configs"];
    if (!keys.includes(key)) return current;
    return [key];
  }
  function selectGames(rows, selected, limits = {}) {
    const key = normalize(selected)[0];
    if (key === "configs" || key === "collections") return new Set(rows.map(row => row.name));
    const [metric, limitKey] = {
      lastPlayed: ["lastPlayed", "dashboardRecentPlayedLimit"],
      almostComplete: ["pct", "dashboardAlmostCompletedLimit"],
      recentUnlocks: ["updated", "dashboardRecentUnlocksLimit"],
    }[key];
    const count = Number.isFinite(limits[limitKey]) ? Math.max(1, Math.floor(limits[limitKey])) : 5;
    return new Set(rows.filter(row => key === "almostComplete" ? row.pct >= 70 && row.pct < 100 : key === "recentUnlocks" ? row.unlocked > 0 && row.updated > 0 : row.lastPlayed > 0)
      .sort((a, b) => b[metric] - a[metric] || a.name.localeCompare(b.name)).slice(0, count).map(row => row.name));
  }
  return { keys, valid, normalize, migrate, migrateSelection, toggle, selectGames };
});
