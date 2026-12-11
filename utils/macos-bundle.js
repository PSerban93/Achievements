"use strict";
const fs = require("fs").promises;
const path = require("path");
const { promisify } = require("util");
const run = promisify(require("child_process").execFile);

async function bundleExecutable(bundle, { platform = process.platform } = {}) {
  if (platform !== "darwin" || !/\.app$/i.test(bundle)) return "";
  try {
    const plist = path.join(bundle, "Contents", "Info.plist");
    const stat = await fs.stat(plist);
    if (!stat.isFile() || stat.size > 1024 * 1024) return "";
    const raw = await fs.readFile(plist);
    const value = raw.subarray(0, 8).toString() === "bplist00" ?
      (await run("/usr/bin/plutil", ["-extract", "CFBundleExecutable", "raw", "-o", "-", plist], { timeout: 2000, maxBuffer: 1024 * 1024 })).stdout.trim() :
      /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(raw.toString("utf8"))?.[1]?.replace(/&amp;/g, "&").replace(/&quot;/g, '"').trim();
    if (!value || path.basename(value) !== value || /[\\/\0]/.test(value) || value === "." || value === "..") return "";
    const file = path.join(bundle, "Contents", "MacOS", value);
    if (!(await fs.stat(file)).isFile()) return "";
    return file;
  } catch { return ""; }
}
module.exports = { bundleExecutable };
