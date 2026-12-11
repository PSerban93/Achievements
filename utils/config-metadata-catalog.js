"use strict";
const fs = require("fs"), path = require("path");

// Metadata only. Config actions and achievement readers retain their own paths.
function createConfigMetadataCatalog({ directory, read, lookupId = row => row.appid, onDrop = () => {} }) {
  const records = new Map();
  let language = "", snapshot = null, checkedAt = 0, byId = new Map();
  function invalidate(names) {
    if (Array.isArray(names) && names.length) for (const name of names) { records.delete(String(name)); onDrop(String(name)); }
    else { for (const name of records.keys()) onDrop(name); records.clear(); }
    snapshot = null; checkedAt = 0;
  }
  function list(nextLanguage, maxAgeMs = 0) {
    if (language !== nextLanguage) { invalidate(); language = nextLanguage; }
    if (snapshot && maxAgeMs > 0 && Date.now() - checkedAt < maxAgeMs) return snapshot;
    const files = fs.readdirSync(directory).filter(file => file.endsWith(".json"));
    const keep = new Set(), rows = [];
    for (const file of files) {
      const name = path.basename(file, ".json"); keep.add(name);
      let stat;
      try { stat = fs.statSync(path.join(directory, file)); } catch { continue; }
      const stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
      let record = records.get(name);
      if (!record || record.stamp !== stamp) {
        const row = read(file, stat);
        record = { stamp, row, id: String(lookupId(row) || "") }; records.set(name, record);
      }
      rows.push(record.row);
    }
    for (const name of records.keys()) if (!keep.has(name)) { records.delete(name); onDrop(name); }
    byId = new Map();
    for (const record of records.values()) { if (!byId.has(record.id)) byId.set(record.id, []); byId.get(record.id).push(record.row); }
    snapshot = rows; checkedAt = Date.now(); return rows;
  }
  function find(appid, nextLanguage, platform = "") {
    list(nextLanguage, 1000);
    return (byId.get(String(appid)) || []).filter(row => !platform || row.platform === platform);
  }
  function updateArtwork(payload) {
    const updates = require("./artwork-update");
    if (updates.type(payload) === "hero") return;
    for (const [name, record] of records) {
      const config = { name, appid: record.id, platform: record.row.platform, imagePlatform: record.row.imagePlatform,
        custom_cover_path: record.row.custom_cover_path, custom_header_path: record.row.custom_header_path };
      if (!updates.matches(config, payload)) continue;
      if (!payload?.image) { records.delete(name); onDrop(name); snapshot = null; continue; }
      const patch = updates.metadataPatch(config, payload);
      if (patch) Object.assign(record.row, patch);
    }
  }
  return { list, find, invalidate, updateArtwork };
}
module.exports = { createConfigMetadataCatalog };
