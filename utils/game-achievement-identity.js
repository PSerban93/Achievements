"use strict";
const crypto = require("crypto");
const axios = require("axios");
const { gamesDbSources, steamId } = require("./game-presentation-sources");
const { searchTitle } = require("./game-presentation-search");
const { integrationPlatform } = require("./config-platform-groups");
const { cleanExophaseTitle, normalizeTitle } = require("./exophase-catalog");
const cache = new Map(), blocked = new Map();
const english = value => typeof value === "string" ? value : [value?.["en-US"], value?.["*"], value?.en].find(v => typeof v === "string") || "";
const baseTitle = title => title.replace(/\s*[:\-–]?\s*(?:(?:complete|enhanced|definitive|deluxe|ultimate|gold|game of the year) edition|goty)\s*$/i, "").trim();
function binding(config) {
  return crypto.createHash("sha256").update(JSON.stringify([integrationPlatform(config), String(config.appid || ""),
    searchTitle(config), config.x360_recomp_catalog_title || "", gamesDbSources(config), steamId(config)])).digest("hex");
}
function requestJson(url, signal, force = false, requestScope) {
  if (requestScope?.has(url)) return requestScope.get(url);
  const host = new URL(url).hostname;
  if (!new Set(["gamesdb.gog.com", "store.steampowered.com", "steamhunters.com"]).has(host)) return Promise.reject(new Error("identity-host-invalid"));
  if (blocked.get(host) > Date.now()) return Promise.reject(new Error("identity-source-cooldown"));
  const old = cache.get(url);
  if (old && (old.pending || !force && old.until > Date.now())) {
    requestScope?.set(url, old.promise); return old.promise;
  }
  const entry = { pending: true, until: 0 };
  entry.promise = axios.get(url, { timeout: 8000, maxContentLength: 12 * 1024 * 1024,
    signal, headers: { Accept: "application/json" } }).then(response => {
    entry.until = Date.now() + 600000; return response.data;
  }, error => {
    entry.until = Date.now() + 120000;
    if ([403, 429].includes(error.response?.status)) {
      const header = error.response.headers?.["retry-after"];
      const until = /^\d+$/.test(String(header)) ? Date.now() + Number(header) * 1000 : Date.parse(header);
      blocked.set(host, Math.max(Date.now() + 300000, Number.isFinite(until) ? until : 0));
    }
    throw error;
  }).finally(() => { entry.pending = false; });
  if (cache.size >= 256) {
    const idle = [...cache].find(([, value]) => !value.pending);
    if (idle) cache.delete(idle[0]);
  }
  cache.set(url, entry);
  requestScope?.set(url, entry.promise);
  return entry.promise;
}
async function load(config, { force = false, signal, logger, getJson = requestJson, requestScope } = {}) {
  const title = cleanExophaseTitle(config.x360_recomp_catalog_title || searchTitle(config));
  const queries = [], platforms = new Set(), games = new Set();
  const addTitle = value => {
    value = cleanExophaseTitle(english(value));
    if (value && value.length <= 240 && !queries.some(q => normalizeTitle(q) === normalizeTitle(value)) && queries.length < 4) queries.push(value);
  };
  const addGame = game => {
    if (!/^\d{1,24}$/.test(String(game?.id)) || game.type !== "game" || !Array.isArray(game.releases)) return;
    games.add(String(game.id)); addTitle(game.title);
    for (const release of game.releases) {
      if (release.platform_id === "psn" && /^PPSA\d{5}(?:_\d{2})?$/.test(String(release.external_id))) platforms.add("ps5");
      if (release.platform_id === "psn" && /^CUSA\d{5}(?:_\d{2})?$/.test(String(release.external_id))) platforms.add("ps4");
    }
  };
  addTitle(title);
  if (!title) return { binding: binding(config), queries, platforms: [], gamesDbGameIds: [] };
  const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000);
  try {
    for (const source of gamesDbSources(config)) {
      let payload;
      try { payload = await getJson(`https://gamesdb.gog.com/platforms/${source.platform}/external_releases/${encodeURIComponent(source.id)}`, combined, force, requestScope); }
      catch (error) { if (error.response?.status === 404 || error.statusCode === 404) continue; throw error; }
      if (payload?.platform_id !== source.platform || String(payload.external_id) !== source.id || payload.type !== "game" ||
          String(payload.game?.id) !== String(payload.game_id)) continue;
      addGame(payload.game); addTitle(payload.title);
    }
    const base = baseTitle(title);
    addTitle(base);
    if (!platforms.size) {
      const payload = await getJson(`https://gamesdb.gog.com/games?title=${encodeURIComponent(base || title)}`, combined, force, requestScope);
      if (Array.isArray(payload?.items) && payload.items.length <= 500) {
        for (const game of payload.items) if (normalizeTitle(english(game?.title)) === normalizeTitle(base || title)) addGame(game);
      }
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    logger?.info?.("achievement-identity:fallback", { title, error: error.message });
    addTitle(baseTitle(title));
  }
  logger?.info?.("achievement-identity:resolved", { title, queries, platforms: [...platforms], gamesDbGameIds: [...games] });
  return { binding: binding(config), queries, platforms: [...platforms], gamesDbGameIds: [...games] };
}
module.exports = { binding, load, requestJson, baseTitle };
