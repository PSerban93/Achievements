"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const larp = require("./larp-achievements");
const { writeJsonAtomicSync } = require("./atomic-json-store");
const pending = new Map();
let queue = Promise.resolve();
const normalized = value => String(value || "").normalize("NFKD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const binding = config => JSON.stringify([config.platform, config.appid, config.config_path, config.save_path, config.pc_port_mod_sha256]);
const schemaIdentity = rows => digest(rows.map(row => [row.name, row.displayName?.russian, row.description?.russian]));
const isPlatinum = row => /^(?:p|platinum)$/i.test(String(row?.trophyType || ""));
function externalPlatinum(presentation) {
  if (presentation.sourcePlatform !== "ps5" || presentation.source === "pocketpsn" ||
      !require("./exophase-catalog").validatedAwardsUrl(presentation.baseUrl, "ps5")) return null;
  const candidates = (presentation.items || []).filter(isPlatinum);
  const distinct = new Map(candidates.map(item => [digest([item.titles, item.descriptions, item.icon_url || ""]), item]));
  if (distinct.size !== 1) return null;
  const item = [...distinct.values()][0];
  return item.titles?.english?.trim() && item.descriptions?.english?.trim() ? item : null;
}
function nativePlatinumMapped(row, metadata) {
  return row?.name === require("./larp-native-achievements").PLATINUM_ID && isPlatinum(row) &&
    metadata?.platinum && row.larp_platinum?.sourceUrl === metadata.sourceUrl &&
    row.larp_platinum?.awardId === (metadata.platinum.awardId || "");
}
function readVerifiedMetadata(directory, schema) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(directory, "larp-enrichment.json"), "utf8"));
    return data.version === 1 && data.sourcePlatform === "ps5" &&
      require("./exophase-catalog").validatedAwardsUrl(data.sourceUrl, "ps5") &&
      data.schemaHash === schemaIdentity(schema) && data.matched >= 3 && data.matched / schema.length >= 0.7 ? data : null;
  } catch { return null; }
}
function localPresentation(file, config, schema) {
  // Share verified presentation only. Save paths, progress and configs remain
  // independent even when two runners play the same achievement set.
  for (const entry of fs.readdirSync(path.dirname(file), { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json") || path.resolve(path.dirname(file), entry.name) === path.resolve(file)) continue;
    try {
      const donor = JSON.parse(fs.readFileSync(path.join(path.dirname(file), entry.name), "utf8"));
      if (!larp.isConfig(donor) || donor.appid !== config.appid || !donor.config_path || donor.config_path === config.config_path) continue;
      const rows = JSON.parse(fs.readFileSync(path.join(donor.config_path, "achievements.json"), "utf8"));
      const metadata = readVerifiedMetadata(donor.config_path, rows);
      if (!metadata || Date.now() - Date.parse(metadata.checkedAt) > 7 * 86400000 || !Number.isFinite(Date.parse(metadata.checkedAt))) continue;
      const items = rows.filter(row => !isPlatinum(row)).map(row => ({ localId: row.name, titles: row.displayName, descriptions: row.description,
        rarityPct: row.rarityPct, raritySource: row.raritySource, raritySourcePlatform: row.raritySourcePlatform,
        trophyType: row.trophyType,
        localIcon: row.icon && path.resolve(donor.config_path, row.icon),
        awardId: metadata.mappings?.find(mapping => mapping.id === row.name)?.awardId }));
      const matches = mapItems(schema, items);
      const required = schema.filter(row => !/^(?:p|platinum)$/i.test(String(row.trophyType || "")));
      if (matches.size !== required.length || [...matches].some(([id, row]) => row.localId !== id ||
          !Number.isFinite(row.rarityPct) || row.raritySourcePlatform !== "ps5")) continue;
      if (metadata.platinum) {
        const row = rows.find(row => nativePlatinumMapped(row, metadata));
        items.push({ ...metadata.platinum, ...(row?.larp_artwork_source === "exophase" && row.larp_artwork_url === metadata.platinum.icon_url
          ? { localIcon: path.resolve(donor.config_path, row.icon) } : {}) });
      }
      // Older caches contain only the base list. They cannot satisfy the new
      // native Platinum enrichment; allow the verified page lookup to upgrade them.
      if (require("./larp-native-achievements").native(config) && !externalPlatinum({ items,
          sourcePlatform: "ps5", source: "exophase", baseUrl: metadata.sourceUrl })) continue;
      return { items, baseUrl: metadata.sourceUrl, sourcePlatform: "ps5", gameTitle: config.displayName,
        source: "exophase", cached: true, checkedAt: metadata.checkedAt };
    } catch {}
  }
  return null;
}
function unique(rows, key) {
  const map = new Map(); for (const row of rows) { const k = key(row); if (k) map.set(k, map.has(k) ? null : row); } return map;
}
function mapItems(schema, items) {
  // Match the mod's original Russian definitions. English seed text, images
  // and external row order must never establish the local achievement ID.
  items = items.filter(row => !isPlatinum(row));
  schema = schema.filter(row => !isPlatinum(row));
  const result = new Map(), used = new Set();
  for (const rule of ["pair", "title", "description"]) {
    // A changed title may use its unique full condition only after the rest
    // of the list independently establishes this game's identity.
    if (rule === "description" && (result.size < Math.min(3, schema.length) || result.size / schema.length < 0.7)) break;
    const key = (name, description) => {
      const title = normalized(name), condition = normalized(description);
      if (rule === "description") return condition.length >= 16 && condition.split(" ").length >= 3 ? condition : "";
      return title ? rule === "pair" ? condition ? `${title}|${condition}` : "" : title : "";
    };
    const local = unique(schema, row => key(row.displayName?.russian, row.description?.russian));
    const remote = unique(items, row => key(row.titles?.russian, row.descriptions?.russian));
    for (const [k, row] of local) {
      const item = remote.get(k);
      if (!row || !item || result.has(row.name) || used.has(item)) continue;
      result.set(row.name, item); used.add(item);
    }
  }
  return result;
}
async function enrich(file, { languages = ["english"], fetchMetadata, logger, force = false, isCancelled = () => false } = {}) {
  const original = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!larp.isConfig(original)) return { success: false, code: "platform-unsupported" };
  const schemaFile = path.join(original.config_path, "achievements.json");
  const schema = JSON.parse(fs.readFileSync(schemaFile, "utf8")), hash = schemaIdentity(schema);
  const previousMetadata = readVerifiedMetadata(original.config_path, schema);
  const requested = [...new Set(["english", "russian", ...languages])];
  const externalPack = original.pc_port_mod_format === "sumonoir" && (original.pc_port_external_pack === true ||
    [original.pc_port_mod_file && path.join(path.dirname(original.pc_port_mod_file), "achievements", "list.tsv"),
      original.save_path && path.join(path.dirname(original.save_path), "pack", "list.tsv")].some(file => file && fs.existsSync(file)));
  const bundled = !force && !fetchMetadata && !externalPack ? require("./larp-achievements-presentation").presentation() : null;
  if (isCancelled()) return { success: false, code: "cancelled" };
  if (bundled && require("./larp-achievements-presentation").isComplete(schema, original)) {
    logger?.info?.("larp:enrichment:bundled", { configName: original.name, revision: bundled.revision });
    return { success: true, updated: false, matched: bundled.items.filter(row => !isPlatinum(row)).length, fetchedCount: bundled.items.length,
      sourceUrl: bundled.baseUrl, cached: true, bundled: true, presentation: bundled };
  }
  const applyLanguages = (rows, matches) => {
    for (const row of rows) {
      const item = matches.get(row.name); if (!item) continue;
      for (const lang of fetched?.bundled ? Object.keys(item.titles || {}) : requested) {
        if (lang === "russian") continue;
        if (externalPack && row.displayName[lang] && row.description[lang]) continue;
        const title = item.titles?.[lang], description = item.descriptions?.[lang];
        if (typeof title !== "string" || !title.trim() || typeof description !== "string" || !description.trim()) continue;
        if (lang !== "english" && title === item.titles?.english && description === item.descriptions?.english) continue;
        row.displayName[lang] = title; row.description[lang] = description;
      }
    }
  };
  let fetched, mapped;
  if (isCancelled()) return { success: false, code: "cancelled" };
  try {
    fetched = bundled || (!force ? localPresentation(file, original, schema) : null);
    const fetcher = !fetched && (fetchMetadata || require("./exophase-presentation-client").loadPlatinum);
    fetched ||= await fetcher({ title: original.displayName, platform: "ps5", schemaAchievements: schema,
      referenceLanguage: "russian", strictAwardIdentity: true, langKeys: requested, logger, preferPocket: false,
      force, includePlatinumLanguages: require("./larp-native-achievements").native(original),
      htmlCandidates: [previousMetadata?.sourceUrl].filter(Boolean) });
    if (fetched.sourcePlatform && fetched.sourcePlatform !== "ps5") return { success: false, code: "source-platform-mismatch" };
    mapped = mapItems(schema, fetched.items || []);
    if (mapped.size < 3 || mapped.size / schema.length < 0.7) {
      logger?.info?.("larp:enrichment:unverified", { platform: "ps5", matched: mapped.size, total: schema.length });
      return { success: false, code: "not-found" };
    }
  } catch (error) {
    logger?.warn?.("larp:enrichment:source-failed", { platform: "ps5", code: error.code, error: error.message });
    return { success: false, code: error.statusCode === 429 ? "rate-limited" : error.statusCode === 403 ? "access-denied" : "not-found" };
  }
  if (isCancelled()) return { success: false, code: "cancelled" };
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  const latest = JSON.parse(fs.readFileSync(schemaFile, "utf8"));
  if (binding(config) !== binding(original) || schemaIdentity(latest) !== hash) return { success: false, code: "superseded" };
  const before = JSON.stringify(latest);
  applyLanguages(latest, mapped);
  // The native runtime owns ID 1000 and its unlock state. Only its presentation
  // comes from the Platinum in the same independently verified PS5 list.
  const platinum = externalPlatinum(fetched), presentationMatches = new Map(mapped);
  if (require("./larp-native-achievements").native(config)) {
    const row = latest.find(row => row.name === require("./larp-native-achievements").PLATINUM_ID && isPlatinum(row));
    if (row && platinum) {
      const sameText = row.larp_platinum && row.displayName?.english === platinum.titles.english &&
        row.description?.english === platinum.descriptions.english;
      row.displayName = sameText ? { ...row.displayName } : {};
      row.description = sameText ? { ...row.description } : {};
      for (const [lang, title] of Object.entries(platinum.titles)) {
        const description = platinum.descriptions?.[lang];
        if (typeof title !== "string" || !title.trim() || typeof description !== "string" || !description.trim()) continue;
        if (lang !== "english" && title === platinum.titles.english && description === platinum.descriptions.english) continue;
        row.displayName[lang] = title; row.description[lang] = description;
      }
      row.larp_platinum = { source: "exophase", sourcePlatform: "ps5", sourceUrl: fetched.baseUrl, awardId: platinum.awardId || "" };
      presentationMatches.set(row.name, platinum);
    }
    // Artwork is optional enrichment after local generation/watch attachment.
    // Only the verified text/ID mapping may select an image for a native row.
    const deadline = Date.now() + 15000;
    const pendingArt = latest.filter(row => presentationMatches.has(row.name) && (row.larp_artwork_source === "fallback" ||
      (fetched.bundled && !fs.existsSync(path.resolve(config.config_path, row.icon || ""))) ||
      (isPlatinum(row) && platinum && (!["exophase", "bundled"].includes(row.larp_artwork_source) || row.larp_artwork_url !== platinum.icon_url))))
      .sort((a, b) => Number(isPlatinum(b)) - Number(isPlatinum(a)));
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(3, pendingArt.length) }, async () => {
      while (cursor < pendingArt.length && !isCancelled() && Date.now() < deadline) {
        const row = pendingArt[cursor++], item = presentationMatches.get(row.name);
        try {
          let data;
          if (item.localIcon) {
            const stat = fs.lstatSync(item.localIcon);
            if (stat.isFile() && !stat.isSymbolicLink() && stat.size <= 8 * 1024 * 1024) data = fs.readFileSync(item.localIcon);
          } else if (item.icon_url) {
            const url = new URL(item.icon_url);
            if (url.protocol !== "https:" || !/^(?:images\.|www\.)?exophase\.com$/i.test(url.hostname)) continue;
            const response = await fetch(url, { signal: AbortSignal.timeout(Math.max(1, Math.min(5000, deadline - Date.now()))), redirect: "error" });
            if (!response.ok || Number(response.headers.get("content-length")) > 8 * 1024 * 1024) continue;
            data = Buffer.from(await response.arrayBuffer());
          }
          if (!data?.length || data.length > 8 * 1024 * 1024 || isCancelled()) continue;
          const icon = `img/${row.name}-${crypto.createHash("sha256").update(data).digest("hex").slice(0, 12)}.png`;
          fs.mkdirSync(path.join(config.config_path, "img"), { recursive: true });
          fs.writeFileSync(path.join(config.config_path, icon), data);
          row.icon = row.icon_gray = icon; row.larp_artwork_source = "exophase";
          if (isPlatinum(row)) row.larp_artwork_url = item.icon_url || "";
        } catch { /* Keep local artwork and retry on a later refresh. */ }
      }
    }));
    // A rename/regeneration during the optional downloads supersedes this job.
    if (isCancelled()) return { success: false, code: "cancelled" };
    const current = JSON.parse(fs.readFileSync(file, "utf8"));
    if (binding(current) !== binding(original) || JSON.stringify(JSON.parse(fs.readFileSync(schemaFile, "utf8"))) !== before) return { success: false, code: "superseded" };
  }
  for (const row of latest) {
    const item = presentationMatches.get(row.name); if (!item) continue;
    if (typeof item.rarityPct === "number" && Number.isFinite(item.rarityPct) && item.rarityPct >= 0 && item.rarityPct <= 100) {
      row.rarityPct = item.rarityPct; row.raritySource = item.raritySource || "exophase-achievement-percentages";
      row.raritySourcePlatform = "ps5"; row.raritySourceUrl = fetched.baseUrl;
    }
  }
  const updated = before !== JSON.stringify(latest);
  if (updated) writeJsonAtomicSync(schemaFile, latest, { backup: true });
  // A partial response must not erase a previously verified Platinum or its
  // translations. It remains reusable only with the same verified source page.
  const platinumRow = latest.find(row => nativePlatinumMapped(row, { sourceUrl: fetched.baseUrl, platinum }));
  const cachedPlatinum = platinum ? { trophyType: "platinum", awardId: platinum.awardId || "",
    titles: platinumRow?.displayName || platinum.titles, descriptions: platinumRow?.description || platinum.descriptions,
    icon_url: platinum.icon_url || "", rarityPct: platinum.rarityPct, raritySource: platinum.raritySource }
    : previousMetadata?.sourceUrl === fetched.baseUrl ? previousMetadata.platinum : null;
  writeJsonAtomicSync(path.join(config.config_path, "larp-enrichment.json"), {
    version: 1, schemaHash: schemaIdentity(latest), sourceUrl: fetched.baseUrl, sourcePlatform: "ps5",
    matched: mapped.size, checkedAt: fetched.cached ? fetched.checkedAt : new Date().toISOString(),
    translationSources: [{ sourceUrl: fetched.baseUrl, sourcePlatform: "ps5" }],
    mappings: [...mapped].map(([id, item]) => ({ id, awardId: item.awardId || "" })),
    ...(cachedPlatinum ? { platinum: cachedPlatinum } : {}),
  }, { backup: true });
  logger?.info?.("larp:enrichment:ready", { configName: config.name, matched: mapped.size, updated, sourceUrl: fetched.baseUrl });
  return { success: true, updated, matched: mapped.size, fetchedCount: fetched.items.length,
    sourceUrl: fetched.baseUrl, cached: fetched.cached === true, bundled: fetched.bundled === true, presentation: fetched };
}
function enqueue(file, options = {}) {
  const key = path.resolve(file); if (pending.has(key)) return pending.get(key);
  const job = queue.catch(() => {}).then(() => enrich(key, options)).finally(() => { if (pending.get(key) === job) pending.delete(key); });
  pending.set(key, job); queue = job; return job;
}
module.exports = { enqueue, enrich, mapItems, readVerifiedMetadata, schemaIdentity, nativePlatinumMapped };
