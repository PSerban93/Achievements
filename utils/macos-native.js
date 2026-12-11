"use strict";
const fs = require("fs"), path = require("path");

// Thin binaries deliberately avoid accidentally shipping an Intel dependency
// inside an arm64 runtime. Each macOS package has its own native resources.
function verifyMachO(file, arch = process.arch) {
  const bytes = Buffer.alloc(12);
  const fd = fs.openSync(file, "r");
  try { if (fs.readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) throw Error("Truncated macOS executable"); }
  finally { fs.closeSync(fd); }
  const cpu = arch === "arm64" ? 0x0100000c : arch === "x64" ? 0x01000007 : 0;
  if (!cpu || bytes.readUInt32LE(0) !== 0xfeedfacf || bytes.readUInt32LE(4) !== cpu)
    throw Error(`Expected a macOS ${arch} Mach-O executable: ${path.basename(file)}`);
  return file;
}
function helperPath(name, { resourcesPath = process.resourcesPath || "", appDir = __dirname } = {}) {
  if (!/^[a-z0-9-]+$/.test(name)) throw Error("Invalid macOS helper name");
  const candidates = [path.join(resourcesPath, "macos-native", name),
    path.join(appDir.replace(/app\.asar(?=[\\/]|$)/, "app.asar.unpacked"), "vendor", "macos-native", process.arch, name),
    path.join(appDir.replace(/app\.asar(?=[\\/]|$)/, "app.asar.unpacked"), "vendor", "macos-native", name)];
  for (const file of candidates) {
    try { verifyMachO(file); fs.accessSync(file, fs.constants.X_OK); return file; } catch {}
  }
  return "";
}
module.exports = { verifyMachO, helperPath };
