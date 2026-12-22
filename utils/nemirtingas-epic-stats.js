"use strict";

const fs = require("node:fs");
const path = require("node:path");

function isConfig(config) {
  // Epic Official reads the account API, not emulator saves.
  return String(config?.platform || "").trim().toLowerCase() === "epic";
}

function statKey(value) {
  return String(value || "").replace(/[A-Z]/g, ch => ch.toLowerCase());
}

function normalizeThresholds(value) {
  const rows = Array.isArray(value) ? value : value && typeof value === "object"
    ? Object.entries(value).map(([Name, Threshold]) => ({ Name, Threshold })) : [];
  const result = [];
  const seen = new Set();
  for (const row of rows) {
    const Name = row?.Name ?? row?.name;
    const Threshold = row?.Threshold ?? row?.threshold;
    if (typeof Name !== "string" || !Name.trim() || typeof Threshold !== "number" ||
        !Number.isFinite(Threshold) || Threshold < 0 || seen.has(statKey(Name))) return [];
    seen.add(statKey(Name));
    result.push({ Name, Threshold });
  }
  return result;
}

function thresholdsFor(entry) {
  return normalizeThresholds(entry?.StatsThresholds ?? entry?.statThresholds);
}

function saveDirectories(config) {
  if (!isConfig(config) || !config?.save_path) return [];
  let base = String(config.save_path);
  if (["achievements.json", "stats.json"].includes(path.basename(base).toLowerCase())) base = path.dirname(base);
  const id = String(config.appid || "").trim();
  const childId = id && id !== "." && id !== ".." && !/[\\/]/.test(id) ? id : "";
  const isGameDirectory = process.platform === "win32"
    ? path.basename(base).toLowerCase() === childId.toLowerCase() : path.basename(base) === childId;
  return [...new Set([
    ...(childId && !isGameDirectory ? [path.join(base, childId)] : []), base,
  ])];
}

function sourcePaths(config) {
  return saveDirectories(config).flatMap(dir => [path.join(dir, "achievements.json"), path.join(dir, "stats.json")]);
}

function samePath(a, b) {
  const normalize = value => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
  return normalize(a) === normalize(b);
}

function isStatsFile(config, file) {
  return !!file && isConfig(config) && path.basename(file).toLowerCase() === "stats.json" &&
    sourcePaths(config).some(candidate => samePath(candidate, file));
}

function parseStats(value) {
  if (!Array.isArray(value) || !value.length) return null;
  const result = new Map();
  for (const row of value) {
    if (typeof row?.StatId !== "string" || !row.StatId.trim() ||
        typeof row.Value !== "number" || !Number.isFinite(row.Value)) return null;
    const key = statKey(row.StatId);
    if (result.has(key) && result.get(key) !== row.Value) return null;
    result.set(key, row.Value);
  }
  return result;
}

function mergeProgress(snapshot, previous, schema, stats) {
  let result = snapshot;
  for (const entry of Array.isArray(schema) ? schema : []) {
    const id = String(entry?.name || "");
    const thresholds = thresholdsFor(entry);
    if (!id || !thresholds.some(row => row.Threshold > 0)) continue;
    const current = snapshot[id] || previous[id] || { earned: false, earned_time: 0 };
    const known = previous[id];
    let progress;
    let maximum;
    const available = thresholds.every(row => stats.has(statKey(row.Name)));
    if (available) {
      if (thresholds.length === 1) {
        maximum = thresholds[0].Threshold;
        progress = Math.max(0, Math.min(maximum, stats.get(statKey(thresholds[0].Name))));
      } else {
        // All conditions are required. The least complete condition determines
        // the percentage; unrelated counters must never be added together.
        maximum = 100;
        progress = Math.min(...thresholds.map(row => row.Threshold === 0 ? 100 :
          Math.max(0, Math.min(100, stats.get(statKey(row.Name)) / row.Threshold * 100))));
        progress = Math.floor(progress * 100) / 100;
      }
    } else if (Number.isFinite(known?.progress) && Number.isFinite(known?.max_progress)) {
      // Partial/empty writes must not erase the last known progress.
      progress = known.progress;
      maximum = known.max_progress;
    } else continue;
    if (result === snapshot) result = { ...snapshot };
    result[id] = { ...current, progress, max_progress: maximum };
    // Stat values and StartTime/EndTime are not evidence of an unlock.
  }
  return result;
}

function readProgress(config, schema, snapshot, previous, preferredAchievementFile) {
  if (!isConfig(config) || !Array.isArray(schema) || !schema.some(entry => thresholdsFor(entry).length)) return snapshot;
  // Keep the stat and achievement files in the same game save directory.
  const preferred = preferredAchievementFile && fs.existsSync(preferredAchievementFile)
    ? path.dirname(preferredAchievementFile) : null;
  const dirs = preferred ? [preferred] : saveDirectories(config);
  for (const dir of dirs) {
    const file = path.join(dir, "stats.json");
    if (!fs.existsSync(file)) continue;
    try {
      const stats = parseStats(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
      if (!stats) return mergeProgress(snapshot, previous, schema, new Map());
      return mergeProgress(snapshot, previous, schema, stats);
    } catch {
      return mergeProgress(snapshot, previous, schema, new Map());
    }
  }
  return mergeProgress(snapshot, previous, schema, new Map());
}

module.exports = { isConfig, normalizeThresholds, thresholdsFor, saveDirectories, sourcePaths, isStatsFile, parseStats, mergeProgress, readProgress };
