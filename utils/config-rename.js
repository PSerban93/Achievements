"use strict";

const fs = require("fs");
const path = require("path");
const { writeJsonAtomicSync } = require("./atomic-json-store");

function conflict(file) {
  const error = new Error("The config name or its saved progress already exists.");
  error.code = "CONFIG_RENAME_CONFLICT";
  error.path = file;
  return error;
}

function sameEntry(left, right) {
  if (path.resolve(left) === path.resolve(right)) return true;
  if (path.resolve(left).toLowerCase() !== path.resolve(right).toLowerCase()) return false;
  try {
    const a = fs.statSync(left), b = fs.statSync(right);
    return a.dev === b.dev && a.ino === b.ino;
  } catch { return false; }
}

function assertAvailable(oldPath, newPath, resolvedDestination = newPath) {
  if (!fs.statSync(oldPath).isFile()) throw new Error("The original config is missing.");
  for (const candidate of new Set([newPath, resolvedDestination])) {
    if (fs.existsSync(candidate) && !sameEntry(oldPath, candidate)) throw conflict(candidate);
  }
}

// Reserve the new filename exclusively. The old config remains available until
// every cache has been copied successfully, so failed renames can roll back.
function commit({ oldPath, newPath, payload, expectedSource, getCacheMoves = () => [] }) {
  assertAvailable(oldPath, newPath);
  const original = fs.readFileSync(oldPath);
  if (expectedSource !== undefined && !original.equals(Buffer.from(expectedSource))) {
    const error = new Error("The original config changed while it was being edited.");
    error.code = "CONFIG_RENAME_SOURCE_CHANGED";
    throw error;
  }
  const serialized = JSON.stringify(payload, null, 2);
  if (serialized === undefined) throw new TypeError("Invalid config payload.");
  const alias = sameEntry(oldPath, newPath);
  const created = [];
  let updatedAlias = false;
  let committed = false;
  let moves = [];
  try {
    if (alias) {
      writeJsonAtomicSync(newPath, payload);
      updatedAlias = true;
    } else {
      let fd;
      try {
        fd = fs.openSync(newPath, "wx");
        created.push(newPath);
        fs.writeFileSync(fd, serialized, "utf8");
        fs.fsyncSync(fd);
      } catch (error) {
        if (error.code === "EEXIST") throw conflict(newPath);
        throw error;
      } finally { if (fd !== undefined) fs.closeSync(fd); }
    }
    const destinations = new Map();
    for (const move of getCacheMoves()) {
      if (!move?.oldPath || !move.newPath || !fs.existsSync(move.oldPath) || sameEntry(move.oldPath, move.newPath)) continue;
      const key = process.platform === "win32" ? path.resolve(move.newPath).toLowerCase() : path.resolve(move.newPath);
      if (destinations.has(key)) {
        if (!sameEntry(destinations.get(key).oldPath, move.oldPath)) throw conflict(move.newPath);
        continue;
      }
      if (fs.existsSync(move.newPath)) throw conflict(move.newPath);
      destinations.set(key, move);
    }
    moves = [...destinations.values()];
    for (const move of moves) {
      try { fs.copyFileSync(move.oldPath, move.newPath, fs.constants.COPYFILE_EXCL); }
      catch (error) { if (error.code === "EEXIST") throw conflict(move.newPath); throw error; }
      created.push(move.newPath);
    }
    if (!alias) fs.unlinkSync(oldPath);
    committed = true;
  } finally {
    if (!committed) {
      for (const file of created.reverse()) {
        try { fs.unlinkSync(file); } catch {}
      }
      if (updatedAlias) writeJsonAtomicSync(oldPath, JSON.parse(original.toString("utf8")));
    }
  }
  const cleanupWarnings = [];
  for (const move of moves) {
    try { fs.unlinkSync(move.oldPath); }
    catch (error) { cleanupWarnings.push({ path: move.oldPath, error: error.message }); }
  }
  return { cleanupWarnings };
}

module.exports = { assertAvailable, commit, sameEntry };
