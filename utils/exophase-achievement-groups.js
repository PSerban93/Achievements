"use strict";

const crypto = require("crypto");
const { integrationPlatform } = require("./config-platform-groups");
const { cleanExophaseTitle, normalizeTitle, compareAchievements } = require("./exophase-catalog");
const { isRateLimited, isAwardsAccessDenied, retryAtFromHeader } = require("./exophase-request-errors");
const PLATFORMS = new Set(["ea-official", "epic", "epic-official", "gog", "gog-official",
  "rpcs3", "ps3recomp", "xbox-pc", "xenia", "x360recomp", "xlivelessness"]);
const isSupported = config => require("./larp-achievements").isConfig(config) || PLATFORMS.has(integrationPlatform(config)) ||
  ["steam", "steam-official", "uplay", "ubisoft-official"].includes(integrationPlatform(config));
const english = value => typeof value === "string" ? value : String(value?.english || "");
const text = value => String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function titleOf(config) {
  const raw = integrationPlatform(config) === "x360recomp" && config.x360_recomp_catalog_title || config.displayName || config.name;
  return cleanExophaseTitle(raw)
    .replace(/\s*\((?:Steam(?: Official)?|Epic(?: Official)?|GOG(?: Official)?|Uplay|Ubisoft(?: Official)?|EA(?: Official)?|Xbox(?: PC)?|XLiveLessNess)\)(?:\s*\[\d+\])?\s*$/i, "").trim();
}
function platformsFor(config) {
  const platform = integrationPlatform(config);
  if (!isSupported(config)) return [];
  if (require("./larp-achievements").isConfig(config)) return ["xbox-series", "ps5", "xbox-one", "ps4"];
  if (["steam", "steam-official", "uplay", "ubisoft-official", "ea-official", "epic", "epic-official", "gog", "gog-official"].includes(platform)) return ["ps5", "ps4", "ps3"];
  if (["rpcs3", "ps3recomp"].includes(platform)) return ["ps3", "xbox-360", "ps4", "ps5", "xbox-one", "xbox-series"];
  if (platform === "xbox-pc") return ["xbox-series", "xbox-one", "xbox-360", "ps5", "ps4", "ps3"];
  return ["xbox-360", "ps3", "ps4", "ps5", "xbox-one", "xbox-series"];
}
function fingerprintData(config, schema) {
  return [titleOf(config), schema.map(row => [row.name, english(row.displayName), english(row.description)])];
}
function references(schema) {
  return schema.filter(row => row?.name && english(row.displayName).trim() &&
    !/^(?:(?:hidden|secret|unknown|locked)(?: achievement| trophy)?|achievement|trophy|ach)(?:\s*\d+)?$/i.test(english(row.displayName).trim()));
}
function uniqueIndex(rows, key) {
  const map = new Map();
  for (const row of rows) { const value = key(row); if (value) map.set(value, map.has(value) ? null : row); }
  return map;
}
function mapAwards(schema, items) {
  const local = references(schema), mapped = new Map(), used = new Set();
  const identities = uniqueIndex(items, row => row.awardId);
  items = items.filter(row => row.awardId && identities.get(row.awardId) === row);
  const pairs = row => `${text(english(row.displayName))}|${text(english(row.description))}`;
  const remotePair = row => `${text(row.title)}|${text(row.description)}`;
  for (const [localKey, remoteKey] of [[pairs, remotePair], [row => text(english(row.displayName)), row => text(row.title)]]) {
    const a = uniqueIndex(local, localKey), b = uniqueIndex(items, remoteKey);
    for (const [key, row] of a) {
      const remote = b.get(key);
      if (!row || !remote?.awardId || mapped.has(row.name) || used.has(remote.awardId)) continue;
      mapped.set(row.name, remote.awardId); used.add(remote.awardId);
    }
  }
  return { mapped, referenceCount: local.length };
}
function extractGroups(html, baseUrl) {
  const cheerio = require("cheerio");
  const $ = cheerio.load(html), root = $("#awards").first(), groups = [];
  const base = new URL(baseUrl), slug = base.pathname.split("/")[2];
  let current = null;
  for (const node of root.children("h3, ul").toArray()) {
    const el = $(node);
    if (node.tagName === "h3") {
      const title = el.text().replace(/\s+/g, " ").replace(/\s+(?:Trophies|Achievements)\s*$/i, "").trim();
      current = el.hasClass("dlc-add-on") && title && title.length <= 1000
        ? { title, awardIds: [] } : null;
      if (current) groups.push(current);
      continue;
    }
    if (!current) continue;
    for (const link of el.find("[class*=award-title] a[href]").toArray()) {
      try {
        const url = new URL($(link).attr("href"), base);
        const parts = url.pathname.split("/");
        const id = parts[3]?.match(/^(\d+)(?:-|$)/)?.[1];
        if (url.origin === base.origin && ["trophy", "achievement"].includes(parts[1]) && parts[2] === slug && id) current.awardIds.push(id);
      } catch {}
    }
  }
  if (groups.length > 500 || groups.reduce((n, group) => n + group.awardIds.length, 0) > 50000) throw new Error("exophase-groups-too-large");
  return groups.map(group => ({ ...group, awardIds: [...new Set(group.awardIds)] })).filter(group => group.awardIds.length);
}
function relatedPages(html, baseUrl) {
  if (typeof html !== "string") return new Map();
  const $ = require("cheerio").load(html), found = new Map(), base = new URL(baseUrl);
  const labels = { ps3: "PS3", ps4: "PS4", ps5: "PS5", "xbox-360": "Xbox 360", "xbox-one": "Xbox One", "xbox-series": "Xbox Series" };
  const links = $("dt").filter((_i, el) => /^Also on\s*:/i.test($(el).text().trim())).next("dd").find("a[href]");
  for (const el of links.toArray()) try {
    const url = new URL($(el).attr("href"), base), label = $(el).text().trim();
    if (url.origin !== "https://www.exophase.com" || url.search || url.hash || !/^\/game\/[\w%.-]+\/(?:trophies|achievements)\/$/.test(url.pathname)) continue;
    for (const [platform, name] of Object.entries(labels)) if (label.split(/\s*,\s*/).includes(name) &&
        url.pathname.endsWith(platform.startsWith("ps") ? "/trophies/" : "/achievements/")) {
      if (!found.has(platform)) found.set(platform, []);
      found.get(platform).push(url.href);
    }
  } catch {}
  return found;
}
function mapCandidate(schema, candidate, sourcePlatform, wanted) {
  if (normalizeTitle(candidate.gameTitle) !== normalizeTitle(wanted)) return null;
  const items = candidate.items || [], comparison = compareAchievements(schema, items);
  const { mapped, referenceCount } = mapAwards(schema, items);
  if (!comparison.valid || !referenceCount || mapped.size < Math.min(3, referenceCount) || mapped.size / referenceCount < 0.7) return null;
  const baseUrl = candidate.candidate.baseUrl;
  const provider = candidate.source === "pocketpsn" ? "pocketpsn" : "exophase";
  const memberships = new Map(), conflicts = new Set(), raw = provider === "pocketpsn" ? candidate.groups : extractGroups(candidate.html, baseUrl);
  for (const group of raw) for (const awardId of group.awardIds) {
    const key = digest([text(group.title), [...group.awardIds].sort()]).slice(0, 20);
    if (memberships.has(awardId) && memberships.get(awardId) !== key) conflicts.add(awardId);
    memberships.set(awardId, key);
  }
  const groups = [...new Map(raw.map(group => {
    const membership = digest([...group.awardIds].sort()).slice(0, 20), ids = new Set(group.awardIds);
    const mappedGroup = { key: `${provider}:${digest(baseUrl).slice(0, 12)}:${membership}`, title: group.title,
      titles: { english: group.title }, type: "trophy-group",
      achievementIds: [...mapped].filter(([, id]) => ids.has(id) && !conflicts.has(id)).map(([name]) => name) };
    return [mappedGroup.key, mappedGroup];
  })).values()].filter(group => group.achievementIds.length);
  const grouped = new Set(groups.flatMap(group => group.achievementIds));
  if (conflicts.size && !grouped.size) return null;
  return { groups, ungrouped: schema.filter(row => !grouped.has(row.name)).map(row => row.name),
    unmatched: referenceCount - mapped.size, conflicts: conflicts.size, sourceUrl: baseUrl, sourcePlatform,
    matches: mapped.size, pairMatches: comparison.pairMatches, grouped: grouped.size, source: provider,
    ...(provider === "pocketpsn" ? { sourceIdentity: candidate.sourceIdentity } : {}) };
}
const partition = result => JSON.stringify(result.groups.map(group => [...group.achievementIds].sort()).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
function selectResult(results, platforms) {
  const score = result => [Number(result.grouped > 0), result.matches, result.grouped, result.pairMatches];
  const compare = (a, b) => { const x = score(a), y = score(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
  results.sort((a, b) => compare(a, b) || platforms.indexOf(a.sourcePlatform) - platforms.indexOf(b.sourcePlatform) || a.sourceUrl.localeCompare(b.sourceUrl));
  if (!results.length) throw new Error("exophase-groups-unresolved");
  const best = results[0], signature = partition(best);
  if (results.some(result => compare(best, result) === 0 && partition(result) !== signature)) throw new Error("exophase-groups-ambiguous");
  return best;
}
async function lookup(config, schema, { fetchCandidates, signal, logger, onRateLimit, onAccessDenied, identityContext,
  knownSourcePages = [], awardsPageCache = new Map(), deadline = Date.now() + 55000, preferPocket = false, pocketCandidates = [] } = {}) {
  const platforms = platformsFor(config), title = titleOf(config), results = [], checkedPlatforms = [], failedPlatforms = [], unresolvedPlatforms = [], knownPages = new Map();
  if (platforms.every(platform => /^ps[345]$/.test(platform))) {
    const preferred = (identityContext?.platforms || []).filter(platform => platforms.includes(platform));
    platforms.splice(0, platforms.length, ...new Set([...preferred, ...platforms]));
  }
  const queries = [...new Set([title, ...(identityContext?.queries || [])].filter(Boolean))].slice(0, 4);
  for (const hint of knownSourcePages) if (platforms.includes(hint.platform)) {
    const url = require("./exophase-catalog").validatedAwardsUrl(hint.url, hint.platform);
    if (url) knownPages.set(hint.platform, [...new Set([...(knownPages.get(hint.platform) || []), url])].slice(0, 6));
  }
  let catalogAccessError, rateLimitError;
  const stopForRateLimit = error => {
    rateLimitError = error;
    error.retryAt = Number.isFinite(error.retryAt) && error.retryAt > Date.now() ? error.retryAt : retryAtFromHeader();
    for (const platform of platforms) if ((!checkedPlatforms.includes(platform) || platform === checkedPlatforms.at(-1)) && !failedPlatforms.includes(platform)) failedPlatforms.push(platform);
    logger?.info?.("achievement-groups:exophase-rate-limited", { title, status: 429, retryAt: error.retryAt });
    try { onRateLimit?.(error.retryAt); } catch {}
  };
  if (!platforms.length || !title || !references(schema).length) throw new Error("exophase-groups-reference-missing");
  for (const { query, sourcePlatform } of queries.flatMap(query => platforms.map(sourcePlatform => ({ query, sourcePlatform })))) {
    if (signal?.aborted) throw new Error("exophase-groups-cancelled");
    if (Date.now() >= deadline) { failedPlatforms.push(...platforms.filter(value => !results.some(result => result.sourcePlatform === value))); break; }
    if (!checkedPlatforms.includes(sourcePlatform)) checkedPlatforms.push(sourcePlatform);
    try {
      const response = await fetchCandidates({ title: query, platform: sourcePlatform, schemaAchievements: schema,
        selectionPurpose: "groups", langKeys: ["english"], deadline: Math.min(deadline, Date.now() + 20000),
        htmlCandidates: knownPages.get(sourcePlatform) || [], catalogAccessError, awardsPageCache, preferPocket, pocketCandidates });
      catalogAccessError ||= response.catalogAccessError;
      if (response.incomplete) failedPlatforms.push(sourcePlatform);
      for (const candidate of response.candidates || []) {
        const mapped = mapCandidate(schema, candidate, sourcePlatform, query);
        if (mapped) {
          results.push(mapped);
          for (const [platform, urls] of relatedPages(candidate.html, candidate.candidate.baseUrl)) {
            knownPages.set(platform, [...new Set([...(knownPages.get(platform) || []), ...urls])].slice(0, 6));
          }
        }
      }
      if (isRateLimited(response.rateLimitError)) { stopForRateLimit(response.rateLimitError); break; }
    } catch (error) {
      if (isAwardsAccessDenied(error)) {
        logger?.info?.("achievement-groups:exophase-access-denied", { title, platform: sourcePlatform, status: 403,
          challenge: error.challenge === true, retryAt: error.retryAt });
        try { onAccessDenied?.(error); } catch {}
        if (preferPocket) { failedPlatforms.push(sourcePlatform); continue; }
        throw error;
      }
      if (isRateLimited(error)) {
        if (preferPocket) { failedPlatforms.push(sourcePlatform); continue; }
        stopForRateLimit(error); break;
      }
      if (error.code === "EXOPHASE_DISCOVERY_UNRESOLVED") {
        catalogAccessError ||= error.catalogAccessError;
        unresolvedPlatforms.push(sourcePlatform);
        logger?.info?.("achievement-groups:exophase-source-unresolved", { title, platform: sourcePlatform, error: error.message });
        continue;
      }
      if (error.code === "EXOPHASE_HTTP_ERROR" && error.statusCode === 403) catalogAccessError ||= error;
      if (error.code !== "EXOPHASE_NOT_FOUND" && !failedPlatforms.includes(sourcePlatform)) failedPlatforms.push(sourcePlatform);
      logger?.info?.("achievement-groups:exophase-source-failed", { title, platform: sourcePlatform, error: error.message });
    }
  }
  if (signal?.aborted) throw new Error("exophase-groups-cancelled");
  if (rateLimitError && !results.some(result => result.groups.length)) throw rateLimitError;
  const best = selectResult(results, platforms);
  if (!best.groups.length && failedPlatforms.length) throw new Error("exophase-groups-incomplete");
  logger?.info?.("achievement-groups:exophase-selected", { title, platform: best.sourcePlatform, url: best.sourceUrl,
    source: best.source, matches: best.matches, grouped: best.grouped, checkedPlatforms, failedPlatforms, unresolvedPlatforms });
  return { ...best, checkedPlatforms, failedPlatforms, unresolvedPlatforms, ...(rateLimitError ? { rateLimitedUntil: rateLimitError.retryAt } : {}) };
}
module.exports = { PLATFORMS, isSupported, titleOf, platformsFor, fingerprintData, extractGroups, relatedPages, mapAwards, mapCandidate, selectResult, lookup };
