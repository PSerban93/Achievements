"use strict";
const fs = require("fs");
const path = require("path");

// Both providers currently persist unlocks in a uint64 bitfield. Resource rows
// are ordinal IDs, not a fixed release-specific count. Never wrap bits >= 64.
const MAX_ACHIEVEMENTS = 64;
const schemaCounts = new Map();

function validateCount(count, provider) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_ACHIEVEMENTS) {
    throw new Error(
      `${provider} achievement count ${count} is incompatible with its 64-bit unlock state (supported: 1–64).`,
    );
  }
  return count;
}

function parseAchievementRows(text, filePath, provider) {
  const rows = [];
  for (const [index, raw] of String(text || "").split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const separator = line.indexOf("|");
    if (separator <= 0 || !line.slice(0, separator).trim()) {
      throw new Error(
        `Invalid ${provider} achievement text at ${path.basename(filePath)}:${index + 1}`,
      );
    }
    rows.push({
      displayName: line.slice(0, separator).trim(),
      description: line.slice(separator + 1).trim(),
    });
  }
  validateCount(rows.length, provider);
  return rows;
}

function snapshotCount(config, previous, prefix, legacyCount) {
  if (typeof config === "number") return validateCount(config, prefix);
  const file = config?.config_path
    ? path.join(config.config_path, "achievements.json")
    : "";
  if (file) {
    try {
      const stat = fs.statSync(file);
      const signature = [stat.size, stat.mtimeMs, stat.ino].join(":");
      const cached = schemaCounts.get(file);
      if (cached?.signature === signature && cached.prefix === prefix) {
        return cached.count;
      }
      const rows = JSON.parse(fs.readFileSync(file, "utf8"));
      if (
        !Array.isArray(rows) ||
        !rows.every((row, index) => row?.name === `${prefix}_${index}`)
      ) {
        throw new Error(`Invalid ${prefix} ordinal schema`);
      }
      const count = validateCount(rows.length, prefix);
      if (schemaCounts.size >= 128) {
        schemaCounts.delete(schemaCounts.keys().next().value);
      }
      schemaCounts.set(file, { signature, prefix, count });
      return count;
    } catch (error) {
      if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
    }
  }
  if (config?.achievement_source?.achievement_count !== undefined) {
    return validateCount(config.achievement_source.achievement_count, prefix);
  }
  let count = legacyCount;
  for (const name of Object.keys(previous || {})) {
    if (!name.startsWith(prefix + "_")) continue;
    const id = name.slice(prefix.length + 1);
    if (/^\d+$/.test(id) && Number(id) < MAX_ACHIEVEMENTS) {
      count = Math.max(count, Number(id) + 1);
    }
  }
  return validateCount(count, prefix);
}

module.exports = { parseAchievementRows, snapshotCount, validateCount };
