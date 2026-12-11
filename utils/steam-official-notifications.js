"use strict";

const MAX_UNLOCK_AGE_MS = 24 * 60 * 60 * 1000;

function isHistoricalUnlock(entry, now = Date.now()) {
  if (entry?.earned !== true && entry?.earned !== 1) return false;
  const raw = entry.earned_time;
  if (typeof raw !== "number" && typeof raw !== "string") return false;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return false;
  // Steam appcache stores Unix seconds; cached/manual states may use milliseconds.
  // Normalize only for comparison, preserving the original stored timestamp.
  const milliseconds = value < 10_000_000_000 ? value * 1000 : value;
  return Number.isFinite(now) && now - milliseconds > MAX_UNLOCK_AGE_MS;
}

function isHistoricalCompletion(snapshot, requiredNames, now = Date.now()) {
  return Array.isArray(requiredNames) && requiredNames.length > 0 &&
    requiredNames.every(name => isHistoricalUnlock(snapshot?.[name], now));
}

module.exports = { MAX_UNLOCK_AGE_MS, isHistoricalUnlock, isHistoricalCompletion };
