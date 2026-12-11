"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const AdmZip = require("adm-zip");
const model = require("./san-sounds");

// Only remove an old generated copy when its exact bytes still match an
// archived sound. Edited files, unrelated files and active legacy choices stay.
function migrate({ folder, presets, preferences, save, names, log = () => {} }) {
  if (preferences.sanSoundPreferencesVersion === 1) return preferences;
  const managed = new Map();
  const root = path.resolve(folder);
  for (const preset of presets) {
    let zip;
    for (const [index, sound] of preset.sounds.entries()) {
      for (const name of names(preset, sound, index)) {
        const file = path.resolve(root, name);
        if (path.dirname(file) !== root || !fs.existsSync(file)) continue;
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== sound.size) continue;
        try {
          zip ||= new AdmZip(preset.filePath);
          const entry = zip.getEntries().find(e => e.entryName.replace(/\\/g, "/") === sound.entryName);
          if (!entry) continue;
          const digest = data => crypto.createHash("sha256").update(data).digest("hex");
          if (digest(fs.readFileSync(file)) === digest(entry.getData())) managed.set(name, { preset: preset.id, value: sound.value });
        } catch (error) { log("san-sounds:migration-file-failed", { name, error: error.message }); }
      }
    }
  }
  const patch = { sanSoundPreferencesVersion: 1 };
  for (const profile of model.profiles) {
    const pk = model.presetKey(profile), sk = model.soundKey(profile), rk = model.regularKey(profile);
    const preset = presets.find(item => item.id === preferences[pk]);
    if (!preset || Object.prototype.hasOwnProperty.call(preferences, sk)) continue;
    const regular = preferences[rk];
    const previous = managed.get(regular);
    const selected = model.select(previous?.value || regular, preset.id, preset.sounds);
    if (selected) { patch[sk] = selected; patch[rk] = "mute"; }
  }
  const updated = save(patch);
  const kept = new Set();
  const visited = new WeakSet();
  function retainReferences(value) {
    if (typeof value === "string") { if (managed.has(value)) kept.add(value); return; }
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    Object.values(value).forEach(retainReferences);
  }
  retainReferences(updated);
  let removed = 0;
  for (const name of managed.keys()) {
    if (kept.has(name)) continue;
    try { fs.unlinkSync(path.join(root, name)); removed++; }
    catch (error) { log("san-sounds:migration-cleanup-failed", { name, error: error.message }); }
  }
  log("san-sounds:migrated", { removed, profiles: model.profiles.filter(profile => patch[model.soundKey(profile)]) });
  return updated;
}
module.exports = { migrate };
