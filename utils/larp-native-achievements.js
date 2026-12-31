"use strict";

const path = require("path");
const contexts = require("./larp-launcher-contexts");
const definitions = require("./vendor/larp-achievements/definitions.json");
const FORMAT = "larp-native-v1", WINGVIN_FORMAT = "wingvin-v1", PLATINUM_ID = "1000";
const expected = new Set([...definitions.achievements.map(row => String(row.id)), PLATINUM_ID]);
const formatOf = config => config?.achievement_source?.format || config?.pc_port_mod_format;
function wingvin(config) { return formatOf(config) === WINGVIN_FORMAT; }
function native(config) { return [FORMAT, WINGVIN_FORMAT].includes(formatOf(config)); }
// WingVIn keeps every launcher profile in one file. It uses the title's own
// achievement IDs, so the packaged presentation applies unchanged.
function wingvinRows(doc, profile) {
  if (!doc?.profiles || typeof doc.profiles !== "object" || Array.isArray(doc.profiles)) throw new Error("Invalid WingVIn achievement state");
  const entries = Object.hasOwn(doc.profiles, profile) ? doc.profiles[profile]?.entries : {}; // Nothing earned with this profile yet.
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) throw new Error("Invalid WingVIn achievement profile");
  return Object.entries(entries).map(([id, value]) => {
    if (typeof value?.unlocked !== "boolean") throw new Error("Invalid WingVIn achievement record");
    return { id, percent: value.unlocked ? 100 : Math.min(99, value.progress), time: value.unlocked_at, imported: false };
  });
}
function parse(file, previous = {}, options = {}) {
  const historicalIds = [];
  try {
    let rows, sourceFile = file;
    try {
      const doc = JSON.parse(contexts.text(file, options));
      if (options.format === WINGVIN_FORMAT) rows = wingvinRows(doc, options.profile || "default");
      else if (doc?.schema !== 1 || typeof doc.title_id !== "string" || doc.title_id.toLowerCase() !== String(options.appid || definitions.titleId).toLowerCase() ||
          !doc.entries || typeof doc.entries !== "object" || Array.isArray(doc.entries)) throw new Error("Invalid Larp native achievement identity or schema");
      rows ||= Object.entries(doc.entries).map(([id, value]) => ({ id, percent: value?.percent, time: value?.unlocked_at, imported: value?.imported }));
    } catch (error) {
      // Invalid/partially replaced JSON must not silently switch to another save.
      if (error.code !== "ENOENT" || options.format === WINGVIN_FORMAT) throw error;
      sourceFile = path.join(path.dirname(file), "achievements.txt");
      const seen = new Set();
      rows = contexts.text(sourceFile, options).split(/\r?\n/).filter(line => line.trim()).map(line => {
        const match = /^(\d+)\t(\d+)\s*$/.exec(line);
        if (!match || seen.has(match[1])) throw new Error("Invalid Larp native TXT progress");
        seen.add(match[1]); return { id: match[1], percent: Number(match[2]), time: null, imported: false };
      });
      if (!rows.length) throw new Error("Empty Larp native TXT progress; preserving previous progress");
    }
    const snapshot = { ...previous };
    for (const row of rows) {
      if (!expected.has(row.id) || !Number.isInteger(row.percent) || row.percent < 0 || row.percent > 100 ||
          row.time != null && (!Number.isSafeInteger(row.time) || row.time < 0 || row.time > 8640000000000) ||
          row.imported != null && typeof row.imported !== "boolean") throw new Error("Invalid Larp native achievement record");
      const old = previous[row.id] || {}, earned = old.earned === true || old.earned === 1 || row.percent === 100;
      const nativeTime = row.time > 0 ? row.time * 1000 : 0;
      snapshot[row.id] = { ...old, earned, earned_time: earned ? old.earned_time || nativeTime || (row.imported ? 0 : options.observedTime || Date.now()) : 0,
        progress: Math.max(Number(old.progress) || 0, row.percent), max_progress: 100 };
      if (row.imported === true && !old.earned) historicalIds.push(row.id);
    }
    for (const id of expected) snapshot[id] ||= { earned: false, earned_time: 0, progress: 0, max_progress: 100 };
    return { valid: true, snapshot, sourceFile, historicalIds };
  } catch (error) { return { valid: false, missing: error.code === "ENOENT", snapshot: previous, error: error.message }; }
}
function metadata(format = FORMAT) {
  // The packaged catalog contains presentation only. Native JSON/TXT still
  // supplies the unlock state, using the same 54 IDs and native Platinum 1000.
  return { entries: require("./larp-achievements-presentation").entries({ native: true }),
    kind: format, source: definitions.presentation.sourceUrl, sha256: "", native: true, bundled: true };
}
module.exports = { FORMAT, WINGVIN_FORMAT, PLATINUM_ID, native, wingvin, parse, metadata };
