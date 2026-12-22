"use strict";
const fs = require("fs"), path = require("path"), { fileURLToPath } = require("url");
const cache = new Map(), MAX_CACHE = 2048;
const local = value => String(value || "").replace(/[\\/]/g, path.sep);
function fromUrl(value) { try { return /^file:/i.test(value) ? fileURLToPath(value) : local(value); } catch { return ""; } }
function candidates(configPath, reference, options = {}) {
  if (!reference || !configPath && !path.isAbsolute(fromUrl(reference))) return [];
  if (!configPath) return [path.resolve(fromUrl(reference))];
  const rel = fromUrl(reference), root = path.resolve(configPath || "."), base = path.basename(rel);
  const locked = options.state === "locked" || options.state !== "unlocked" && /(?:^|[\\/])locked[\\/]/i.test(String(reference));
  const normalized = (path.isAbsolute(rel) ? path.relative(root, rel) : rel).replace(/\\/g, "/");
  const modern = /^(?:steam_settings\/)?ach_images\//i.test(normalized);
  const legacy = ["achievement_images", "steam_settings/achievement_images", "img", "steam_settings/img", "images", "steam_settings/images"];
  const newer = locked ? ["ach_images/locked", "steam_settings/ach_images/locked"] : ["ach_images", "steam_settings/ach_images"];
  const other = locked ? options.icon : options.iconGray;
  const separateSameName = other && String(other) !== String(reference) && path.basename(local(other)) === base;
  const exact = path.isAbsolute(rel) ? rel : path.resolve(root, rel);
  const roots = modern ? [...newer, ...legacy] : [...legacy, ...newer];
  const declared = roots.filter(dir => normalized.toLowerCase().startsWith(`${dir.toLowerCase()}/`)).sort((a, b) => b.length - a.length)[0];
  if (declared) roots.splice(0, 0, ...roots.splice(roots.indexOf(declared), 1));
  const otherExact = other && (path.isAbsolute(fromUrl(other)) ? fromUrl(other) : path.resolve(root, fromUrl(other)));
  const result = roots.map(dir => path.join(root, local(dir), base))
    .filter(file => !separateSameName || file !== otherExact || file === exact)
    .filter(file => !separateSameName || !modern || !legacy.some(dir => file === path.join(root, local(dir), base)) || file === exact);
  result.push(exact);
  return [...new Set(result)];
}
function resolveInfo(configPath, reference, options = {}) {
  const root = path.resolve(configPath || ".");
  const excluded = new Set((Array.isArray(options.exclude) ? options.exclude.slice(0, 16) : []).map(fromUrl).filter(Boolean));
  const key = JSON.stringify([root, reference, options.state, options.icon, options.iconGray, [...excluded]]);
  const saved = cache.get(key);
  const inspect = file => {
    if (!file || excluded.has(file)) return null;
    try { const stat = fs.statSync(file); return stat.isFile() ? { path: file, stamp: `${stat.mtimeMs}-${stat.size}` } : null; } catch { return null; }
  };
  if (saved) {
    const result = inspect(saved.file);
    if (result) { cache.delete(key); cache.set(key, saved); return result; }
    cache.delete(key);
  }
  for (const file of candidates(configPath, reference, options)) {
    const result = inspect(file);
    if (!result) continue;
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, { root, file });
    return result;
  }
  return inspect(options.fallback);
}
function invalidate(configPath) {
  if (!configPath) return cache.clear();
  const root = path.resolve(configPath);
  for (const [key, value] of cache) if (value.root === root) cache.delete(key);
}
module.exports = { candidates, resolveInfo, resolve: (root, reference, options) => resolveInfo(root, reference, options)?.path || "", invalidate };
