"use strict";
const fs = require("fs/promises"), path = require("path"), icons = require("./achievement-icon-resolver");
const { writeJsonAtomic } = require("./atomic-json-store");
const inside = (root, file) => { const rel = path.relative(root, file); return !rel || !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`); };
async function stat(file) { try { return await fs.lstat(file); } catch (error) { if (error.code === "ENOENT") return null; throw error; } }
function relativeImage(reference) {
  if (typeof reference !== "string" || reference.length > 32768 || /[\0\r\n:]/.test(reference) || /^[\\/]/.test(reference)) return "";
  const parts = reference.split(/[\\/]/);
  return parts.some(part => !part || part === "." || part === "..") ? "" : parts.join(path.sep);
}
async function importSchemaImages(source, destination, achievements, options = {}) {
  source = path.resolve(source); destination = path.resolve(destination);
  if (source === destination || inside(source, destination)) throw new Error("Schema import destination overlaps generator output");
  await fs.mkdir(destination, { recursive: true });
  const schemaFile = path.join(destination, "achievements.json");
  const original = await fs.readFile(schemaFile).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  let previous = []; try { previous = JSON.parse(original); } catch {}
  const old = new Map((Array.isArray(previous) ? previous : []).map(row => [String(row.name), row]));
  const temporary = await fs.mkdtemp(path.join(destination, ".schema-images-"));
  const incoming = path.join(temporary, "incoming"), backup = path.join(temporary, "previous");
  const warnings = [], touched = new Set(), moved = [];
  let entries = 0, bytes = 0, committed = false;
  const check = () => options.signal?.throwIfAborted();
  async function copyTree(from, to) {
    check(); const info = await stat(from); if (!info) return;
    if (info.isSymbolicLink() || ++entries > 10000) throw new Error("Linked or oversized schema image tree");
    if (info.isDirectory()) {
      await fs.mkdir(to, { recursive: true });
      for (const name of await fs.readdir(from)) await copyTree(path.join(from, name), path.join(to, name));
    } else if (info.isFile()) {
      if (info.size > 64 * 1024 * 1024 || (bytes += info.size) > 512 * 1024 * 1024) throw new Error("Schema image data exceeds its limit");
      await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(from, to);
    }
  }
  async function stageTop(name) {
    if (touched.has(name)) return;
    if (!name || name.startsWith(".") || /[\\/]/.test(name) || name.toLowerCase() === "achievements.json") throw new Error("Invalid image directory");
    await copyTree(path.join(destination, name), path.join(incoming, name)); touched.add(name);
  }
  try {
    for (const name of ["img", "ach_images", "achievement_images", "images"]) {
      if (!(await stat(path.join(source, name)))) continue;
      await stageTop(name); await copyTree(path.join(source, name), path.join(incoming, name));
    }
    for (const row of achievements) for (const [field, state] of [["icon", "unlocked"], ["icon_gray", "locked"]]) {
      check(); const reference = row[field] || (field === "icon_gray" ? row.icongray : "");
      const relative = relativeImage(reference);
      if (!relative) { if (reference) warnings.push({ name: row.name, field, reason: "non-local-image-reference" }); continue; }
      const sourceFile = path.join(source, relative), target = path.join(incoming, relative);
      if (!inside(source, sourceFile)) continue;
      for (let ancestor = path.dirname(sourceFile); ancestor !== source; ancestor = path.dirname(ancestor)) {
        if ((await stat(ancestor))?.isSymbolicLink()) throw new Error("Linked schema image path");
      }
      if (await stat(sourceFile)) { await stageTop(relative.split(path.sep)[0]); await copyTree(sourceFile, target); }
      if (await stat(target)) continue;
      const prior = old.get(String(row.name));
      const retained = prior && icons.resolve(destination, prior[field] || prior.icongray, { state, icon: prior.icon, iconGray: prior.icon_gray || prior.icongray });
      if (retained) {
        await stageTop(relative.split(path.sep)[0]); await copyTree(retained, target);
        warnings.push({ name: row.name, field, reason: "retained-previous-image" });
      } else warnings.push({ name: row.name, field, reason: "image-missing" });
    }
    check();
    const current = await fs.readFile(schemaFile).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (original === null ? current !== null : !current?.equals(original)) throw Object.assign(new Error("Schema changed during image import"), { code: "SCHEMA_IMPORT_SUPERSEDED" });
    await fs.mkdir(backup, { recursive: true });
    for (const name of touched) {
      if (!(await stat(path.join(incoming, name)))) continue;
      check(); const target = path.join(destination, name), saved = path.join(backup, name);
      const present = await stat(target);
      if (present?.isSymbolicLink()) throw new Error("Linked schema image destination");
      if (present) await fs.rename(target, saved);
      const entry = { target, saved, hadOriginal: !!present, promoted: false }; moved.push(entry);
      await fs.rename(path.join(incoming, name), target); entry.promoted = true;
    }
    check(); await writeJsonAtomic(schemaFile, achievements); committed = true;
    icons.invalidate(destination);
    return { warnings: warnings.slice(0, 100), filesCopied: entries, bytesCopied: bytes };
  } finally {
    if (!committed) for (const entry of moved.reverse()) {
      if (entry.promoted) await fs.rm(entry.target, { recursive: true, force: true });
      if (entry.hadOriginal) await fs.rename(entry.saved, entry.target);
    }
    // Both temporary and promoted targets are confined to this schema root.
    if (inside(destination, temporary) && path.basename(temporary).startsWith(".schema-images-")) {
      await fs.rm(temporary, { recursive: true, force: true }).catch(error => options.onCleanupError?.(error));
    }
  }
}
module.exports = { importSchemaImages, relativeImage };
