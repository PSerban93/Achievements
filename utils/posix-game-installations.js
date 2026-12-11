"use strict";
const path = require("path");
const os = require("os");
const fs = require("fs").promises;
const { steamLibraries } = require("./platform-source-contexts");
const { samePath } = require("./posix-path-identity");

async function read(file) { try { const stat = await fs.stat(file); return stat.size <= 4 * 1024 * 1024 ? await fs.readFile(file, "utf8") : ""; } catch { return ""; } }
async function discoverInstallations({ platform = process.platform, env = process.env, home = os.homedir(), signal, diagnostics } = {}) {
  const rows = [];
  for (const library of await steamLibraries({ platform, env, home })) {
    const steamapps = path.join(library, "steamapps");
    for (const name of await fs.readdir(steamapps).catch(() => [])) {
      signal?.throwIfAborted();
      const match = /^appmanifest_(\d+)\.acf$/.exec(name);
      if (!match) continue;
      const raw = await read(path.join(steamapps, name));
      const directory = /"installdir"\s+"([^"\r\n]+)"/.exec(raw)?.[1];
      if (!directory || /[\\/]|^\.\.?$/.test(directory)) continue;
      let winePrefix;
      if (platform === "linux") {
        const prefix = path.join(steamapps, "compatdata", match[1], "pfx");
        try {
          if ((await fs.stat(path.join(prefix, "drive_c"))).isDirectory() && (await fs.stat(path.join(prefix, "user.reg"))).isFile()) winePrefix = await fs.realpath(prefix);
        } catch {}
      }
      rows.push({ platform: "steam", appid: match[1], installRoot: path.join(steamapps, "common", directory), source: "steam-manifest", launcher: "steam",
        ...(winePrefix ? { winePrefix } : {}) });
    }
  }
  rows.push(...await require("./linux-launchers").launcherInstallations({ platform, env, home, signal, diagnostics }));
  return rows;
}
function matchesInstallation(config, row) {
  const family = String(config.platform || "steam").replace(/-official$/, "").replace(/^ubisoft$/, "uplay");
  const expectedPrefix = config.wine_prefix || require("./process-source-match").prefixForPath(config.save_path);
  if (expectedPrefix && (!row.winePrefix || !samePath(expectedPrefix, row.winePrefix))) return false;
  if (!row.platform && !/-official$/.test(config.platform || "")) {
    const samePrefix = row.winePrefix && samePath(expectedPrefix, row.winePrefix);
    const clean = value => String(value || "").replace(/\s*\([^)]*\)\s*$/g, "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
    return !!samePrefix && !!row.title && clean(config.displayName || config.name) === clean(row.title);
  }
  if (family !== row.platform) return false;
  if (family !== "epic") return String(config.appid) === row.appid;
  if (config.epic_namespace && row.namespace && config.epic_namespace !== row.namespace) return false;
  if (config.epic_catalog_item_id && row.catalogItemId && config.epic_catalog_item_id !== row.catalogItemId) return false;
  return [config.appid, config.epic_app_name, config.epic_catalog_item_id, config.epic_namespace].filter(Boolean)
    .some(id => [row.appid, row.namespace, row.catalogItemId].includes(id));
}

function matchingLutrisInstallations(config, rows, { executable = config.executable, allowTitle = false, platform = process.platform } = {}) {
  if (platform !== "linux") return [];
  const expectedPrefix = config.wine_prefix || require("./process-source-match").prefixForPath(config.save_path);
  const clean = value => String(value || "").replace(/\s*\([^)]*\)\s*$/g, "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
  const title = clean(config.displayName || config.name);
  return rows.filter(row => {
    if (row.launcher !== "lutris" || !row.launchId || !path.isAbsolute(row.executable || "")) return false;
    if (config.lutris_profile && config.lutris_profile !== row.launchId) return false;
    if (expectedPrefix && (!row.winePrefix || !samePath(expectedPrefix, row.winePrefix))) return false;
    if (executable) return path.isAbsolute(executable) && samePath(executable, row.executable);
    // Title matching only seeds Find for local, non-store Lutris entries.
    // The discovered executable itself must still be validated by the finder.
    return allowTitle && !row.platform && !/-official$/.test(config.platform || "") &&
      path.isAbsolute(row.winePrefix || "") && !!title && title === clean(row.title);
  });
}
module.exports = { discoverInstallations, matchesInstallation, matchingLutrisInstallations };
