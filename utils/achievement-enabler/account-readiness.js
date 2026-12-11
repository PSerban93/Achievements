"use strict";

const fs = require("fs/promises");
const path = require("path");

function defaultAccountFile() {
  return path.win32.join(process.env.SystemDrive || "C:", "steamcmd", "_AchievementEnabler", "dummy_account.txt");
}

function requiresSteamAccount(id) {
  // Match AE_STEAM_SCHEMA in V6.2-V6.4: Steam and Ubisoft require an account.
  return !["ea_origin_emulator", "epic_nemirtingas_epic_emulator", "gog_universelan"].includes(id);
}

async function checkAccountReadiness({ accountFile = defaultAccountFile(), gameFolder, signal } = {}) {
  signal?.throwIfAborted();
  let file = accountFile, handle, buffer;
  // The original entry point migrates this legacy file before reading the
  // central account file. Inspect the same effective input without moving it.
  if (gameFolder) {
    const legacy = path.join(gameFolder, "dummy_account.txt");
    try { await fs.lstat(legacy); file = legacy; }
    catch (error) { if (error.code !== "ENOENT") return { ready: false, status: "unreadable", path: legacy }; }
  }
  const result = status => ({ ready: status === "ready", status, path: file });
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) return result("unreadable");
    handle = await fs.open(file, "r");
    buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    signal?.throwIfAborted();
    const bytes = buffer.subarray(0, bytesRead);
    const content = (bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString("utf16le") : bytes.toString("utf8")).replace(/^\uFEFF/, "");
    const lines = content.split(/\r\n|\n|\r/, 2);
    if (!lines[0]?.trim()) return result("username-missing");
    if (!lines[1]?.trim()) return result("password-missing");
    return result("ready");
  } catch (error) {
    if (signal?.aborted || error.name === "AbortError") throw error;
    return result(error.code === "ENOENT" ? "missing" : "unreadable");
  } finally {
    buffer?.fill(0);
    await handle?.close();
  }
}

module.exports = { checkAccountReadiness, defaultAccountFile, requiresSteamAccount };
