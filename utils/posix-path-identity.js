"use strict";
const fs = require("fs"), path = require("path");

// Prefix checks run inside process polling. Bound both filesystem lookups and
// cache lifetime so symlink aliases match without retaining moved targets.
function createPathIdentity({ io = fs, now = Date.now, ttlMs = 1000, missingTtlMs = 200, maxEntries = 512 } = {}) {
  const cache = new Map();
  function canonicalPath(value) {
    if (typeof value !== "string" || !value || !path.isAbsolute(value)) return null;
    const file = path.resolve(value), time = now(), old = cache.get(file);
    if (old && time >= old.at && time - old.at < (old.real ? ttlMs : missingTtlMs)) return old.real;
    let real = null;
    try { real = path.resolve(io.realpathSync(file)); } catch {}
    cache.delete(file); cache.set(file, { real, at: time });
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
    return real;
  }
  function samePath(left, right) {
    if (typeof left !== "string" || typeof right !== "string" || !path.isAbsolute(left) || !path.isAbsolute(right)) return false;
    if (path.resolve(left) === path.resolve(right)) return true;
    const a = canonicalPath(left), b = canonicalPath(right);
    return !!a && !!b && a === b;
  }
  return { canonicalPath, samePath };
}
module.exports = { createPathIdentity, ...createPathIdentity() };
