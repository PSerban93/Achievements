"use strict";
const fs = require("fs");
const path = require("path");

function getSchemaParsePlatform(platform = process.platform, arch = process.arch) {
  if (platform === "win32") return { supported: true, platform, arch, archiveName: "schema_parse.zip", executableName: "generate_emu_config.exe", format: "zip" };
  if (platform === "linux" && arch === "x64") return { supported: true, platform, arch, archiveName: "schema_parse_linux.tar.gz", executableName: "generate_emu_config", format: "tar.gz" };
  if (platform === "darwin" && ["x64", "arm64"].includes(arch)) return { supported: true, platform, arch, archiveName: `schema_parse_macos_${arch}.tar.gz`, executableName: "generate_emu_config", format: "tar.gz" };
  return { supported: false, platform, arch, reason: "platform-runtime-unavailable" };
}

function resolveRuntimeExecutable(runtimeDir, spec = getSchemaParsePlatform()) {
  if (!String(runtimeDir || "").trim()) throw new Error("schema_parse runtime directory is required");
  if (!spec.supported) throw Object.assign(new Error(`Schema Parse runtime is unavailable for ${spec.platform}/${spec.arch}`), { code: "SCHEMA_PARSE_PLATFORM_UNAVAILABLE" });
  const root = path.resolve(runtimeDir), candidate = path.join(root, spec.executableName);
  let realRoot, real;
  try { realRoot = fs.realpathSync(root); real = fs.realpathSync(candidate); }
  catch (cause) { throw Object.assign(new Error(`schema_parse executable is unavailable: ${candidate}`, { cause }), { code: cause.code || "SCHEMA_PARSE_EXECUTABLE_UNAVAILABLE" }); }
  const relative = path.relative(realRoot, real);
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative) ||
      (spec.platform === "win32" ? path.basename(real).toLowerCase() !== spec.executableName : path.basename(real) !== spec.executableName)) throw new Error("schema_parse executable resolved outside its runtime");
  if (!fs.statSync(real).isFile()) throw new Error("schema_parse executable path is not a file");
  if (spec.platform === "linux") {
    const header = Buffer.alloc(20); let file;
    try { file = fs.openSync(real, "r"); if (fs.readSync(file, header, 0, header.length, 0) !== header.length) throw new Error("Schema Parse Linux executable is truncated"); }
    finally { if (file !== undefined) fs.closeSync(file); }
    if (!header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) || header[4] !== 2 || header[5] !== 1 || header.readUInt16LE(18) !== 62) throw new Error("Schema Parse requires the Linux x64 ELF executable");
    fs.accessSync(real, fs.constants.X_OK);
  }
  if (spec.platform === "darwin") {
    require("./macos-native").verifyMachO(real, spec.arch);
    fs.accessSync(real, fs.constants.X_OK);
  }
  return real;
}
module.exports = { getSchemaParsePlatform, resolveRuntimeExecutable };
