"use strict";

const fs = require("fs");
const path = require("path");
const { integrationPlatform } = require("./config-platform-groups");
const PLATFORMS = new Set(["kytyps5", "shadps4", "ps4recomp"]);
const numberId = value => /^(?:0|[1-9]\d{0,8})$/.test(String(value ?? "")) ? String(value) : null;
const canonicalId = value => /^\d{1,9}$/.test(String(value ?? "")) ? String(Number(value)) : null;
function titles(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([language, title]) =>
    /^[a-z]{2,20}$/.test(language) && typeof title === "string" && title.trim() && title.length <= 1000)
    .map(([language, title]) => [language, title.trim()]));
}
const title = value => value.english || Object.values(value)[0] || "";
function ps5GroupTitles(set, gid) {
  const result = {};
  for (const [rawId, value] of Object.entries(set.groups || {})) {
    if (canonicalId(rawId) !== gid) continue;
    for (const [language, name] of Object.entries(titles(value))) {
      if (result[language] && result[language] !== name) return null;
      result[language] = name;
    }
  }
  return result;
}

// Trophy IDs and Platinum pid remain untouched. Invalid/conflicting optional
// group metadata leaves a trophy ungrouped instead of breaking the import.
function attachPs4Groups(entries, documents, languageFor) {
  const groups = new Map(), membership = new Map();
  const cheerio = require("cheerio");
  for (const document of documents) {
    if (/<!DOCTYPE|<!ENTITY/i.test(document.text)) continue;
    const language = languageFor(document.name) || "english";
    const $ = cheerio.load(document.text, { xmlMode: true });
    $("trophyconf > group").each((_, element) => {
      const node = $(element), id = canonicalId(node.attr("id"));
      const name = node.children("name").first().text().trim();
      if (id === null || !name || name.length > 1000) return;
      if (!groups.has(id)) groups.set(id, {});
      // US English precedes other regional variants in both native parsers.
      groups.get(id)[language] ||= name;
    });
    $("trophyconf > trophy").each((_, element) => {
      const node = $(element), id = canonicalId(node.attr("id")), gid = canonicalId(node.attr("gid"));
      if (id === null || gid === null) return;
      membership.set(id, membership.has(id) && membership.get(id) !== gid ? null : gid);
    });
  }
  return entries.map(entry => {
    const gid = membership.get(canonicalId(entry.name ?? entry.id));
    return { ...entry, psn_groups_version: 1,
      psn_group_id: typeof gid === "string" ? gid : null,
      psn_group_titles: typeof gid === "string" ? groups.get(gid) || {} : {} };
  });
}
function scope(config) {
  const platform = integrationPlatform(config);
  if (platform === "kytyps5") return {
    platform, appid: String(config.appid),
    sets: (config.kytyps5_trophy_sets || []).map(set => ({ serviceLabel: set.serviceLabel,
      npCommId: set.npCommId || "", groups: set.groups || {}, titles: set.titles || {} })),
  };
  if (platform === "shadps4") return { platform, appid: String(config.appid),
    npcommid: config.shadps4_npcommid || "", source: config.shadps4_schema_path || config.trophy_path || "" };
  return { platform, appid: String(config.appid), npcommid: config.ps4_recomp_npcommid || "",
    set: config.ps4_recomp_trophy_set ?? null, port: config.ps4_recomp_port || "",
    game: config.ps4_recomp_game || "", installRoot: config.ps4_recomp_install_root || "",
    gameRoot: config.ps4_recomp_game_root || "", metadataFile: config.ps4_recomp_metadata_file || "" };
}
function fingerprintData(config, schema) {
  return [scope(config), schema.map(entry => [entry.name, entry.psn_groups_version,
    entry.psn_group_id, entry.psn_group_titles, entry.kytyps5_service_label,
    entry.kytyps5_trophy_id, entry.kytyps5_group_id])];
}
function build(config, schema) {
  const platform = integrationPlatform(config), groups = new Map(), used = new Set();
  const sets = new Map(), duplicateSets = new Set();
  for (const set of config.kytyps5_trophy_sets || []) {
    const label = numberId(set.serviceLabel);
    if (label === null) continue;
    if (sets.has(label)) duplicateSets.add(label);
    sets.set(label, set);
  }
  const labels = schema.map(entry => Number(entry.kytyps5_service_label)).filter(Number.isInteger);
  const primary = labels.length ? Math.min(...labels) : 0;
  for (const entry of schema) {
    if (typeof entry?.name !== "string" || used.has(entry.name)) throw new Error("duplicate-native-trophy-id");
    used.add(entry.name);
    let gid, label = "0", names = {}, setTitles = {}, setId = "";
    if (platform === "kytyps5") {
      label = numberId(entry.kytyps5_service_label);
      // PS5 retail packages use zero-padded group IDs (e.g. "0001").
      // Missing groupId denotes the default group, not a DLC association.
      gid = entry.kytyps5_group_id == null ? "0" : canonicalId(entry.kytyps5_group_id);
      const trophyId = numberId(entry.kytyps5_trophy_id), set = sets.get(label);
      if (label === null || Number(label) > 99 || gid === null || trophyId === null || !set || duplicateSets.has(label) ||
          entry.name !== (label === "0" ? trophyId : `s${label}_${trophyId}`)) continue;
      names = ps5GroupTitles(set, gid);
      if (names === null) continue;
      setTitles = titles(set.titles); setId = String(set.npCommId || "");
      if (gid === "0" && Number(label) === primary) continue;
      if (gid === "0" && !Object.keys(names).length) names = setTitles;
    } else {
      gid = numberId(entry.psn_group_id);
      if (entry.psn_groups_version !== 1 || gid === null || gid === "0") continue;
      names = titles(entry.psn_group_titles);
      setId = config.shadps4_npcommid || config.ps4_recomp_npcommid || "";
      label = String(config.ps4_recomp_trophy_set ?? "0");
    }
    const key = `psn:${label}:${setId}:${gid}`;
    if (!groups.has(key)) groups.set(key, { key, type: "trophy-group", groupId: gid,
      serviceLabel: label, title: title(names) || `#${gid}`, titles: names,
      setTitles, setTitle: title(setTitles), showSetTitle: platform === "kytyps5" && Number(label) !== primary,
      achievementIds: [] });
    const group = groups.get(key);
    // A title disagreement within a PS4 group is not silently resolved by row order.
    for (const [language, name] of Object.entries(names)) {
      if (group.titles[language] && group.titles[language] !== name) throw new Error("conflicting-native-group-title");
      group.titles[language] = name;
    }
    group.title = title(group.titles) || `#${gid}`;
    group.achievementIds.push(entry.name);
  }
  const mapped = new Set([...groups.values()].flatMap(group => group.achievementIds));
  return { groups: [...groups.values()], ungrouped: schema.filter(entry => !mapped.has(entry.name)).map(entry => entry.name),
    unmatched: 0, conflicts: 0 };
}
function hasEmbedded(config, schema) {
  return integrationPlatform(config) === "kytyps5" || schema.every(entry => entry.psn_groups_version === 1);
}
function verifyNativeSchema(config, schema, incoming, npcommid) {
  const expected = config.shadps4_npcommid || config.ps4_recomp_npcommid || "";
  if (expected && expected.toUpperCase() !== String(npcommid || "").toUpperCase()) throw new Error("native-trophy-set-mismatch");
  const native = new Map(incoming.map(entry => [String(entry.name), entry]));
  if (native.size !== incoming.length || native.size !== schema.length || schema.some(entry =>
    !native.has(entry.name) || native.get(entry.name).trophyType !== entry.trophyType)) throw new Error("native-trophy-schema-mismatch");
  if (!expected && schema.some(entry => {
    const previous = entry.displayName, next = native.get(entry.name).displayName;
    const text = value => String(value || "").normalize("NFKC").trim();
    if (typeof previous === "string") return text(previous) !== text(next?.english);
    return !Object.entries(previous || {}).some(([language, value]) => text(value) && text(value) === text(next?.[language]));
  })) throw new Error("native-trophy-title-mismatch");
}
async function loadSource(config, schema) {
  const platform = integrationPlatform(config);
  let entries, npcommid;
  if (platform === "shadps4") {
    const root = config.shadps4_schema_path || config.trophy_path;
    if (!root) throw new Error("native-trophy-source-missing");
    const parser = require("./shadps4-trophy"), parsed = parser.parsePs4TrophySetDir(root);
    entries = parser.buildSchemaFromPs4(parsed); npcommid = parsed.npcommid;
  } else {
    if (!config.ps4_recomp_install_root) throw new Error("native-trophy-source-missing");
    // Use the existing collection resolver. A trophy slot must never be
    // guessed from another subgame or another collection edition.
    const metadata = await require("./ps4-recomp-trophies").metadata({
      port: config.ps4_recomp_port, game: config.ps4_recomp_game,
      title: config.displayName || config.name, installRoot: config.ps4_recomp_install_root,
      gameRoot: config.ps4_recomp_game_root, trophySet: config.ps4_recomp_trophy_set ?? 0,
      metadataFile: config.ps4_recomp_metadata_file,
    });
    entries = metadata.entries; npcommid = metadata.npcommid || metadata.groupNpCommId;
    if (metadata.npcommid && metadata.groupNpCommId && metadata.npcommid.toUpperCase() !== metadata.groupNpCommId.toUpperCase()) {
      throw new Error("native-trophy-set-mismatch");
    }
    if (config.ps4_recomp_trophy_set != null && Number(metadata.trophySet) !== Number(config.ps4_recomp_trophy_set)) {
      throw new Error("native-trophy-slot-mismatch");
    }
  }
  verifyNativeSchema(config, schema, entries, npcommid);
  if (!entries.every(entry => entry.psn_groups_version === 1)) throw new Error("native-groups-unavailable");
  return build(config, entries);
}
async function load(config, schema, { force = false, signal } = {}) {
  if (integrationPlatform(config) === "kytyps5" || !force && hasEmbedded(config, schema)) return build(config, schema);
  if (signal?.aborted) throw new Error("native-groups-cancelled");
  // Old configs/manual refresh may need TRP decryption. Keep that bounded work
  // off Electron's main thread, using only the existing native metadata parser.
  const { Worker } = require("worker_threads");
  const bundled = path.join(__dirname, "psn-achievement-groups-worker.js");
  const unpacked = bundled.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
  return new Promise((resolve, reject) => {
    const worker = new Worker(fs.existsSync(unpacked) ? unpacked : bundled, { workerData: { config, schema },
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 } });
    let done = false;
    const finish = (error, data) => {
      if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener("abort", abort);
      worker.terminate().catch(() => {});
      if (error) reject(error); else resolve(data);
    };
    const abort = () => finish(new Error("native-groups-cancelled"));
    const timer = setTimeout(() => finish(new Error("native-groups-timeout")), 20000);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    worker.once("message", message => finish(message.error ? new Error(message.error) : null, message.data));
    worker.once("error", error => finish(error));
    worker.once("exit", code => { if (!done) finish(new Error(`native-groups-worker-exit:${code}`)); });
  });
}
module.exports = { PLATFORMS, attachPs4Groups, build, load, loadSource, fingerprintData, hasEmbedded };
