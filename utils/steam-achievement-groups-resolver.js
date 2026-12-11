"use strict";

const crypto = require("crypto");
const { gamesDbSources, steamId } = require("./game-presentation-sources");
const { searchTitle } = require("./game-presentation-search");
const { descriptor } = require("./steam-achievement-groups-format");

const appId = value => /^[1-9]\d{0,9}$/.test(String(value || "")) ? String(value) : "";
const gameId = value => /^\d{1,24}$/.test(String(value || "")) ? String(value) : "";
const english = value => typeof value === "string" ? value : typeof value?.english === "string" ? value.english : "";
const localized = value => typeof value === "string" ? value : [value?.["en-US"], value?.["*"], value?.en].find(item => typeof item === "string") || "";
const text = value => String(value || "").normalize("NFKD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function binding(config) {
  return digest([searchTitle(config), gamesDbSources(config), appId(steamId(config))]);
}
function unique(rows, key) {
  const index = new Map();
  for (const row of rows) {
    const value = key(row);
    if (value) index.set(value, index.has(value) ? null : row);
  }
  return index;
}

// Store identifiers establish candidates, not achievement equivalence. Mapping
// must cover every local non-Platinum entry, with independent English evidence.
function mapGroups(schema, achievements, groups) {
  if (!Array.isArray(achievements) || !achievements.length || achievements.length > 50000 ||
      achievements.some(row => typeof row?.apiName !== "string" || !row.apiName || row.apiName.length > 512 ||
        typeof row.name !== "string" || typeof row.description !== "string")) return null;
  const local = schema.filter(row => !row.synthetic_platinum && !/^(?:p|platinum)$/i.test(String(row.trophyType || row.trophy_type || "")));
  const remote = achievements.map(row => ({ id: row.apiName, title: row.name, description: row.description }));
  const refs = local.map(row => ({ id: row.name, title: english(row.displayName), description: english(row.description) }));
  if (!refs.length || unique(refs, row => row.id.toLowerCase()).size !== refs.length ||
      [...unique(refs, row => row.id.toLowerCase()).values()].some(row => !row) ||
      [...unique(remote, row => row.id.toLowerCase()).values()].some(row => !row)) return null;
  const matched = new Map(), used = new Set();
  for (const key of [row => row.id.toLowerCase(), row => text(row.title) && `${text(row.title)}|${text(row.description)}`, row => text(row.title)]) {
    const a = unique(refs, key), b = unique(remote, key);
    for (const [value, row] of a) {
      const other = b.get(value);
      if (!row || !other || matched.has(row.id) || used.has(other.id)) continue;
      matched.set(row.id, other); used.add(other.id);
    }
  }
  if (matched.size !== refs.length) return null;
  const named = refs.filter(row => text(row.title) && !/^(?:(?:hidden|secret|unknown|locked)(?: achievement| trophy)?|achievement|trophy|ach)(?:\s*\d+)?$/i.test(row.title.trim()));
  if (named.length < Math.min(3, refs.length) || named.filter(row => text(row.title) === text(matched.get(row.id)?.title)).length / named.length < 0.9) return null;
  const inverse = new Map([...matched].map(([id, row]) => [row.id.toLowerCase(), id]));
  const byId = new Map(refs.map(row => [row.id, row]));
  const remoteIds = new Set(remote.map(row => row.id.toLowerCase())), assigned = new Map(), result = new Map();
  for (const group of groups) {
    const section = descriptor(group);
    if (!section) continue;
    const { key } = section;
    if (!result.has(key)) result.set(key, { ...section, achievementIds: [] });
    for (const raw of group.apiNames) {
      if (!remoteIds.has(raw.toLowerCase())) return null;
      const id = inverse.get(raw.toLowerCase());
      // A DLC achievement missing locally can mean a different edition/list.
      if (!id || text(byId.get(id).title) !== text(matched.get(id).title) ||
          assigned.has(id) && assigned.get(id) !== key) return null;
      if (!assigned.has(id)) result.get(key).achievementIds.push(id);
      assigned.set(id, key);
    }
  }
  const mappedGroups = [...result.values()].filter(group => group.achievementIds.length);
  return mappedGroups.length ? { groups: mappedGroups, unmatched: 0, conflicts: 0,
    ungrouped: schema.filter(row => !assigned.has(row.name)).map(row => row.name), matched: matched.size } : null;
}
const partition = data => JSON.stringify(data.groups.map(group => [group.key, [...group.achievementIds].sort()]).sort((a, b) => a[0].localeCompare(b[0])));

