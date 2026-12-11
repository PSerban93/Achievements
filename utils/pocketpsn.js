"use strict";
// Public read-only presentation data. Sessions never leave this worker or go to disk.
const axios = require("axios"), cheerio = require("cheerio");
const { createHash } = require("crypto");
const catalog = require("./exophase-catalog"), groups = require("./exophase-achievement-groups");
const { selectPlatinumCatalogResult } = require("./exophase-platinum-selection");
const LANGUAGES = Object.freeze({ english: "en", german: "de", italian: "it", japanese: "jp", spanish: "es", brazilian: "brpt" });
const PLATFORMS = Object.freeze(["ps5", "ps4", "ps3", "psvita", "vr", "pspc"]);
function normalizePlatform(value) {
  const key = String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^playstation/, "ps");
  const aliases = { vita: "psvita", psvita: "psvita", psvr: "vr", psvr2: "vr", vr2: "vr", vr: "vr", pc: "pspc", psnpc: "pspc" };
  const platform = aliases[key] || key;
  return PLATFORMS.includes(platform) ? platform : "";
}
function parsePlatforms(value) {
  if (Array.isArray(value)) return [...new Set(value.flatMap(parsePlatforms))];
  const text = String(value || "");
  const tokens = text.match(/\b(?:PlayStation\s*(?:[345]|Vita|VR2?|PC)|PS\s*(?:[345]|Vita|VR2?|PC)|Vita|VR2?|PC)\b/gi) || [];
  return [...new Set(tokens.map(normalizePlatform).filter(Boolean))];
}
const ROOT = "https://pocketpsn.com";
const clean = value => String(value || "").replace(/\s+/g, " ").trim();
const error = (code, message) => Object.assign(new Error(message || code), { code: `POCKETPSN_${code}` });
function pageUrl(value) {
  try {
    const url = new URL(value, ROOT);
    return url.origin === ROOT && !url.username && !url.password && !url.search && !url.hash && /^\/game\/[1-9]\d{0,9}-[a-z0-9-]+$/.test(url.pathname) ? url.href : null;
  } catch { return null; }
}
function imageUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "img.pocketpsn.com" && !url.port && !url.username && !url.password &&
      /^\/game_images\/[a-f0-9]+\/trophies\/\d+\.png$/.test(url.pathname) && !url.search && !url.hash ? url.href : "";
  } catch { return ""; }
}
function parseList(html) {
  const $ = cheerio.load(html), items = [], seen = new Set(), membership = new Set();
  for (const node of $(".title-list-item").toArray()) {
    const el = $(node), id = el.find("[data-trophy-id]").first().attr("data-trophy-id");
    if (!/^\d{1,6}$/.test(id || "") || seen.has(id)) throw error("INVALID_RESPONSE", "Invalid or duplicate trophy identity");
    seen.add(id);
    const title = clean(el.find("a.block.truncate").first().text()), description = clean(el.find(".muted-content-link").first().text());
    const type = el.find("img[alt$=' trophy']").map((i, e) => String($(e).attr("alt")).split(" ")[0].toLowerCase()).get()
      .find(value => ["platinum", "gold", "silver", "bronze"].includes(value));
    if (!title || !description || !type) throw error("INVALID_RESPONSE", "Incomplete trophy data");
    items.push({ awardId: id, index: items.length + 1, title, description, trophyType: type,
      icon_url: imageUrl(el.find("img.game-trophy-art").first().attr("src")) });
  }
  if (!items.length || items.length > 50000) throw error("EMPTY_PAGE");
  const sections = $(".game-trophy-group-header").map((i, node) => {
    const el = $(node), title = clean(el.find("span.block.truncate").first().text());
    const awardIds = el.nextUntil(".game-trophy-group-header").filter(".title-list-item").map((j, row) => $(row).find("[data-trophy-id]").first().attr("data-trophy-id")).get();
    if (!title || title.length > 1000 || !awardIds.length) throw error("INVALID_RESPONSE", "Incomplete trophy group");
    for (const id of awardIds) {
      if (!seen.has(id) || membership.has(id)) throw error("INVALID_RESPONSE", "Conflicting trophy groups");
      membership.add(id);
    }
    return { title, awardIds };
  }).get();
  const reported = clean($(".games-results-summary").text()).match(/([\d,]+)\s+troph/i)?.[1];
  // Single-list games have no group headers. An explicit matching total is
  // still required: a first page alone must never be treated as a full list.
  if (!sections.length && reported && Number(reported.replace(/,/g, "")) === items.length) {
    sections.push({ title: "Base game", awardIds: items.map(item => item.awardId) });
    for (const item of items) membership.add(item.awardId);
  }
  if (!sections.length || sections.length > 500 || membership.size !== items.length ||
      reported && Number(reported.replace(/,/g, "")) !== items.length) throw error("INCOMPLETE", "Trophy list is incomplete");
  return { items, sections };
}
function compatible(base, translated) {
  if (base.items.length !== translated.items.length) return false;
  const ids = new Map(base.items.map(row => [row.awardId, row]));
  if (translated.items.some(row => !ids.has(row.awardId) || row.trophyType !== ids.get(row.awardId).trophyType)) return false;
  const partition = value => JSON.stringify(value.sections.map(g => [...g.awardIds].sort()).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
  return partition(base) === partition(translated);
}
const signature = rows => JSON.stringify(rows.map(x => [x.awardId, x.title, x.description]).sort((a, b) => a[0].localeCompare(b[0])));
function createSource({ get = (url, options) => axios.get(url, options), now = Date.now } = {}) {
  const cache = new Map(); let blockedUntil = 0;
  async function cached(key, force, operation) {
    const old = cache.get(key), age = old ? now() - old.at : Infinity;
    if (old && (old.pending || age < 120000 && (!force || age < 2000))) return old.promise;
    if (cache.size >= 96) { const idle = [...cache].find(([, value]) => !value.pending); if (idle) cache.delete(idle[0]); }
    const entry = { at: now(), pending: true };
    entry.promise = Promise.resolve().then(operation).then(value => {
      entry.bytes = Buffer.byteLength(JSON.stringify(value));
      let total = [...cache.values()].reduce((n, item) => n + (item.bytes || 0), 0);
      for (const [cachedKey, item] of cache) if (total > 24 * 1024 * 1024 && !item.pending && item !== entry) {
        cache.delete(cachedKey); total -= item.bytes || 0;
      }
      return value;
    }).catch(e => { if (cache.get(key) === entry) cache.delete(key); throw e; })
      .finally(() => { entry.pending = false; });
    cache.set(key, entry); return entry.promise;
  }
  async function request(url, signal, headers, responseType) {
    signal?.throwIfAborted();
    if (now() < blockedUntil) throw error("COOLDOWN");
    const response = await get(url, { timeout: 10000, maxContentLength: 6 * 1024 * 1024, maxBodyLength: 6 * 1024 * 1024,
      maxRedirects: 0, validateStatus: () => true, signal, ...(headers ? { headers } : {}), ...(responseType ? { responseType } : {}) });
    if ([403, 429].includes(response.status)) {
      blockedUntil = Math.max(now() + (response.status === 403 ? 300000 : 60000),
        require("./exophase-request-errors").retryAtFromHeader(response.headers?.["retry-after"], now()));
      throw error("ACCESS", `PocketPSN HTTP ${response.status}`);
    }
    if (response.status !== 200) throw error("HTTP", `PocketPSN HTTP ${response.status}`);
    return response;
  }
  async function list(page, lang, signal, force) {
    return cached(`list:${page.url}:${lang}`, force, async () => {
      const params = new URLSearchParams({ game: page.id, communication_id: page.npwr, lang, order: "default", page: "1" });
      const response = await request(`${ROOT}/includes/lazy/game_trophies_list.php?${params}`, signal, page.headers);
      return parseList(response.data);
    });
  }
  async function candidate(item, signal, force) {
    const page = await cached(`page:${item.url}`, force, async () => {
      const response = await request(item.url, signal), $ = cheerio.load(response.data), form = $("#gameTrophyFilters");
      const id = form.find('[name="game"]').val(), npwr = form.find('[name="communication_id"]').val();
      const platforms = parsePlatforms($(".platform-pill").map((i, e) => clean($(e).text())).get());
      if (String(id) !== new URL(item.url).pathname.split("/")[2].split("-")[0] || !/^NPWR\d{5}_\d{2}$/.test(npwr || "")) throw error("IDENTITY", "PocketPSN page identity differs from search");
      const nonce = $("body").attr("data-lazy-request-nonce");
      if (!nonce || nonce.length > 512) throw error("SESSION");
      return { url: item.url, id, npwr, platforms, languages: form.find('select[name="lang"] option').map((i, e) => $(e).val()).get(),
        headers: { Referer: item.url, "X-PocketPSN-Nonce": nonce,
          Cookie: (response.headers?.["set-cookie"] || []).map(value => value.split(";")[0]).join("; ") } };
    });
    if (!page.platforms.includes(item.platform)) throw error("IDENTITY", "PocketPSN page belongs to another platform");
    const english = await list(page, "en", signal, force);
    return { page, english };
  }
  async function load({ title, platform, schemaAchievements, langKeys = ["english"], force = false, signal, logger, knownPages = [], deadline, selectionPurpose = "groups" }) {
    platform = normalizePlatform(platform);
    if (!platform) throw error("PLATFORM");
    const platinumLookup = selectionPurpose === "platinum";
    title = catalog.cleanExophaseTitle(title);
    if (!title || title.length > 240) throw error("TITLE");
    const timeout = AbortSignal.timeout(Math.max(1, Math.min(45000, Number.isFinite(deadline) ? deadline - Date.now() : 45000)));
    const scopedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const queries = [...new Set([title, title.split(/\s+/)[0]].filter(value => value.length >= 3))];
    let found = [];
    for (const url of knownPages) if (pageUrl(url)) found.push({ url: pageUrl(url), label: title, platform });
    const verified = [], failures = [], inspected = new Set(); let incomplete = false;
    async function inspect(items, discovered = false) {
      if (items.length > 24) throw error("CANDIDATE_LIMIT", "PocketPSN search exceeded the candidate budget");
      for (const item of items) try {
        const key = `${item.url}:${item.platform}`;
        if (inspected.has(key)) continue;
        inspected.add(key);
        const data = await candidate(item, scopedSignal, force), comparison = catalog.compareAchievements(schemaAchievements, data.english.items);
        const mapped = groups.mapAwards(schemaAchievements, data.english.items);
        if (!comparison.valid || !platinumLookup && mapped.mapped.size / Math.max(mapped.referenceCount, 1) < .7) continue;
        verified.push({ ...item, ...data, comparison });
      } catch (e) {
        failures.push(e); incomplete ||= discovered;
        if (["POCKETPSN_ACCESS", "POCKETPSN_COOLDOWN"].includes(e.code)) throw e;
      }
    }
    await inspect(found);
    if (!verified.length) for (const query of queries) {
      logger?.info?.("pocketpsn:search", { title, query, platform, ...(platinumLookup ? { platforms: PLATFORMS } : {}) });
      const rows = await cached(`search:${query}`, force, async () => {
        const r = await request(`${ROOT}/search?${new URLSearchParams({ category: "games", type: "games", q: query })}`, scopedSignal);
        if (!Array.isArray(r.data) || r.data.length > 500) throw error("INVALID_SEARCH");
        return r.data;
      });
      found = [...new Map(rows.flatMap(row => {
        const platforms = parsePlatforms(row.subtitle), url = pageUrl(row.url);
        if (!url || !catalog.titleRank(title, row.label) || !platforms.length || !platinumLookup && !platforms.includes(platform)) return [];
        return [[url, { url, platform: platforms.includes(platform) ? platform : platforms[0], label: row.label }]];
      })).values()];
      await inspect(found, true);
      if (verified.length) break;
    }
    if (!verified.length) throw failures[0] || error("NOT_FOUND");
    // Equal candidates with different trophy partitions must reach the existing fallback.
    const variants = verified.map(v => ({ ...v, ...groups.mapAwards(schemaAchievements, v.english.items),
      items: v.english.items, candidate: { title: v.label, baseUrl: v.url, rank: catalog.titleRank(title, v.label) },
      groups: v.english.sections.slice(1).map(g => ({ achievementIds: g.awardIds })),
      matches: v.comparison.matches, pairMatches: v.comparison.pairMatches,
      grouped: v.english.sections.slice(1).reduce((n, g) => n + g.awardIds.length, 0), sourcePlatform: v.platform, sourceUrl: v.url }));
    let best;
    try {
      best = platinumLookup ? await selectPlatinumCatalogResult(variants, { schemaAchievements, logger, deadline, source: "pocketpsn",
        hashImage: url => cached(`image:${url}`, force, async () => {
          const response = await request(url, scopedSignal, undefined, "arraybuffer"), bytes = Buffer.from(response.data || []);
          return /^image\//i.test(response.headers?.["content-type"] || "") && bytes.length && bytes.length <= 4 * 1024 * 1024
            ? createHash("sha256").update(bytes).digest("hex") : null;
        }) }) : groups.selectResult(variants, [platform]);
    } catch (e) {
      if (scopedSignal.aborted) throw e;
      if (["POCKETPSN_ACCESS", "POCKETPSN_COOLDOWN"].includes(e.code)) throw e;
      throw error("AMBIGUOUS");
    }
    const tied = variants.filter(v => v.matches === best.matches && v.pairMatches === best.pairMatches);
    const platinum = v => v.english.items.filter(x => x.trophyType === "platinum");
    if (!platinumLookup && tied.length > 1 && tied.some(v => signature(platinum(v).map(x => ({ ...x, awardId: "platinum" }))) !==
        signature(platinum(best).map(x => ({ ...x, awardId: "platinum" }))) || platinum(v)[0]?.icon_url !== platinum(best)[0]?.icon_url)) throw error("AMBIGUOUS");
    const items = best.english.items.map(row => ({ ...row, titles: { english: row.title }, descriptions: { english: row.description } }));
    const requested = [...new Set(["english", ...(platinumLookup && !platinum(best).length ? [] : langKeys)])], translations = { version: 2, requested, available: ["english"], loaded: ["english"],
      failed: [], unavailable: [], sources: { english: "pocketpsn" }, checkedAt: now() };
    translations.available = Object.keys(LANGUAGES).filter(lang => best.page.languages.includes(LANGUAGES[lang]));
    for (const lang of requested) {
      if (lang === "english") continue;
      if (!LANGUAGES[lang] || !translations.available.includes(lang)) { translations.unavailable.push(lang); continue; }
      try {
        const translated = await list(best.page, LANGUAGES[lang], scopedSignal, force);
        if (!compatible(best.english, translated) || signature(best.english.items) === signature(translated.items)) throw error("TRANSLATION", "Missing or mismatched translation");
        const byId = new Map(translated.items.map(row => [row.awardId, row]));
        for (const row of items) { const value = byId.get(row.awardId); row.titles[lang] = value.title; row.descriptions[lang] = value.description; }
        translations.loaded.push(lang); translations.sources[lang] = "pocketpsn";
      } catch (e) { if (signal?.aborted) throw e; translations.failed.push(lang); }
    }
    const sections = best.english.sections.slice(1);
    const result = { source: "pocketpsn", baseUrl: best.url, sourcePlatform: best.platform, gameTitle: best.label, items, incomplete,
      ...(platinumLookup ? { platinumSearchComplete: !incomplete, noPlatinum: !platinum(best).length } : {}),
      platinumLanguages: translations, sourceIdentity: { version: 1, gameId: best.page.id, npCommunicationId: best.page.npwr, sourceUrl: best.url, sourcePlatform: best.platform },
      candidates: [{ source: "pocketpsn", gameTitle: best.label, candidate: { title: best.label, baseUrl: best.url, rank: 2 },
        items: best.english.items, groups: sections, comparison: best.comparison, sourceIdentity: { gameId: best.page.id, npCommunicationId: best.page.npwr } }] };
    logger?.info?.("pocketpsn:selected", { title, platform: best.platform, sourceUrl: result.baseUrl, matches: best.comparison.matches,
      languages: translations.loaded, unavailable: translations.unavailable, failed: translations.failed });
    return result;
  }
  return { load };
}
module.exports = { LANGUAGES, PLATFORMS, normalizePlatform, parsePlatforms, pageUrl, imageUrl, parseList, compatible, createSource };
