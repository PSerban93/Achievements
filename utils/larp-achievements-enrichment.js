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
function unique(rows, key) {
  const map = new Map(); for (const row of rows) { const k = key(row); if (k) map.set(k, map.has(k) ? null : row); } return map;
}
function mapItems(schema, items) {
  // Match the mod's original Russian definitions. English seed text, images
  // and external row order must never establish the local achievement ID.
  items = items.filter(row => !/^(?:p|platinum)$/i.test(String(row.trophyType || "")));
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
async function enrich(file, { languages = ["english"], fetchMetadata, logger, isCancelled = () => false } = {}) {
  const original = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!larp.isConfig(original)) return { success: false, code: "platform-unsupported" };
  const schemaFile = path.join(original.config_path, "achievements.json");
  const schema = JSON.parse(fs.readFileSync(schemaFile, "utf8")), hash = schemaIdentity(schema);
  const requested = [...new Set(["english", "russian", ...languages])];
  const fetcher = fetchMetadata || require("./exophase-presentation-client").loadPlatinum;
  const applyLanguages = (rows, matches) => {
    for (const row of rows) {
      const item = matches.get(row.name); if (!item) continue;
      for (const lang of requested) {
        if (lang === "russian") continue;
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
    fetched = await fetcher({ title: original.displayName, platform: "ps5", schemaAchievements: schema,
      referenceLanguage: "russian", strictAwardIdentity: true, langKeys: requested, logger, preferPocket: false });
    if (fetched.sourcePlatform && fetched.sourcePlatform !== "ps5") return { success: false, code: "source-platform-mismatch" };
    mapped = mapItems(schema, fetched.items || []);
    if (mapped.size < 3 || mapped.size / schema.length < 0.7) {
      logger?.info?.("larp:enrichment:unverified", { platform: "ps5", matched: mapped.size, total: schema.length });
      return { success: false, code: "not-found" };
    }
  } catch (error) {
    logger?.warn?.("larp:enrichment:source-failed", { platform: "ps5", code: error.code, error: error.message });
    return { success: false, code: "not-found" };
  }
  if (isCancelled()) return { success: false, code: "cancelled" };
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  const latest = JSON.parse(fs.readFileSync(schemaFile, "utf8"));
  if (binding(config) !== binding(original) || schemaIdentity(latest) !== hash) return { success: false, code: "superseded" };
  const before = JSON.stringify(latest);
  applyLanguages(latest, mapped);
  for (const row of latest) {
    const item = mapped.get(row.name); if (!item) continue;
    if (typeof item.rarityPct === "number" && Number.isFinite(item.rarityPct) && item.rarityPct >= 0 && item.rarityPct <= 100) {
      row.rarityPct = item.rarityPct; row.raritySource = item.raritySource || "exophase-achievement-percentages";
      row.raritySourcePlatform = "ps5"; row.raritySourceUrl = fetched.baseUrl;
    }
  }
  const updated = before !== JSON.stringify(latest);
  if (updated) writeJsonAtomicSync(schemaFile, latest, { backup: true });
  writeJsonAtomicSync(path.join(config.config_path, "larp-enrichment.json"), {
    version: 1, schemaHash: hash, sourceUrl: fetched.baseUrl, sourcePlatform: "ps5",
    matched: mapped.size, checkedAt: new Date().toISOString(),
    translationSources: [{ sourceUrl: fetched.baseUrl, sourcePlatform: "ps5" }],
    mappings: [...mapped].map(([id, item]) => ({ id, awardId: item.awardId || "" })),
  }, { backup: true });
  logger?.info?.("larp:enrichment:ready", { configName: config.name, matched: mapped.size, updated, sourceUrl: fetched.baseUrl });
  return { success: true, updated, matched: mapped.size };
}
function enqueue(file, options = {}) {
  const key = path.resolve(file); if (pending.has(key)) return pending.get(key);
  const job = queue.catch(() => {}).then(() => enrich(key, options)).finally(() => { if (pending.get(key) === job) pending.delete(key); });
  pending.set(key, job); queue = job; return job;
}
module.exports = { enqueue, enrich, mapItems };
