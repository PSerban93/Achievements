"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const definitions = require("./vendor/larp-achievements/definitions.json");
const root = path.join(__dirname, "vendor", "larp-achievements"), images = new Map();
function image(row) {
  if (!/^img\/\d+\.png$/.test(row.icon || "")) throw new Error("Invalid bundled Larp image path");
  if (!images.has(row.imageSha256)) {
    const data = fs.readFileSync(path.join(root, row.icon));
    if (crypto.createHash("sha256").update(data).digest("hex") !== row.imageSha256) throw new Error(`Bundled Larp image failed verification: ${row.id}`);
    images.set(row.imageSha256, data);
  }
  return images.get(row.imageSha256);
}
function entry(row) {
  return { name: String(row.id), displayName: { ...row.displayName }, description: { ...row.descriptions },
    hidden: row.hidden, gamerscore: row.gamerscore, icon: row.icon, icon_gray: row.icon, image: image(row),
    ...(row.trophyType ? { trophyType: row.trophyType } : {}),
    rarityPct: row.rarityPct, raritySource: row.raritySource, raritySourcePlatform: row.raritySourcePlatform,
    raritySourceUrl: row.raritySourceUrl, larp_artwork_source: "bundled",
    larp_presentation_revision: definitions.presentation.revision,
    ...(row === definitions.platinum ? { larp_artwork_url: row.iconUrl,
      larp_platinum: { source: "exophase", sourcePlatform: "ps5", sourceUrl: definitions.presentation.sourceUrl, awardId: row.awardId } } : {}) };
}
function entries({ native = false } = {}) {
  return [...definitions.achievements, ...(native ? [definitions.platinum] : [])].map(entry);
}
function complete(metadata) {
  const byId = new Map(entries().map(row => [row.name, row]));
  return { ...metadata, bundled: true, entries: metadata.entries.map(row => {
    const local = byId.get(row.name);
    if (!local) throw new Error(`Unsupported Larp achievement ID: ${row.name}`);
    return { ...row, ...local, displayName: { ...row.displayName, ...local.displayName },
      description: { ...row.description, ...local.description } };
  }) };
}
function presentation() {
  const available = definitions.presentation.platinumLanguages;
  const requested = [...require("./achievement-language").ACHIEVEMENT_LANGUAGES];
  return { source: "exophase", sourcePlatform: "ps5", baseUrl: definitions.presentation.sourceUrl,
    gameTitle: definitions.title, bundled: true, revision: definitions.presentation.revision,
    cached: true, checkedAt: definitions.presentation.checkedAt,
    items: [...definitions.achievements, definitions.platinum].map(row => ({
      localId: String(row.id), awardId: row.awardId, titles: { ...row.displayName }, descriptions: { ...row.descriptions },
      trophyType: row.trophyType || "", rarityPct: row.rarityPct, raritySource: row.raritySource, raritySourcePlatform: "ps5",
      localIcon: path.join(root, row.icon), icon_url: row.iconUrl || "" })),
    platinumLanguages: { version: 2, requested, available: [...available], loaded: [...available], failed: [],
      unavailable: requested.filter(lang => !available.includes(lang)), checkedAt: Date.parse(definitions.presentation.platinumCheckedAt),
      sources: Object.fromEntries(available.map(lang => [lang, "exophase"])) } };
}
function copyPlatinumIcon(url, target) {
  if (url !== definitions.platinum.iconUrl) return false;
  fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, image(definitions.platinum)); return true;
}
function isComplete(schema, config) {
  const native = require("./larp-native-achievements").native(config);
  const expected = [...definitions.achievements, ...(native ? [definitions.platinum] : [])];
  const byId = new Map(schema.map(row => [row.name, row]));
  return schema.length === expected.length && byId.size === expected.length && expected.every(item => {
    const row = byId.get(String(item.id));
    return row?.larp_presentation_revision === definitions.presentation.revision && Number.isFinite(row.rarityPct) &&
      Object.keys(item.displayName).every(lang => row.displayName?.[lang]?.trim() && row.description?.[lang]?.trim()) &&
      !!row.icon && fs.existsSync(path.resolve(config.config_path, row.icon)) &&
      (item !== definitions.platinum || row.trophyType === "platinum" && row.larp_platinum?.source === "exophase");
  });
}
module.exports = { entries, complete, presentation, copyPlatinumIcon, isComplete };
