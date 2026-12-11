"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { writeJsonAtomicSync } = require("./atomic-json-store");
const { compareAchievements, normalizeTitle, cleanExophaseTitle, validatedAwardsUrl } = require("./exophase-catalog");
const { sharedCooldown, isRateLimited, isAwardsAccessDenied, retryAtFromHeader } = require("./exophase-request-errors");
const { matchEquivalent, verifiedOptions } = require("./platinum-equivalence");
const achievementIdentity = require("./game-achievement-identity");
const trophyLanguages = require("./trophy-languages");

const COMPLETION_ID = "__ACHIEVEMENTS_COMPLETION_PLATINUM__";
const FILE = "platinum.json";
const SEARCH_PLATFORMS = new Set([
  "steam", "steam-official", "uplay", "ubisoft-official", "gog", "gog-official",
  "epic", "epic-official", "ea-official", "xenia", "x360recomp",
]);
function isSearchSupported(config) {
  return SEARCH_PLATFORMS.has(String(config?.platform || "").trim().toLowerCase()) || require("./larp-achievements").isConfig(config);
}
const pending = new Map();
const tasks = [];
let running = false;
const english = value => typeof value === "string" ? value : value?.english || value?.English || "";
const normalized = value => String(value || "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const platinum = entry => /^(p|platinum)$/i.test(String(entry?.trophyType || entry?.trophy_type || "").trim());
function schemaPath(config) {
  const root = config?.config_path;
  if (!root) return null;
  return [path.join(root, "steam_settings", "achievements.json"), path.join(root, "achievements.json"),
    path.join(root, String(config.appid || ""), "achievements.json")].find(file => fs.existsSync(file)) || null;
}
function fingerprint(schema) {
  return crypto.createHash("sha256").update(JSON.stringify(schema.map(entry => [String(entry.name),
    english(entry.displayName), english(entry.description)]))).digest("hex");
}
function readMetadata(config, schema) {
  if (!isSearchSupported(config)) return null;
  try {
    const file = schemaPath(config); if (!file) return null;
    schema ||= JSON.parse(fs.readFileSync(file, "utf8"));
    const data = JSON.parse(fs.readFileSync(path.join(path.dirname(file), FILE), "utf8"));
    if (data.identityBinding && data.identityBinding !== achievementIdentity.binding(config)) return null;
    if (data.version !== 1 || data.schemaHash !== fingerprint(schema) || !data.achievement?.name) return null;
    if (data.kind === "native") {
      const native = schema.filter(platinum);
      if (native.length !== 1 || native[0].name !== data.achievement.name) return null;
    } else if (data.kind === "completion") {
      if (schema.some(platinum) || config.native_platinum === true) return null;
      if (data.achievement.name !== COMPLETION_ID || !fs.existsSync(path.join(path.dirname(file), data.achievement.icon || ""))) return null;
    } else return null;
    return data;
  } catch { return null; }
}
function completionRequirements(schema, groups) {
  const grouped = new Set((groups?.groups || [])
    .flatMap(group => group.achievementIds || []));
  return schema.filter(item => item.name !== COMPLETION_ID && item.synthetic_platinum !== true && !grouped.has(item.name));
}
function completionSnapshot(schema, saved, entry, groups) {
  const real = completionRequirements(schema, groups);
  const complete = real.length > 0 && real.every(item => saved?.[item.name]?.earned === true || saved?.[item.name]?.earned === 1);
  return { ...saved, [entry.name]: { earned: complete,
    earned_time: complete ? Math.max(0, ...real.map(item => Number(saved[item.name]?.earned_time) || 0)) : 0,
    synthetic_platinum: true, required_achievement_ids: real.map(item => item.name) } };
}
function externalCompletionState(config, schema, saved) {
  if (config?.native_platinum === true || config?.platinum_achievement?.kind !== "completion" ||
      config.platinum_achievement.name !== COMPLETION_ID || !Array.isArray(schema)) return null;
  const metadata = readMetadata(config, schema);
  if (metadata?.kind !== "completion") return null;
  const groups = require("./achievement-groups").readMetadata(config, schema);
  const required = completionRequirements(schema, groups);
  const state = completionSnapshot(required, saved, metadata.achievement)[metadata.achievement.name];
  return { ...state, total: required.length, unlocked: required.filter(item => saved?.[item.name]?.earned === true || saved?.[item.name]?.earned === 1).length };
}
function augmentSchema(config, schema, suppliedMetadata) {
  const metadata = suppliedMetadata === undefined ? readMetadata(config, schema) : suppliedMetadata;
  return metadata?.kind === "completion" && config.platinum_achievement?.kind === "completion" &&
    config.platinum_achievement.name === metadata.achievement.name && !schema.some(entry => entry.name === metadata.achievement.name)
    ? [...schema, { ...metadata.achievement, synthetic_platinum: true }] : schema;
}
function augmentSnapshot(config, saved, context = {}) {
  if (!isSearchSupported(config)) return saved;
  const file = schemaPath(config); if (!file) return saved;
  try {
    const schema = context.schema || JSON.parse(fs.readFileSync(file, "utf8"));
    const metadata = context.metadata === undefined ? readMetadata(config, schema) : context.metadata;
    return metadata?.kind === "completion" && config.platinum_achievement?.kind === "completion" &&
      config.platinum_achievement.name === metadata.achievement.name ? completionSnapshot(schema, saved, metadata.achievement,
        require("./achievement-groups").readMetadata(config, schema)) : saved;
  } catch { return saved; }
}
function selectEquivalent(schema, remote) {
  return matchEquivalent(schema, remote).entry;
}
function searchQueries(config, configFile) {
  const platform = String(config.platform || "").trim().toLowerCase();
  const raw = (platform === "x360recomp" && config.x360_recomp_catalog_title) ||
    config.displayName || config.name || path.basename(configFile, ".json");
  const title = cleanExophaseTitle(String(raw)
    .replace(/\s*\((?:Steam(?: Official)?|Epic(?: Official)?|GOG(?: Official)?|Uplay|Ubisoft(?: Official)?|EA(?: Official)?|Xbox(?: PC)?)\)(?:\s*\[\d+\])?\s*$/i, ""));
  const queries = [{ title, prefix: false }];
  const base = achievementIdentity.baseTitle(title);
  if (base && normalizeTitle(base) !== normalizeTitle(title)) queries.push({ title: base, prefix: false });
  // Xbox catalogs can abbreviate subtitles. Broader searches remain confined
  // to Xbox sources and still require the verified local achievement set.
  const prefix = title.includes(":") ? title.split(":")[0].trim() : "";
  if (["xenia", "x360recomp"].includes(platform) && prefix.length >= 4 && normalizeTitle(prefix) !== normalizeTitle(title)) {
    queries.push({ title: prefix, prefix: true });
  }
  return queries;
}
function findForConfig(configFile, options = {}) {
  const key = path.resolve(configFile);
  if (pending.has(key)) {
    const job = pending.get(key);
    job.rerun ||= job.active;
    job.options = { ...job.options, ...options, force: job.options.force || options.force };
    return job.promise;
  }
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  const job = { promise, options: { ...options }, active: false, rerun: false };
  const execute = async () => {
    try {
      let result;
      do {
        job.rerun = false;
        job.active = true;
        const current = { ...job.options };
        result = await enrich(key, current);
        // Coalesce identical requests. A newer generation or a forced refresh
        // must still run when the in-flight attempt became stale or used cache.
        if (!job.rerun || !(["superseded", "schema-missing"].includes(result.code) ||
            result.cached && job.options.force && !current.force ||
            JSON.stringify(trophyLanguages.requested(current.languages).sort()) !== JSON.stringify(trophyLanguages.requested(job.options.languages).sort()))) break;
      } while (true);
      if (pending.get(key) === job) pending.delete(key);
      resolve(result);
    } catch (error) {
      if (pending.get(key) === job) pending.delete(key);
      reject(error);
    } finally { job.active = false; }
  };
  if (options.force) tasks.unshift(execute); else tasks.push(execute);
  pending.set(key, job);
  void drain();
  return promise;
}
async function drain() {
  if (running) return;
  running = true;
  try { while (tasks.length) await tasks.shift()(); }
  finally { running = false; }
}
function writeIfChanged(file, value) {
  try { if (JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8"))) === JSON.stringify(value)) return; } catch {}
  writeJsonAtomicSync(file, value, { backup: true });
}
function readCurrentGeneration(configFile, original, schemaFile, schemaHash) {
  const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
  if (config.appid !== original.appid || config.platform !== original.platform ||
      achievementIdentity.binding(config) !== achievementIdentity.binding(original) ||
      config.config_path !== original.config_path || schemaPath(config) !== schemaFile) return null;
  const schema = JSON.parse(fs.readFileSync(schemaFile, "utf8"));
  return fingerprint(schema) === schemaHash ? { config, schema } : null;
}
function mergeCompletionLanguages(entry, previous) {
  if (!previous || normalized(english(entry.displayName)) !== normalized(english(previous.displayName)) ||
      normalized(english(entry.description)) !== normalized(english(previous.description))) return entry;
  const dictionary = value => typeof value === "string" ? { english: value } : value || {};
  return { ...entry, displayName: { ...dictionary(previous.displayName), ...dictionary(entry.displayName) },
    description: { ...dictionary(previous.description), ...dictionary(entry.description) } };
}
function groupingSourceHint(config, schema) {
  try {
    const data = require("./achievement-groups").readMetadata(config, schema);
    if (!["exophase", "pocketpsn"].includes(data?.source) || !["ps5", "ps4", "ps3"].includes(data.sourcePlatform)) return null;
    const url = data.source === "pocketpsn" ? require("./pocketpsn").pageUrl(data.sourceUrl) : validatedAwardsUrl(data.sourceUrl, data.sourcePlatform);
    return url ? { platform: data.sourcePlatform, url, source: data.source } : null;
  } catch { return null; }
}
const limitedResult = error => ({ success: false, code: isAwardsAccessDenied(error) ? "access-denied" : "rate-limited", retryAt: error.retryAt });
async function enrich(configFile, { force = false, logger, fetchMetadata, downloadIcon, identityLookup, languages = ["english"], cooldown = sharedCooldown } = {}) {
  const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
  if (!isSearchSupported(config)) return { success: false, skipped: true, code: "platform-unsupported" };
  const file = schemaPath(config);
  if (!file) return { success: false, code: "schema-missing" };
  const schema = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(schema) || !schema.length) return { success: false, code: "schema-missing" };
  const hash = fingerprint(schema), cached = readMetadata(config, schema);
  const stillCurrent = () => {
    try { return !!readCurrentGeneration(configFile, config, file, hash); } catch { return false; }
  };
  const gameTitles = [require("./game-presentation-search").searchTitle(config), ...(cached?.verification?.gameTitles || [])];
  const cachedPotential = cached?.kind === "completion" ? matchEquivalent(schema, cached.achievement, { verified: true, gameTitles }) : null;
  const cachedEquivalent = cached?.kind === "completion" ? matchEquivalent(schema, cached.achievement,
    { verified: cached.verification?.verified === true, gameTitles }) : null;
  const cacheConfigMatches = cached && config.platinum_achievement?.name === cached.achievement.name &&
    config.platinum_achievement?.kind === cached.kind && config.native_platinum === (cached.kind === "native");
  if (!force && cacheConfigMatches && !cachedPotential?.entry && !cachedPotential?.ambiguous &&
      trophyLanguages.covered(cached, languages)) return { success: true, kind: cached.kind, cached: true };
  const native = schema.filter(platinum);
  if (native.length > 1) return { success: false, code: "ambiguous" };
  let entry = native[0] || (!force && cachedEquivalent?.entry), kind = "native", source = "schema", sourceUrl = "", remote, translations;
  let verification = cached?.verification, sourcePlatform = cached?.sourcePlatform, sourceIdentity = cached?.sourceIdentity,
    remoteSource = "exophase", fallbackIcon;
  if (!native.length && entry && cached?.kind === "completion") {
    source = cached.source; sourceUrl = cached.sourceUrl; translations = cached.translations;
    remote = { titles: cached.achievement.displayName, descriptions: cached.achievement.description };
    logger?.info("platinum:cached-equivalent-selected", { configName: config.name, appid: config.appid,
      achievementId: entry.name, rule: cachedEquivalent.rule });
  }
  if (entry && config.platinum_achievement?.name === entry.name) {
    source = config.platinum_achievement.source || cached?.source || "schema";
    sourceUrl = config.platinum_achievement.sourceUrl || cached?.sourceUrl || "";
  } else if (entry && cached?.kind === "native") {
    source = cached.source;
    sourceUrl = cached.sourceUrl;
  }
  if (!entry || (["exophase", "pocketpsn"].includes(entry.platinum_source) && (force || !trophyLanguages.covered(cached, languages)))) {
    const fetcher = fetchMetadata || require("./exophase-presentation-client").loadPlatinum;
    const context = identityLookup ? await identityLookup(config) : !fetchMetadata ? await achievementIdentity.load(config, { force, logger }) : null;
    const hint = groupingSourceHint(config, schema);
    const platforms = [...new Set([hint?.platform, cached?.sourcePlatform,
      ...(context?.platforms || []).filter(platform => /^ps[345]$/.test(platform)), "ps5", "ps4", "ps3"].filter(Boolean))];
    const awardsPageCache = new Map(), catalogErrors = new Map();
    if (hint) logger?.info("platinum:grouping-source-hint", { configName: config.name, platform: hint.platform, sourceUrl: hint.url });
    let lastError, unresolvedDiscovery = false, verifiedWithoutPlatinum = false, unresolvedAmbiguity = false;
    const queries = [...searchQueries(config, configFile)];
    for (const title of context?.queries || []) if (!queries.some(query => normalizeTitle(query.title) === normalizeTitle(title))) queries.push({ title, prefix: false });
    lookup: for (const query of queries.slice(0, 4)) for (const platform of platforms) {
      try {
        const limited = cooldown.error();
        if (limited && fetchMetadata) {
          logger?.info("platinum:exophase-cooldown", { configName: config.name, status: limited.statusCode, retryAt: limited.retryAt });
          return limitedResult(limited);
        }
        const result = await fetcher({ title: query.title, platform, schemaAchievements: schema, selectionPurpose: "platinum",
          langKeys: trophyLanguages.requested(languages), logger, config, force, preferPocket: true, limitPlatinumLanguages: true,
          awardsPageCache, requestCooldown: cooldown, catalogAccessError: catalogErrors.get(query.title),
          htmlCandidates: [...new Set([...(hint?.source === "exophase" && hint.platform === platform ? [hint.url] : []),
            ...(cached?.source === "exophase" && validatedAwardsUrl(cached.sourceUrl, platform) &&
              (!cached.sourcePlatform || cached.sourcePlatform === platform) ? [cached.sourceUrl] : [])])] });
        if (result.catalogAccessError) catalogErrors.set(query.title, result.catalogAccessError);
        const comparison = compareAchievements(schema, result.items.map(item => ({
          title: english(item.titles), description: english(item.descriptions) })));
        const wanted = normalizeTitle(query.title), found = normalizeTitle(result.gameTitle);
        const checkedOptions = verifiedOptions(schema, result.items,
          [...gameTitles, ...(context?.queries || []), result.gameTitle]);
        const knownAlias = checkedOptions.verified && queries.some(candidate => normalizeTitle(candidate.title) === found);
        const titleMatches = wanted && (found === wanted || (query.prefix && found.startsWith(`${wanted} `)) || knownAlias);
        // Use the catalog's schema identity policy, rather than rejecting a
        // list it already verified at a second, contradictory threshold.
        if (!comparison.valid || !titleMatches) {
          lastError = { code: !titleMatches ? "EXOPHASE_TITLE_MISMATCH" : "EXOPHASE_SCHEMA_MISMATCH" };
          logger?.info("platinum:candidate-rejected", { configName: config.name, appid: config.appid,
            platform, sourceUrl: result.baseUrl, gameTitle: result.gameTitle, code: lastError.code, ...comparison });
          continue;
        }
        const candidates = result.items.filter(platinum);
        if (!candidates.length) {
          verifiedWithoutPlatinum = true;
          logger?.info("platinum:list-without-platinum", { configName: config.name,
            appid: config.appid, platform: result.sourcePlatform || platform, sourceUrl: result.baseUrl, count: result.items.length });
          // Pocket has checked all matching platform variants from its search.
          // A complete verified absence is a result, not a provider failure.
          if (result.platinumSearchComplete && !result.incomplete && !unresolvedAmbiguity) return { success: false, code: "no-platinum" };
        }
        if (candidates.length !== 1) {
          if (candidates.length > 1) { lastError = { code: "EXOPHASE_AMBIGUOUS" }; unresolvedAmbiguity = true; }
          continue;
        }
        remote = candidates[0]; sourceUrl = result.baseUrl; translations = result.platinumLanguages || { version: 1 };
        remoteSource = result.source === "pocketpsn" ? "pocketpsn" : "exophase";
        sourceIdentity = result.sourceIdentity; fallbackIcon = result.fallbackIcon;
        if (remoteSource === "exophase" && translations.version === 1) translations = { ...translations, version: 2,
          requested: trophyLanguages.requested(languages), checkedAt: Date.now(),
          unavailable: trophyLanguages.requested(languages).filter(lang => !translations.available?.includes(lang)), sources: Object.fromEntries((translations.loaded || []).map(lang => [lang, "exophase"])) };
        verification = { version: 1, ...checkedOptions };
        sourcePlatform = result.sourcePlatform || platform;
        if (query.prefix) logger?.info("platinum:xbox-title-resolved", { configName: config.name, appid: config.appid,
          query: query.title, title: result.gameTitle, matches: comparison.matches, compared: comparison.compared });
        break lookup;
      } catch (error) {
        // Missing/broken local modules cannot be repaired by trying another
        // Exophase platform. Preserve the error for the existing lookup-failed UI.
        if (["MODULE_NOT_FOUND", "ERR_MODULE_NOT_FOUND", "ERR_DLOPEN_FAILED"].includes(error.code)) throw error;
        if (isAwardsAccessDenied(error)) {
          cooldown.record(error.retryAt, error);
          logger?.info("platinum:access-denied", { configName: config.name, status: 403, challenge: error.challenge === true, retryAt: error.retryAt });
          if (fetchMetadata) return limitedResult(cooldown.error());
          lastError = error; continue; // Other consoles can still resolve through PocketPSN.
        }
        if (isRateLimited(error)) {
          cooldown.record(error.retryAt);
          if (fetchMetadata) return limitedResult(cooldown.error());
          lastError = error; continue;
        }
        if (error.catalogAccessError) catalogErrors.set(query.title, error.catalogAccessError);
        if (["EXOPHASE_DISCOVERY_UNRESOLVED", "EXOPHASE_EMPTY_PAGE"].includes(error.code)) unresolvedDiscovery = true;
        // A later platform with no catalog entry must not hide an earlier
        // schema mismatch or unresolved ambiguity.
        if (!lastError || !["EXOPHASE_NOT_FOUND", "EXOPHASE_DISCOVERY_UNRESOLVED"].includes(error.code)) lastError = error;
        logger?.info("platinum:lookup-attempt-failed", { configName: config.name, appid: config.appid,
          platform, query: query.title, code: error.code || "lookup-error", error: error.message });
        if (error.code === "EXOPHASE_AMBIGUOUS") unresolvedAmbiguity = true;
        if (/NETWORK|TIMEOUT|HTTP/.test(String(error.code || ""))) return { success: false, code: "network" };
        // A later verified console/edition may still resolve this ambiguity.
      }
    }
    if (!remote) {
      if (cooldown.error()) return limitedResult(cooldown.error());
      logger?.info("platinum:not-found", { configName: config.name, appid: config.appid, code: lastError?.code || "no-match" });
      return { success: false, code: unresolvedAmbiguity ? "ambiguous"
        : verifiedWithoutPlatinum ? "no-platinum" : unresolvedDiscovery ? "unresolved" : "not-found" };
    }
    const equivalent = matchEquivalent(schema, remote, verification);
    entry = equivalent.entry;
    const potential = !entry ? matchEquivalent(schema, remote, { ...verification, verified: true }) : null;
    if (!entry && (potential?.entry || potential?.ambiguous)) {
      logger?.info("platinum:equivalence-unverified", { configName: config.name, appid: config.appid, sourceUrl,
        candidateId: potential.entry?.name || "", reason: "insufficient-list-evidence" });
      return { success: false, code: "ambiguous" };
    }
    if (native.length && entry?.name !== native[0].name) {
      logger?.info("platinum:existing-mapping-conflict", { configName: config.name, appid: config.appid,
        achievementId: native[0].name, candidateId: entry?.name || "", sourceUrl });
      return { success: false, code: "ambiguous" };
    }
    if (entry) logger?.info("platinum:equivalent-selected", { configName: config.name, appid: config.appid,
      achievementId: entry.name, rule: equivalent.rule });
    if (equivalent.ambiguous || !entry && schema.some(item => normalized(english(item.displayName)) === normalized(english(remote.titles)))) {
      return { success: false, code: "ambiguous" };
    }
    source = remoteSource;
    if (!entry) {
      if (schema.some(item => item.name === COMPLETION_ID)) return { success: false, code: "id-conflict" };
      kind = "completion";
      const relativeIcon = `img/platinum-${hash.slice(0, 16)}.png`;
      const destination = path.join(path.dirname(file), relativeIcon);
      const download = downloadIcon || ((url, target) => require("./trophy-image").download(url, target, stillCurrent, cooldown));
      if (!fs.existsSync(destination)) {
        if (!stillCurrent()) return { success: false, code: "superseded" };
        const limited = cooldown.error(); if (limited && source !== "pocketpsn") return limitedResult(limited);
        try {
          if (!await download(remote.icon_url, destination)) {
            if (!stillCurrent()) return { success: false, code: "superseded" };
            // Fetch the verified Exophase English list only if the Pocket image failed.
            if (!fallbackIcon && source === "pocketpsn") try {
              const alternative = await fetcher({ title: gameTitles[0], platform: sourcePlatform, schemaAchievements: schema,
                selectionPurpose: "platinum", langKeys: ["english"], limitPlatinumLanguages: true, logger });
              const awards = alternative.items.filter(platinum);
              if (awards.length === 1 && matchEquivalent([{ name: "selected", displayName: remote.titles, description: remote.descriptions }], awards[0]).entry)
                fallbackIcon = awards[0].icon_url;
            } catch (error) { logger?.info?.("platinum:image-fallback-failed", { code: error.code || "unresolved" }); }
            if (!fallbackIcon || !await download(fallbackIcon, destination)) {
              const limited = cooldown.error(); return limited && source !== "pocketpsn" ? limitedResult(limited) : { success: false, code: "image-failed" };
            }
          }
        } catch (error) {
          if (isRateLimited(error)) { cooldown.record(error.retryAt); return limitedResult(cooldown.error()); }
          throw error;
        }
      }
      entry = { name: COMPLETION_ID, displayName: remote.titles, description: remote.descriptions,
        icon: relativeIcon, icon_gray: relativeIcon, hidden: 0, trophyType: "platinum", synthetic_platinum: true,
        ...(typeof remote.rarityPct === "number" && Number.isFinite(remote.rarityPct) && remote.rarityPct >= 0 && remote.rarityPct <= 100
          ? { rarityPct: remote.rarityPct, raritySource: remote.raritySource || "exophase" } : {}) };
    }
  }
  // Re-read after network I/O: never resurrect deleted configs or overwrite a
  // different game/schema, launch settings, or rarity refreshed meanwhile.
  const latest = readCurrentGeneration(configFile, config, file, hash);
  if (!latest) return { success: false, code: "superseded" };
  const { config: currentConfig, schema: current } = latest;
  // Trophy grades may be restored independently of the text/rarity. An
  // authoritative Platinum arriving during the search wins over its result.
  const currentNative = current.filter(platinum);
  if (JSON.stringify(currentNative.map(item => String(item.name))) !== JSON.stringify(native.map(item => String(item.name))) ||
      (currentConfig.native_platinum === true && config.native_platinum !== true)) {
    return { success: false, code: "superseded" };
  }
  if (kind === "native") {
    const match = current.find(item => item.name === entry.name);
    if (!match) return { success: false, code: "superseded" };
    const before = JSON.stringify(match);
    if (!platinum(match)) { match.trophyType = "platinum"; match.platinum_source = source; }
    // Native Steam/etc. text wins. Add only missing translations actually
    // returned by Exophase; missing languages keep the UI's English fallback.
    if (remote) for (const [field, values] of [["displayName", remote.titles], ["description", remote.descriptions]]) {
      const local = typeof match[field] === "string" ? { english: match[field] } : { ...match[field] };
      for (const [language, value] of Object.entries(values || {})) {
        if (!local[language]?.trim() && typeof value === "string" && value.trim()) local[language] = value;
      }
      match[field] = local;
    }
    if (JSON.stringify(match) !== before) writeJsonAtomicSync(file, current, { backup: true });
    entry = match;
  } else {
    // Re-read after network I/O so translations obtained by another lookup are
    // not lost when a language page fails or falls back to English this time.
    const previous = readMetadata(currentConfig, current);
    if (previous?.kind === "completion") entry = mergeCompletionLanguages(entry, previous.achievement);
  }
  const metadata = { version: 1, schemaHash: fingerprint(current), identityBinding: achievementIdentity.binding(currentConfig), kind, source, sourceUrl, achievement: entry,
    ...(sourcePlatform ? { sourcePlatform } : {}), ...(verification ? { verification } : {}),
    ...(sourceIdentity ? { sourceIdentity } : {}),
    ...(translations || cached?.translations ? { translations: translations || cached.translations } : {}) };
  writeIfChanged(path.join(path.dirname(file), FILE), metadata);
  currentConfig.platinum_achievement = { name: entry.name, kind, source, sourceUrl };
  currentConfig.native_platinum = kind === "native";
  writeIfChanged(configFile, currentConfig);
  logger?.info("platinum:updated", { configName: currentConfig.name, appid: currentConfig.appid, kind, achievementId: entry.name, sourceUrl,
    languages: Object.keys(typeof entry.displayName === "object" ? entry.displayName : { english: entry.displayName }),
    ...(translations ? { translationFailures: translations.failed || [] } : {}) });
  return { success: true, kind, achievementId: entry.name, sourceUrl };
}

module.exports = { findForConfig, readMetadata, augmentSchema, augmentSnapshot, schemaPath, fingerprint, selectEquivalent,
  completionRequirements, completionSnapshot, externalCompletionState, isSearchSupported, COMPLETION_ID };
