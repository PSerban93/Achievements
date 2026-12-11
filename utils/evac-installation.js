"use strict";

// Shared collection contract only. Xbox and PS4 identity/progress readers stay
// in their own adapters; neither platform is inferred from a neighbouring save.
const fs = require("fs");
const path = require("path");
const { allowed, child, literalPath } = require("./x360-recomp-cogbox");
const { readStateText } = require("./x360-recomp-state");
const token = value => typeof value === "string" && /^[a-z0-9_-]{1,64}$/i.test(value) && !["__proto__", "constructor", "prototype"].includes(value);
function samePath(left, right) {
  if (typeof left !== "string" || !left || typeof right !== "string" || !right) return false;
  const a = path.resolve(left), b = path.resolve(right);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}
function scopeHash(value) {
  const absolute = path.resolve(value);
  return require("crypto").createHash("sha256").update(process.platform === "win32" ? absolute.toLowerCase() : absolute).digest("hex").slice(0, 16);
}
function inside(root, file) {
  if (!root || !file) return false;
  const relative = path.relative(root, file);
  return !relative || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
function local(root, relative, blocked) {
  if (typeof relative !== "string" || !relative || /[\x00\r\n:]/.test(relative) || /^[\\/]/.test(relative) || relative.split(/[\\/]/).some(part => part === ".." || part === ".")) throw new Error("Invalid EVAC catalogue path");
  let file = root;
  for (const part of relative.split(/[\\/]/)) file = child(file, part);
  if (!inside(root, file) || !allowed(file, blocked)) throw new Error("Excluded or linked EVAC catalogue path");
  return file;
}
function context(root, options = {}) {
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return null; }
  const entry = entries.find(entry => entry.name.toLowerCase() === "evac pc label.exe" && entry.isFile() && !entry.isSymbolicLink());
  if (!entry) return null;
  const launcher = path.join(root, entry.name), sourceCatalogue = child(child(root, "games"), "catalogue.json"), release = child(root, "release.json");
  const isPeFile = options.isPeFile || (file => require("./ps4-recomp-executables").executableFile(root, file));
  if (!allowed(launcher, options.isBlocked) || !isPeFile(launcher)) return null;
  const sourceExists = fs.existsSync(sourceCatalogue), releaseExists = fs.existsSync(release);
  const runtimes = child(child(root, "runtime"), "games");
  let hasRuntimes = false;
  try { hasRuntimes = allowed(runtimes, options.isBlocked) && fs.lstatSync(runtimes).isDirectory(); } catch {}
  if (!sourceExists && !releaseExists && !hasRuntimes) return null;
  const kind = releaseExists || !sourceExists ? "release" : "source", catalogue = kind === "release" ? release : sourceCatalogue;
  // A recognised but damaged package still owns its directories. Validation
  // below reports the problem instead of sending Xbox IDs to PC-store lookup.
  return { root, launcher, catalogue, kind, sourceCatalogue, release };
}
function readDocument(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) throw new Error("Invalid or oversized EVAC package metadata");
  return JSON.parse(readStateText(file));
}
function readCatalogue(found, options = {}) {
  if (!allowed(found.catalogue, options.isBlocked)) throw new Error("Excluded or linked EVAC package metadata");
  if (!fs.existsSync(found.catalogue)) throw new Error("EVAC package metadata missing; restore release.json or the source catalogue");
  const data = readDocument(found.catalogue);
  if (found.kind !== "release") {
    if (data.format !== 1 || data.runtimeContract !== 1 || !Array.isArray(data.games) || data.games.length > 128) throw new Error("Unsupported EVAC game catalogue");
    return data;
  }
  if (![1, 2, 3].includes(data.format) || !Array.isArray(data.games) || data.games.length > 128 || data.games.some(id => !token(id)) ||
      new Set(data.games).size !== data.games.length || !Array.isArray(data.files) || data.files.length > 32768) throw new Error("Unsupported EVAC release.json contract");
  const games = [];
  for (const id of data.games) {
    const candidates = data.files.filter(file => file?.role === "runtime" && typeof file.path === "string" &&
      ["xbox360", "ps4", "ps2"].some(backend => file.path === `runtime/${backend}/${id}.exe`));
    if (candidates.length > 1) throw new Error(`Ambiguous EVAC runtime backend: ${id}`);
    if (!candidates.length) throw new Error(`EVAC release has no runtime identity: ${id}`);
    const executable = candidates[0].path, backend = executable.split("/")[1];
    games.push({ id, name: id, backend, integrated: true, comingSoon: false, executable,
      dataDirectory: `game-data/${id}`, runtimeManifest: `runtime/games/${id}/runtime-manifest.ini`, releaseEntry: true });
  }
  return { format: 1, runtimeContract: 1, games };
}
function runtimeManifest(found, entry, options = {}) {
  if (!entry.releaseEntry) return "";
  const file = local(found.root, entry.runtimeManifest, options.isBlocked), values = readIni(file);
  if (values["runtime.contract"] !== "1" || values["runtime.game"] !== entry.id ||
      !/^[a-f0-9]{64}$/i.test(values[`files.${entry.executable.toLowerCase()}`] || "")) throw new Error(`Missing or incompatible EVAC runtime manifest: ${entry.id}`);
  return file;
}
function readIni(file) {
  if (!fs.existsSync(file)) return Object.create(null);
  const text = readStateText(file);
  if (Buffer.byteLength(text, "utf8") > 1024 * 1024 || text.includes("\0")) throw new Error("Invalid or oversized EVAC config.ini");
  const values = Object.create(null); let section = "";
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim();
    if (!value || value.startsWith(";")) continue;
    const heading = /^\[([^\[\]=]+)\]$/.exec(value);
    if (heading) { section = heading[1].trim().toLowerCase(); continue; }
    const at = value.indexOf("=");
    if (!section || at < 1 || !value.slice(0, at).trim()) throw new Error("Invalid EVAC config.ini entry");
    const key = `${section}.${value.slice(0, at).trim().toLowerCase()}`;
    if (Object.hasOwn(values, key)) throw new Error("Duplicate EVAC config.ini entry");
    values[key] = value.slice(at + 1).trim();
  }
  if (values["collection.config_version"] !== undefined && values["collection.config_version"] !== "1") throw new Error("Unsupported EVAC config version");
  return values;
}
module.exports = { token, samePath, scopeHash, inside, local, context, readCatalogue, runtimeManifest, readDocument, readIni, allowed, child, literalPath };
