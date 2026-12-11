"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const axios = require("axios");
const { integrationPlatform } = require("./config-platform-groups");
const { createUplayNameResolver } = require("./uplay-achievement-identity");
const mapping = require("./uplay-mapping-store");
const nativePsn = require("./psn-achievement-groups");
const external = require("./exophase-achievement-groups");
const steamResolver = require("./steam-achievement-groups-resolver");
const { normalizeResponse, descriptor } = require("./steam-achievement-groups-format");
const achievementIdentity = require("./game-achievement-identity");

const FILE = "achievement-groups.json";
const DAY = 86400000;
let generationHandler = null;
function configureGeneration(handler) { generationHandler = handler; }
function notifyGenerated(file, { created = false, regenerated = false, bootMode = false, generationId } = {}) {
  if (bootMode || (!created && !regenerated)) return;
  // A caller has already completed its own writes/cache initialization. This
  // callback never holds generation open and cannot turn success into failure.
  Promise.resolve().then(() => generationHandler?.(file, { created, regenerated, generationId })).catch(() => {});
}
const id = value => /^[1-9]\d{0,9}$/.test(String(value || "")) ? String(value) : "";
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function identity(config) {
  const platform = integrationPlatform(config);
  if (nativePsn.PLATFORMS.has(platform) && /^[A-Za-z0-9_.:-]{1,100}$/.test(String(config.appid || ""))) {
    return { platform, appid: String(config.appid) };
  }
  if (platform === "steam" || platform === "steam-official") {
    const steamAppId = id(config.appid);
    return steamAppId ? { platform, appid: String(config.appid), steamAppId } : null;
  }
  if (platform === "uplay" || platform === "ubisoft-official") {
    const steamAppId = id(config.steamAppId) || id(mapping.lookup(config.appid)?.steam_appid);
    return steamAppId ? { platform, appid: String(config.appid), steamAppId } : null;
  }
  if ((external.PLATFORMS.has(platform) || require("./larp-achievements").isConfig(config)) && /^[A-Za-z0-9_.:-]{1,100}$/.test(String(config.appid || ""))) {
    return { platform, appid: String(config.appid) };
  }
  return null;
}
function schemaPath(config) {
  if (typeof config?.config_path !== "string" || !config.config_path) return null;
  return [path.join(config.config_path, "steam_settings", "achievements.json"),
    path.join(config.config_path, "achievements.json"),
    path.join(config.config_path, String(config.appid || ""), "achievements.json")]
    .find(file => fs.existsSync(file)) || null;
}
// Translations, rarity and Platinum enrichment can run independently. Only a
// change to achievement identities/aliases invalidates this presentation data.
function fingerprint(schema) {
  if (!Array.isArray(schema) || !schema.length || schema.length > 50000 ||
      schema.some(entry => typeof entry?.name !== "string" || !entry.name)) throw new Error("invalid-schema");
  return hash(schema.map(entry => [entry.name,
    [...new Set((entry.uplayNameAliases || []).filter(value => typeof value === "string"))].sort()])
    .sort((a, b) => a[0].localeCompare(b[0])));
}
function metadataFingerprint(config, schema, source) {
  const base = fingerprint(schema);
  const platform = integrationPlatform(config);
  return nativePsn.PLATFORMS.has(platform) ? hash([base, nativePsn.fingerprintData(config, schema)])
    : external.PLATFORMS.has(platform) || require("./larp-achievements").isConfig(config) || ["exophase", "pocketpsn"].includes(source) ? hash([base, external.fingerprintData(config, schema)]) : base;
}
function localMetadata(config, schema, target) {
  return { version: 1, source: "psn-native", ...target, fetchedAt: 0,
    schemaHash: metadataFingerprint(config, schema), ...nativePsn.build(config, schema) };
}
function mapGroups(schema, sourceGroups, target) {
  const exact = new Map();
  for (const entry of schema) {
    const key = entry.name.toLowerCase();
    exact.set(key, exact.has(key) ? null : entry.name);
  }
  const uplay = target.platform === "uplay" || target.platform === "ubisoft-official";
  const resolve = uplay ? createUplayNameResolver(schema) : name => exact.get(name.toLowerCase()) || null;
  const membership = new Map(), groups = new Map();
  let unmatched = 0, conflicts = 0;
  for (const source of sourceGroups) {
    const section = descriptor(source);
    if (!section) continue;
    const { key } = section;
    if (!groups.has(key)) groups.set(key, { ...section, achievementIds: [] });
    for (const rawName of source.apiNames) {
      const name = resolve(rawName);
      if (!name || exact.get(name.toLowerCase()) !== name) { unmatched++; continue; }
      if (membership.has(name) && membership.get(name) !== key) {
        membership.set(name, null); conflicts++;
      } else if (!membership.has(name)) membership.set(name, key);
    }
  }
  for (const [name, key] of membership) if (key) groups.get(key).achievementIds.push(name);
  return { groups: [...groups.values()].filter(group => group.achievementIds.length), unmatched, conflicts,
    // Unlisted entries are deliberately not asserted to be base-game trophies.
    ungrouped: schema.filter(entry => !membership.get(entry.name)).map(entry => entry.name) };
}
function readMetadata(config, schema) {
  try {
    const target = identity(config), file = schemaPath(config);
    if (!target || !file) return null;
    schema ||= JSON.parse(fs.readFileSync(file, "utf8"));
    const native = nativePsn.PLATFORMS.has(target.platform);
    const exophase = external.isSupported(config);
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(path.dirname(file), FILE), "utf8")); } catch {}
    // Read older verified sidecars until the next explicit refresh/generation;
    // Steam Community is no longer a network grouping source.
    const steamSource = ["steamhunters", "steamcommunity"].includes(data?.source);
    const crossSteam = external.PLATFORMS.has(target.platform) && steamSource;
    const validSource = crossSteam ? id(data.steamAppId) && data.steamMapping?.version === 1 &&
      data.steamMapping.binding === steamResolver.binding(config)
      : (native ? data?.source === "psn-native" : steamSource && !external.PLATFORMS.has(target.platform) ||
        exophase && ["exophase", "pocketpsn"].includes(data?.source)) && data?.steamAppId === target.steamAppId;
    if (data?.version !== 1 || !validSource ||
        data.identityBinding && data.identityBinding !== achievementIdentity.binding(config) ||
        data.platform !== target.platform || data.appid !== target.appid || data.schemaHash !== metadataFingerprint(config, schema, data.source) ||
        !Array.isArray(data.groups) || !Number.isFinite(data.fetchedAt)) {
      return native && nativePsn.hasEmbedded(config, schema) ? localMetadata(config, schema, target) : null;
    }
    const known = new Set(schema.map(entry => entry.name)), used = new Set(), keys = new Set();
    if (data.groups.length > 500) return null;
    for (const group of data.groups) {
      if (!group || typeof group.key !== "string" || typeof group.title !== "string" ||
          !group.title || keys.has(group.key) || !(native || ["exophase", "pocketpsn"].includes(data.source) ? ["trophy-group"] : ["dlc", "game-group", "update"]).includes(group.type) || !Array.isArray(group.achievementIds) ||
          group.type === "game-group" && !/^game:[a-f0-9]{24}$/.test(group.key) ||
          crossSteam && group.type === "dlc" && (!id(group.dlcAppId) || group.key !== `dlc:${group.dlcAppId}`)) return null;
      keys.add(group.key);
      for (const name of group.achievementIds) {
        if (!known.has(name) || used.has(name)) return null;
        used.add(name);
      }
    }
    return { ...data, ungrouped: schema.filter(entry => !used.has(entry.name)).map(entry => entry.name) };
  } catch { return null; }
}
function createService({ request = async (steamAppId, signal) => (await axios.get(
  `https://steamhunters.com/api/GetAchievementGroups/v1?appId=${steamAppId}`,
  { timeout: 12000, maxContentLength: 2 * 1024 * 1024, signal, headers: { Accept: "application/json" } })).data,
  onUpdated = () => {}, logger = null, now = Date.now,
  steamLookup, steamGetJson,
  exophaseLookup = (config, schema, options) => require("./exophase-achievement-groups-client").load(config, schema, { ...options, preferPocket: true }) } = {}) {
  const pending = new Map(), queue = [], requests = new Map(), cache = new Map();
  const controller = new AbortController();
  let active = 0, stopped = false, steamHuntersBlockedUntil = 0;
  async function source(steamAppId, force, schemaFile, generated = false) {
    const previous = cache.get(steamAppId);
    let modified = 0;
    if (schemaFile) try { modified = fs.statSync(schemaFile).mtimeMs; } catch {}
    if (!force && !generated && previous?.until > now() && (!modified || previous.fetchedAt >= modified)) {
      if (previous.error) throw new Error(previous.error);
      return previous;
    }
    if (requests.has(steamAppId)) return requests.get(steamAppId);
    const promise = (async () => {
      try {
        if (steamHuntersBlockedUntil > now()) throw Error("steamhunters-source-cooldown");
        const response = await request(steamAppId, controller.signal);
        const groups = normalizeResponse(response).filter(descriptor);
        logger?.info?.("achievement-groups:steamhunters-response", { steamAppId, groupBy: response.groupBy,
          receivedGroups: response.groups.length, acceptedGroups: groups.length });
        const data = { groups, fetchedAt: now(), until: now() + (groups.length ? 30 * DAY : DAY) };
        cache.delete(steamAppId); cache.set(steamAppId, data);
        // Bound memory for very large libraries.
        if (cache.size > 500) cache.delete(cache.keys().next().value);
        return data;
      } catch (error) {
        if ([403, 429].includes(error.response?.status || error.statusCode)) steamHuntersBlockedUntil = now() + 300000;
        cache.set(steamAppId, { error: error.message, fetchedAt: now(), until: now() + 300000 });
        if (cache.size > 500) cache.delete(cache.keys().next().value);
        throw error;
      } finally { requests.delete(steamAppId); }
    })();
    requests.set(steamAppId, promise);
    return promise;
  }
  const lookupSteam = steamLookup || steamResolver.createLookup({ source, getJson: steamGetJson, now });
  async function run(configFile, force, generated = false) {
    const config = JSON.parse(await fs.promises.readFile(configFile, "utf8"));
    const target = identity(config), file = schemaPath(config);
    if (!target) return { success: false, skipped: true, code: "platform-unsupported" };
    if (!file) return { success: false, code: "schema-missing" };
    const schema = JSON.parse(await fs.promises.readFile(file, "utf8")), schemaHash = metadataFingerprint(config, schema);
    const exophaseHash = metadataFingerprint(config, schema, "exophase"), identityBinding = achievementIdentity.binding(config);
    const previous = readMetadata(config, schema);
    const native = nativePsn.PLATFORMS.has(target.platform);
    const larp = require("./larp-achievements").isConfig(config);
    const exophase = external.PLATFORMS.has(target.platform) || larp;
    const steamBinding = exophase ? steamResolver.binding(config) : null;
    if (!native && !force && !generated && previous && previous.source !== "steamcommunity" && now() - previous.fetchedAt < (previous.groups.length && !previous.failedPlatforms?.length && !previous.unresolvedPlatforms?.length ? 30 * DAY : DAY)) {
      return { success: true, cached: true, data: previous };
    }
    let remote = null, primaryError;
    if (!native && !exophase) {
      try { remote = await source(target.steamAppId, force, file, generated); }
      catch (error) { primaryError = error; logger?.info?.("achievement-groups:steamhunters-fallback", { appid: target.appid, error: error.message }); }
    }
    const requestScope = new Map();
    const steamAttempt = exophase && !larp ? await lookupSteam(config, schema, { force, signal: controller.signal, logger, requestScope }) : null;
    const crossSteam = steamAttempt?.groups?.length ? steamAttempt : null;
    let mapped = native ? await nativePsn.load(config, schema, { force, signal: controller.signal })
      : crossSteam || (remote ? mapGroups(schema, remote.groups, target) : null);
    let provider = native ? "psn-native" : "steamhunters";
    if (!native && !exophase && remote) {
      logger?.info?.(mapped?.groups.length ? "achievement-groups:steamhunters-selected" : "achievement-groups:steamhunters-fallback", {
        appid: target.appid, steamAppId: target.steamAppId, groups: mapped?.groups.length || 0,
        unmatched: mapped?.unmatched || 0, conflicts: mapped?.conflicts || 0,
        ...(!mapped?.groups.length ? { reason: remote.groups.length ? "no-mapped-groups" : "no-source-groups" } : {}),
      });
    }
    if (!native && !mapped?.groups.length && external.isSupported(config)) {
      controller.signal.throwIfAborted();
      const fallback = await exophaseLookup(config, schema, { force, signal: controller.signal, logger, requestScope });
      if (fallback.groups.length || !mapped) { mapped = fallback; provider = fallback.source === "pocketpsn" ? "pocketpsn" : "exophase"; }
    }
    if (!mapped) throw primaryError || new Error("grouping-source-unavailable");
    const rateLimit = mapped.rateLimitedUntil ? { code: "rate-limited", retryAt: mapped.rateLimitedUntil } : {};
    if ((mapped.failedPlatforms?.length || mapped.unresolvedPlatforms?.length) && previous?.groups.length &&
        new Set(mapped.groups.flatMap(group => group.achievementIds)).size < new Set(previous.groups.flatMap(group => group.achievementIds)).size) {
      return { success: false, code: "source-incomplete", data: previous, ...rateLimit };
    }
    // A newly empty or unresolvable response must not erase an existing mapping.
    if (!native && (previous?.groups.length || remote?.groups.length) && !mapped.groups.length) {
      return { success: false, code: "mapping-empty", data: previous,
        unmatched: mapped.unmatched, conflicts: mapped.conflicts };
    }
    const { rateLimitedUntil, ...groupData } = mapped;
    const savedHash = ["exophase", "pocketpsn"].includes(provider) ? exophaseHash : schemaHash;
    const bindIdentity = !native && (["exophase", "pocketpsn"].includes(provider) || exophase);
    const data = { version: 1, source: provider, ...target, schemaHash: savedHash,
      ...(bindIdentity ? { identityBinding } : {}), fetchedAt: ["exophase", "pocketpsn"].includes(provider) ? now() : remote?.fetchedAt || now(), ...groupData };
    if (native && previous?.fetchedAt > 0 && JSON.stringify({ ...previous, fetchedAt: 0 }) === JSON.stringify({ ...data, fetchedAt: 0 })) {
      return { success: true, cached: true, data: previous };
    }
    const temp = path.join(path.dirname(file), `.${FILE}.${crypto.randomUUID()}.tmp`);
    try {
      // Write the complete sidecar first, then revalidate immediately before the
      // atomic rename. Never recreate a deleted schema directory.
      await fs.promises.writeFile(temp, JSON.stringify(data, null, 2), { flag: "wx" });
      const current = JSON.parse(await fs.promises.readFile(configFile, "utf8"));
      if (stopped || JSON.stringify(identity(current)) !== JSON.stringify(target) || schemaPath(current) !== file ||
          bindIdentity && achievementIdentity.binding(current) !== identityBinding ||
          exophase && steamResolver.binding(current) !== steamBinding ||
          metadataFingerprint(current, JSON.parse(await fs.promises.readFile(file, "utf8")), provider) !== savedHash) {
        return { success: false, code: "superseded" };
      }
      await fs.promises.rename(temp, path.join(path.dirname(file), FILE));
    } finally { await fs.promises.unlink(temp).catch(() => {}); }
    try { onUpdated(configFile, data); } catch {}
    return { success: true, data, ...rateLimit };
  }
  function drain() {
    while (!stopped && active < 1 && queue.length) {
      const task = queue.shift(); active++;
      (async () => {
        const initialForce = task.force;
        const initialGenerated = task.generated;
        let result;
        result = await run(task.file, initialForce, task.generated);
        if (!stopped && ((task.rerun && ["superseded", "schema-missing"].includes(result.code)) ||
            (task.force && !initialForce && result.cached) ||
            (task.generated && !initialGenerated && result.cached))) result = await run(task.file, task.force, task.generated);
        return result;
      })().catch(error => {
        logger?.warn?.("achievement-groups:failed", { configName: path.basename(task.file, ".json"), error: error.message });
        return { success: false, code: error.awardsAccessDenied ? "access-denied" : error.statusCode === 429 ? "rate-limited" : "lookup-failed",
          ...(error.statusCode === 429 || error.awardsAccessDenied ? { retryAt: error.retryAt } : {}) };
      }).then(result => {
        logger?.info?.("achievement-groups:result", { configName: path.basename(task.file, ".json"),
          success: result.success, code: result.code, cached: result.cached === true,
          source: result.data?.source, steamAppId: result.data?.steamAppId,
          groups: result.data?.groups.length, unmatched: result.unmatched ?? result.data?.unmatched,
          conflicts: result.conflicts ?? result.data?.conflicts });
        active--; pending.delete(task.file);
        task.resolve(result);
        drain();
      });
    }
  }
  return {
    enqueue(file, { force = false, generated = false } = {}) {
      file = path.resolve(file);
      if (stopped) return Promise.resolve({ success: false, code: "stopped" });
      if (pending.has(file)) {
        const task = pending.get(file); task.rerun = true;
        // A queued manual refresh should bypass the normal TTL.
        if (force) task.force = true;
        if (generated) task.generated = true;
        return task.promise;
      }
      if (queue.length >= 1000) return Promise.resolve({ success: false, code: "queue-full" });
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      const task = { file, force, generated, resolve, promise, rerun: false };
      pending.set(file, task); queue.push(task); drain();
      return promise;
    },
    stop() {
      stopped = true; controller.abort();
      for (const task of queue.splice(0)) { pending.delete(task.file); task.resolve({ success: false, code: "stopped" }); }
    },
  };
}
module.exports = { FILE, identity, schemaPath, fingerprint, normalizeResponse, mapGroups, readMetadata, createService,
  configureGeneration, notifyGenerated };
