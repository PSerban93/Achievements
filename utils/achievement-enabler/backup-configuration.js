"use strict";

const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

function hasLocation(bytes) {
  const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString("utf16le") : bytes.toString("utf8");
  return text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/).some(line => line.trim() && !line.startsWith(";"));
}

function configurationLine(folder, env) {
  // Upstream reads FOR /F with delayed expansion enabled. An ASCII environment
  // reference survives any console code page, including Unicode profile names.
  for (const name of ["APPDATA", "LOCALAPPDATA", "USERPROFILE"]) {
    if (!env[name]) continue;
    const relative = path.relative(env[name], folder);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;
    if (!/[^\x20-\x7e]|["!^%]/.test(relative)) return `!${name}!${relative ? path.sep + relative : ""}\r\n`;
  }
  if (/[^\x20-\x7e]|["!^%]/.test(folder)) throw new Error("Cannot automatically configure this backup path for CMD. Set a dedicated backup folder in backup_folder.cfg, then try again.");
  return folder + "\r\n";
}

async function prepareBackupConfiguration({ configFile, folder, signal, env = process.env }) {
  signal?.throwIfAborted();
  const existing = await fs.readFile(configFile).catch(error => { if (error.code !== "ENOENT") throw error; return null; });
  if (existing && hasLocation(existing)) return { status: "preserved", configFile };
  if (existing && (await fs.lstat(configFile)).isSymbolicLink()) throw new Error("The empty backup configuration must not be a link.");
  const content = configurationLine(folder, env);
  await fs.mkdir(folder, { recursive: true });
  const stat = await fs.lstat(folder);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("The script backup folder must be a separate regular directory.");
  await fs.mkdir(path.dirname(configFile), { recursive: true });
  signal?.throwIfAborted();
  if (!existing) {
    // Publish a complete file without replacing another session's setting.
    const temporary = `${configFile}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, content, { encoding: "utf8", flag: "wx" });
      signal?.throwIfAborted();
      try { await fs.link(temporary, configFile); }
      catch (error) {
        if (error.code === "EEXIST") return await prepareBackupConfiguration({ configFile, folder, signal, env });
        throw error;
      }
      return { status: "configured", configFile, folder };
    } finally { await fs.unlink(temporary).catch(error => { if (error.code !== "ENOENT") throw error; }); }
  }
  let handle;
  try {
    handle = await fs.open(configFile, "r+");
    const current = await handle.stat();
    const buffer = Buffer.alloc(current.size);
    if (buffer.length) await handle.read(buffer, 0, buffer.length, 0);
    if (hasLocation(buffer)) return { status: "preserved", configFile };
    signal?.throwIfAborted();
    await handle.writeFile(content, "utf8");
    await handle.truncate(Buffer.byteLength(content));
    return { status: "configured", configFile, folder };
  } finally { await handle?.close(); }
}

module.exports = { prepareBackupConfiguration };
