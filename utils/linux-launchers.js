"use strict";
const fs = require("fs").promises, path = require("path"), os = require("os");
async function read(file, yaml = false) {
  try {
    const stat = await fs.stat(file); if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return null;
    const raw = await fs.readFile(file, "utf8");
    return yaml ? require("yaml").parse(raw, { maxAliasCount: 50, uniqueKeys: true }) : JSON.parse(raw);
  } catch { return null; }
}
async function names(dir) { return await fs.readdir(dir).catch(() => []); }
function guestExecutable(prefix, raw) {
  if (typeof raw !== "string") return "";
  const match = /^c:[\\/](.*)$/i.exec(raw);
  if (!match && path.isAbsolute(raw)) return raw;
  if (!prefix || !match || match[1].split(/[\\/]/).includes("..")) return "";
  return path.join(prefix, "drive_c", ...match[1].split(/[\\/]/));
}
function relativeExecutable(root, raw) {
  if (!path.isAbsolute(root || "") || typeof raw !== "string" || !raw || raw.split(/[\\/]/).includes("..")) return "";
  const target = path.resolve(root, raw.replace(/\\/g, path.sep)), relative = path.relative(root, target);
  return relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative) ? target : "";
}
async function launcherInstallations({ platform = process.platform, env = process.env, home = os.homedir(), signal, lutrisRows, diagnostics } = {}) {
  if (platform === "win32") return [];
  const config = env.XDG_CONFIG_HOME || (platform === "darwin" ? path.join(home, "Library/Application Support") : path.join(home, ".config"));
  const data = env.XDG_DATA_HOME || path.join(home, ".local/share"), rows = [];
  const expand = raw => typeof raw === "string" ? raw.replace(/^~(?=\/)/, home) : "";
  const add = row => { if (path.isAbsolute(row.installRoot || "")) rows.push(row); };
  const heroic = [path.join(config, "heroic"), path.join(home, ".var/app/com.heroicgameslauncher.hgl/config/heroic")];
  const legendary = [path.join(config, "legendary"), ...heroic.map(base => path.join(base, "legendaryConfig/legendary"))];
  for (const base of legendary) {
    signal?.throwIfAborted();
    const installed = await read(path.join(base, "installed.json"));
    for (const [key, value] of Object.entries(installed || {})) {
      if (!value || typeof value !== "object" || typeof value.install_path !== "string" || !path.isAbsolute(value.install_path)) continue;
      const id = value.app_name || key, parent = heroic.find(dir => base.startsWith(dir + path.sep));
      if (typeof id !== "string" || /[\\/]|^\.\.?$/.test(id)) continue;
      const metadata = (await read(path.join(base, "metadata", id + ".json")))?.metadata || {};
      const settings = parent ? await read(path.join(parent, "GamesConfig", id + ".json")) : null;
      const prefix = expand(settings?.[id]?.winePrefix || settings?.winePrefix);
      const executable = relativeExecutable(value.install_path, value.executable);
      add({ platform: "epic", appid: id, title: value.title || metadata.title, installRoot: value.install_path, executable,
        namespace: value.catalog_namespace || metadata.namespace, catalogItemId: value.catalog_item_id || metadata.id,
        winePrefix: prefix, launcher: parent ? "heroic" : "legendary", source: "legendary-manifest" });
    }
  }
  for (const base of heroic) {
    signal?.throwIfAborted();
    const gog = (await read(path.join(base, "gog_store/installed.json")))?.installed;
    for (const value of Array.isArray(gog) ? gog : []) {
      if (typeof value?.appName !== "string" || /[\\/]|^\.\.?$/.test(value.appName) || value.is_dlc) continue;
      const settings = await read(path.join(base, "GamesConfig", value.appName + ".json"));
      add({ platform: "gog", appid: String(value.appName), title: value.title, installRoot: value.install_path,
        executable: relativeExecutable(value.install_path, value.executable),
        winePrefix: expand(settings?.[value.appName]?.winePrefix || settings?.winePrefix), launcher: "heroic", source: "heroic-gog" });
    }
  }
  if (platform !== "linux") return rows;
  for (const { installation, configRoot, dataRoot } of await require("./lutris-paths").lutrisLocations({ platform, env, home, signal })) {
    signal?.throwIfAborted();
    const summary = { launcher: "lutris", installation,
      configRoot, database: path.join(dataRoot, "pga.db"), databaseStatus: "missing", gameRows: 0, profilesRead: 0, unreadableProfiles: 0, usableProfiles: 0 };
    diagnostics?.push(summary);
    try {
      const settingsFile = path.join(configRoot, "lutris.conf"), stat = await fs.stat(settingsFile).catch(() => null);
      if (stat?.isFile() && stat.size <= 4 * 1024 * 1024) {
        const configured = require("ini").parse(await fs.readFile(settingsFile, "utf8"))?.lutris?.pga_path;
        if (configured) {
          const database = expand(configured);
          if (!path.isAbsolute(database)) { summary.databaseStatus = "invalid-path"; continue; }
          summary.database = database;
        }
      }
    } catch (error) { summary.databaseStatus = "settings-error"; summary.errorCode = error.code || error.name; continue; }
    let installed = [];
    try {
      const file = summary.database;
      if (lutrisRows) installed = await lutrisRows(file);
      else {
        await fs.access(file);
        const db = new (require("node:sqlite").DatabaseSync)(file, { readOnly: true });
        try {
          const columns = new Set(db.prepare("PRAGMA table_info(games)").all().map(row => row.name));
          if (!["slug", "name", "configpath"].every(name => columns.has(name))) throw Object.assign(new Error("Unsupported Lutris game table"), { code: "LUTRIS_SCHEMA" });
          const fields = ["slug", "name", "directory", "configpath", "service", "service_id"].map(name => columns.has(name) ? name : `NULL AS ${name}`);
          installed = db.prepare(`SELECT ${fields.join(",")} FROM games${columns.has("installed") ? " WHERE installed=1" : ""}`).all();
        } finally { db.close(); }
      }
      summary.databaseStatus = "read"; summary.gameRows = installed.length;
    } catch (error) {
      summary.databaseStatus = error.code === "ENOENT" ? "missing" : "read-error";
      summary.errorCode = error.code || error.name; continue;
    }
    for (const row of installed) {
      signal?.throwIfAborted();
      if (!/^[\w.-]+$/.test(row.configpath || "") || !row.slug) continue;
      const settings = await read(path.join(configRoot, "games", row.configpath + ".yml"), true);
      if (!settings || !settings.game) summary.unreadableProfiles++;
      else summary.profilesRead++;
      const prefix = expand(settings?.game?.prefix), executable = guestExecutable(prefix, expand(settings?.game?.exe));
      const store = { steam: "steam", gog: "gog", epic: "epic", uplay: "uplay", origin: "ea" }[row.service] || "";
      const directory = expand(row.directory), installRoot = path.isAbsolute(directory) ? directory : executable ? path.dirname(executable) : "";
      add({ platform: store, appid: String(row.service_id || ""), title: row.name, installRoot,
        executable, winePrefix: prefix, launcher: "lutris", launchId: row.slug, source: "lutris-manifest" });
      if (executable && path.isAbsolute(installRoot)) summary.usableProfiles++;
    }
  }
  for (const base of [path.join(data, "bottles"), path.join(home, ".var/app/com.usebottles.bottles/data/bottles")]) {
    const custom = expand((await read(path.join(base, "data.yml"), true))?.custom_bottles_path);
    const root = custom && path.isAbsolute(custom) ? custom : path.join(base, "bottles");
    for (const name of await names(root)) {
      signal?.throwIfAborted();
      let prefix = path.join(root, name);
      const external = expand((await read(path.join(prefix, "placeholder.yml"), true))?.Path); if (path.isAbsolute(external)) prefix = external;
      const settings = await read(path.join(prefix, "bottle.yml"), true);
      for (const program of Object.values(settings?.External_Programs || {})) {
        const executable = guestExecutable(prefix, program?.path);
        if (!executable || !program?.name || !settings?.Name) continue;
        add({ platform: "", appid: "", title: program.name, installRoot: path.dirname(executable), executable, winePrefix: prefix,
          launcher: "bottles", bottle: settings.Name, launchId: program.name, flatpak: base.includes(".var" + path.sep + "app"), source: "bottles-program" });
      }
    }
  }
  return rows;
}
module.exports = { launcherInstallations, guestExecutable };
