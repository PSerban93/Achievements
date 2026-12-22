"use strict";

const path = require("path");
const contexts = require("./larp-launcher-contexts");
const definitions = require("./vendor/larp-achievements/definitions.json");
const FORMAT = "larp-native-v1", PLATINUM_ID = "1000";
const expected = new Set([...definitions.achievements.map(row => String(row.id)), PLATINUM_ID]);
function native(config) { return config?.achievement_source?.format === FORMAT || config?.pc_port_mod_format === FORMAT; }
function parse(file, previous = {}, options = {}) {
  const historicalIds = [];
  try {
    let rows, sourceFile = file;
    try {
      const doc = JSON.parse(contexts.text(file, options));
      if (doc?.schema !== 1 || typeof doc.title_id !== "string" || doc.title_id.toLowerCase() !== String(options.appid || definitions.titleId).toLowerCase() ||
          !doc.entries || typeof doc.entries !== "object" || Array.isArray(doc.entries)) throw new Error("Invalid Larp native achievement identity or schema");
      rows = Object.entries(doc.entries).map(([id, value]) => ({ id, percent: value?.percent, time: value?.unlocked_at, imported: value?.imported }));
    } catch (error) {
      // Invalid/partially replaced JSON must not silently switch to another save.
      if (error.code !== "ENOENT") throw error;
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
function metadata() {
  // The packaged catalog contains presentation only. Native JSON/TXT still
  // supplies the unlock state, using the same 54 IDs and native Platinum 1000.
  return { entries: require("./larp-achievements-presentation").entries({ native: true }),
    kind: FORMAT, source: definitions.presentation.sourceUrl, sha256: "", native: true, bundled: true };
}
module.exports = { FORMAT, PLATINUM_ID, native, parse, metadata };