function createLookup({ source, getJson = require("./game-achievement-identity").requestJson, now = Date.now } = {}) {
  const cache = new Map(), blocked = new Map();
  function pause(host, error) {
    if (![403, 429].includes(error.response?.status || error.statusCode || error.status)) return;
    const header = error.response?.headers?.["retry-after"];
    const until = header != null && /^\d+(?:\.\d+)?$/.test(String(header)) ? now() + Number(header) * 1000 : Date.parse(header);
    blocked.set(host, Math.max(now() + 300000, Number.isFinite(until) ? until : 0));
  }
  async function json(url, { force, signal, requestScope }) {
    const host = new URL(url).hostname;
    if (blocked.get(host) > now()) throw new Error("source-cooldown");
    const old = cache.get(url);
    if (old && (old.pending || !force && old.until > now())) return old.promise;
    const entry = { pending: true, until: 0 };
    entry.promise = Promise.resolve().then(() => getJson(url, signal, force, requestScope)).then(data => {
      entry.until = now() + 600000; return data;
    }, error => {
      entry.until = now() + 120000;
      pause(host, error);
      throw error;
    }).finally(() => { entry.pending = false; });
    if (cache.size >= 256) {
      const idle = [...cache].find(([, value]) => !value.pending);
      if (idle) cache.delete(idle[0]);
    }
    cache.set(url, entry);
    return entry.promise;
  }
  return async (config, schema, { force = false, signal, logger, requestScope } = {}) => {
    const query = searchTitle(config);
    if (!query) return null;
    const timeout = AbortSignal.timeout(30000), combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const options = { force, signal: combined, requestScope }, candidates = new Map(), selected = [];
    const check = () => { combined.throwIfAborted(); };
    const add = (id, evidence) => {
      id = appId(id);
      if (id && !candidates.has(id)) candidates.set(id, evidence);
    };
    const addGame = (game, evidence) => {
      if (!gameId(game?.id) || game.type !== "game" || !Array.isArray(game.releases)) return;
      for (const release of game.releases) if (release?.platform_id === "steam") add(release.external_id,
        { ...evidence, gamesDbGameId: String(game.id), sourceTitle: localized(game.title) });
    };
    const evaluate = async () => {
      if (candidates.size > 12) throw new Error("too-many-steam-candidates");
      let verified = 0;
      for (const [id, evidence] of candidates) {
        check();
        const response = await json(`https://store.steampowered.com/api/appdetails?appids=${id}&l=english`, options);
        const store = response?.[id]?.success === true && response[id].data;
        if (!store || store.type !== "game" || String(store.steam_appid) !== id ||
            ![query, evidence.sourceTitle].some(title => text(title) && text(store.name) === text(title))) continue;
        verified++;
        check();
        if (blocked.get("steamhunters.com") > now()) throw new Error("source-cooldown");
        let remote;
        try { remote = await source(id, force); }
        catch (error) {
          pause("steamhunters.com", error);
          throw error;
        }
        check();
        if (!remote.groups.length) continue;
        const achievements = await json(`https://steamhunters.com/api/apps/${id}/achievements`, options);
        const mapped = mapGroups(schema, achievements, remote.groups);
        if (!mapped) continue;
        selected.push({ ...mapped, steamAppId: id, steamMapping: { version: 1, binding: binding(config),
          ...evidence, steamTitle: store.name }, fetchedAt: remote.fetchedAt });
      }
      return verified;
    };
    try {
      add(steamId(config), { method: "config", sourceTitle: query });
      for (const release of gamesDbSources(config)) {
        check();
        let payload;
        try { payload = await json(`https://gamesdb.gog.com/platforms/${release.platform}/external_releases/${encodeURIComponent(release.id)}`, options); }
        catch (error) { if ((error.response?.status || error.statusCode || error.status) === 404) continue; throw error; }
        if (payload?.platform_id !== release.platform || String(payload.external_id) !== release.id || payload.type !== "game" ||
            !gameId(payload.game_id) || String(payload.game?.id) !== String(payload.game_id)) continue;
        addGame(payload.game, { method: "native-release", release });
      }
      const verified = await evaluate();
      if (!verified) {
        candidates.clear();
        check();
        const payload = await json(`https://gamesdb.gog.com/games?title=${encodeURIComponent(query)}`, options);
        if (!Array.isArray(payload?.items) || payload.items.length > 500) throw new Error("invalid-gamesdb-search");
        for (const game of payload.items) if (text(localized(game?.title)) === text(query)) addGame(game, { method: "title-search" });
        await evaluate();
      }
      check();
      if (!selected.length || selected.some(data => partition(data) !== partition(selected[0]))) {
        logger?.info?.("achievement-groups:steam-fallback", { title: query, reason: selected.length ? "ambiguous" : "no-compatible-groups" });
        return null;
      }
      const result = selected[0];
      logger?.info?.("achievement-groups:steam-selected", { title: query, steamAppId: result.steamAppId,
        method: result.steamMapping.method, groups: result.groups.length, matched: result.matched });
      return result;
    } catch (error) {
      if (signal?.aborted) throw error;
      logger?.info?.("achievement-groups:steam-fallback", { title: query, reason: error.message });
      return null;
    }
  };
}
module.exports = { binding, mapGroups, createLookup };
