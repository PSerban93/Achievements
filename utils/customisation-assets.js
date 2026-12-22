"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Resolve deletion targets from the catalogue, never from a renderer-supplied path.
function localChild(root, target, directory = false) {
  try {
    root = path.resolve(root);
    target = path.resolve(target);
    if (path.dirname(target) !== root) return false;
    const rootStat = fs.lstatSync(root), stat = fs.lstatSync(target);
    return rootStat.isDirectory() && !rootStat.isSymbolicLink() && !stat.isSymbolicLink() &&
      (directory ? stat.isDirectory() : stat.isFile()) &&
      path.dirname(fs.realpathSync(target)) === fs.realpathSync(root);
  } catch { return false; }
}

function listTargets({ themes = [], themesRoot, nativeRoots = [], bundledRoots = [], san = [], sanRoot }) {
  const result = [];
  for (const theme of themes) {
    if (theme.canDelete && localChild(themesRoot, theme.filePath))
      result.push({ kind: "theme", id: theme.id, label: theme.name, filePath: theme.filePath, root: themesRoot });
  }
  const seen = new Set();
  for (const root of nativeRoots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      const id = entry.name, key = id.toLowerCase(), target = path.join(root, id);
      if (seen.has(key) || !entry.isDirectory() || id.startsWith(".") ||
          !localChild(root, target, true) || !fs.existsSync(path.join(target, "index.html"))) continue;
      seen.add(key);
      if (bundledRoots.some(folder => fs.existsSync(path.join(folder, id)))) continue;
      result.push({ kind: "native", id, label: id, filePath: target, root });
    }
  }
  for (const preset of san) {
    if (preset.source !== "default" && localChild(sanRoot, preset.filePath))
      result.push({ kind: "san", id: preset.id, label: preset.label, filePath: preset.filePath, root: sanRoot });
  }
  return result;
}

function preferencePatch(prefs, asset) {
  const patch = {};
  if (asset.kind === "theme") {
    if (String(prefs.appTheme || "").toLowerCase() === asset.id) patch.appTheme = "dracula";
    return patch;
  }
  const profiles = ["", "rare", "platinum", "xenia", "x360recomp", "ps3recomp", "ps4recomp", "rpcs3", "shadps4", "kytyps5"];
  for (const profile of profiles) {
    const nativeKey = profile ? `${profile}Preset` : "preset";
    const sanKey = profile ? `${profile}SanPreset` : "sanPreset";
    const soundKey = profile ? `${profile}SanSound` : "sanSound";
    if (asset.kind === "native" && prefs[nativeKey] === asset.id) patch[nativeKey] = "default";
    if (asset.kind === "san" && prefs[sanKey] === asset.id) {
      patch[sanKey] = "";
      patch[soundKey] = "";
      if (!profile) patch.useSanPreset = false;
    }
  }
  if (prefs.progressPreset === `${asset.kind}:${asset.id}`) patch.progressPreset = "";
  if (Array.isArray(prefs.presetSelectorFavorites)) {
    const remaining = prefs.presetSelectorFavorites.filter(key => key !== `${asset.kind}:${asset.id}`);
    if (remaining.length !== prefs.presetSelectorFavorites.length) patch.presetSelectorFavorites = remaining;
  }
  return patch;
}

module.exports = { localChild, listTargets, preferencePatch };
