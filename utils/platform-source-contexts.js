"use strict";

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const os = require("os");

// Discovery reads launcher metadata only. Installation/prefix directories never
// become recursive watch roots. No registry writes and no Wine process is run.
const SAVE_ROOTS = [
  ["PUBLIC", "Documents/Steam/CODEX"], ["PUBLIC", "Documents/Steam/RUNE"],
  ["PUBLIC", "Documents/OnlineFix"], ["PUBLIC", "Documents/EMPRESS"],
  ["APPDATA", "Goldberg SteamEmu Saves"], ["APPDATA", "Goldberg UplayEmu Saves"],
  ["APPDATA", "R1 UplayEmu Saves"], ["APPDATA", "GSE Saves"], ["APPDATA", "EMPRESS"],
  ["APPDATA", "NemirtingasEpicEmu"], ["LOCALAPPDATA", "anadius/LSX emu/achievement_watcher"],
  ["APPDATA", "Steam/CODEX"], ["APPDATA", "SmartSteamEmu"], ["LOCALAPPDATA", "SKIDROW"],
  ["LOCALAPPDATA", "UniverseLAN"],
  ["LOCALAPPDATA", "GOG.com/Galaxy/Applications"],
  ["LOCALAPPDATA", "Electronic Arts/EA Desktop/Logs"],
  ["LOCALAPPDATA", "Ubisoft Game Launcher/spool"],
  ["ProgramData", "Ubisoft/Ubisoft Game Launcher/cache/achievements"],
];

function steamRoots({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (platform === "darwin") return [path.join(home, "Library", "Application Support", "Steam")];
  if (platform !== "linux") return [];
  return [...new Set([
    env.STEAM_DIR,
    path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "Steam"),
    path.join(home, ".steam", "steam"), path.join(home, ".steam", "root"),
    path.join(home, ".var", "app", "com.valvesoftware.Steam", "data", "Steam"),
    path.join(home, "snap", "steam", "common", ".local", "share", "Steam"),
  ].filter(Boolean))];
}

async function text(file) {
  try { const stat = await fsp.stat(file); return stat.isFile() && stat.size <= 4 * 1024 * 1024 ? await fsp.readFile(file, "utf8") : ""; }
  catch { return ""; }
}
async function directories(dir) {
  try { return (await fsp.readdir(dir, { withFileTypes: true })).filter(e => e.isDirectory() || e.isSymbolicLink()).map(e => path.join(dir, e.name)); }
  catch { return []; }
}
async function exists(dir) { try { return (await fsp.stat(dir)).isDirectory(); } catch { return false; } }
function expandHome(value, home) { return String(value || "").replace(/^~(?=[/\\]|$)|^\$HOME(?=[/\\]|$)/, home); }
async function guestPath(base, segments) {
  let current = base;
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    if (!segment || segment === ".") continue;
    if (segment === ".." || segment.includes("\0")) throw new Error("Invalid guest path component");
    const names = await fsp.readdir(current).catch(() => []);
    const matches = names.filter(name => name.toLowerCase() === segment.toLowerCase());
    if (!names.includes(segment) && matches.length > 1) throw new Error("Guest path has ambiguous letter casing");
    const spelling = names.includes(segment) ? segment : matches.length === 1 ? matches[0] : segment;
    current = path.resolve(current, spelling);
    if (!names.length) return path.resolve(current, ...segments.slice(index + 1));
  }
  return current;
}

function parseWineRegistry(source) {
  const keys = new Map(); let current;
  const decode = value => value.replace(/\\\\/g, "\\").replace(/\\"/g, '"');
  for (const line of String(source).split(/\r?\n/)) {
    const section = /^\[((?:\\.|[^\]])*)\]/.exec(line);
    if (section) { current = new Map(); keys.set(decode(section[1]).toLowerCase(), current); continue; }
    const entry = /^"((?:\\.|[^"\\])*)"=(?:str\(2\):)?"((?:\\.|[^"\\])*)"/.exec(line);
    if (entry && current) current.set(decode(entry[1]).toLowerCase(), decode(entry[2]));
  }
  return keys;
}

async function steamLibraries(options = {}) {
  const result = [], seen = new Set();
  for (const root of steamRoots(options)) {
    const raw = await text(path.join(root, "steamapps", "libraryfolders.vdf"));
    const paths = [root, ...Array.from(raw.matchAll(/"path"\s+"((?:\\.|[^"\\])*)"/g), m => m[1].replace(/\\\\/g, "\\"))];
    for (const dir of paths) {
      try { const real = await fsp.realpath(dir); if (!seen.has(real) && await exists(path.join(real, "steamapps"))) { seen.add(real); result.push(real); } } catch {}
    }
  }
  return result;
}

async function prefixContext(candidate) {
  const root = await fsp.realpath(candidate.path).catch(() => "");
  if (!root || !await exists(path.join(root, "drive_c"))) return null;
  const userRegistry = await text(path.join(root, "user.reg"));
  if (!userRegistry) return null;
  const registry = parseWineRegistry(userRegistry);
  const systemRegistry = parseWineRegistry(await text(path.join(root, "system.reg")));
  async function localPath(value) {
    const match = /^([a-z]):[\\/](.*)$/i.exec(path.win32.normalize(String(value || "")));
    if (!match) return null;
    let drive = await fsp.realpath(path.join(root, "dosdevices", match[1].toLowerCase() + ":")).catch(() => "");
    if (!drive && match[1].toLowerCase() === "c") drive = path.join(root, "drive_c");
    if (!drive) return null;
    return guestPath(drive, match[2].split(/[\\/]/));
  }
  const shell = new Map([
    ...(registry.get("software\\microsoft\\windows\\currentversion\\explorer\\shell folders") || []),
    ...(registry.get("software\\microsoft\\windows\\currentversion\\explorer\\user shell folders") || []),
  ]);
  const environment = registry.get("environment") || new Map();
  const profiles = await directories(path.join(root, "drive_c", "users"));
  const users = profiles.filter(p => !/^(public|all users|default(?: user)?)$/i.test(path.basename(p)));
  const contexts = [];
  for (const user of users) {
    const profile = `C:\\users\\${path.basename(user)}`;
    const resolveFolder = async (value, fallback) => await localPath(String(value || fallback).replace(/%USERPROFILE%/gi, profile));
    // Only apply the per-user registry to the matching profile. Other users
    // are valid candidates but must never inherit that profile's redirections.
    const regProfile = environment.get("userprofile");
    const useRegistry = regProfile ? path.win32.basename(regProfile).toLowerCase() === path.basename(user).toLowerCase() : users.length === 1;
    const folders = {
      APPDATA: await resolveFolder(useRegistry && shell.get("appdata"), profile + "\\AppData\\Roaming"),
      LOCALAPPDATA: await resolveFolder(useRegistry && shell.get("local appdata"), profile + "\\AppData\\Local"),
      PUBLIC: await localPath("C:\\users\\Public"),
      USERPROFILE: user,
      ProgramData: await localPath(systemRegistry.get("software\\microsoft\\windows nt\\currentversion\\profilelist")?.get("programdata") ||
        systemRegistry.get("software\\microsoft\\windows\\currentversion\\explorer\\shell folders")?.get("common appdata") || "C:\\ProgramData"),
      Documents: await resolveFolder(useRegistry && shell.get("personal"), profile + "\\Documents"),
    };
    contexts.push({ ...candidate, id: root + "\0" + path.basename(user), root, user: path.basename(user), folders });
  }
  return contexts;
}

async function discoverSourceContexts({ platform = process.platform, env = process.env, home = os.homedir(), prefixes = [], signal } = {}) {
  if (platform === "win32") return [];
  signal?.throwIfAborted();
  const candidates = [], add = (value, kind, extra = {}) => {
    const file = expandHome(value, home); if (file && path.isAbsolute(file)) candidates.push({ path: file, kind, ...extra });
  };
  add(env.WINEPREFIX || path.join(home, ".wine"), "wine");
  for (const entry of Array.isArray(prefixes) ? prefixes : []) add(typeof entry === "string" ? entry : entry?.path, "manual");
  if (platform === "linux") {
    for (const library of await steamLibraries({ platform, env, home })) {
      for (const dir of await directories(path.join(library, "steamapps", "compatdata"))) {
        if (/^\d+$/.test(path.basename(dir))) add(path.join(dir, "pfx"), "proton", { appid: path.basename(dir), library });
      }
    }
  }
  const config = env.XDG_CONFIG_HOME || (platform === "darwin" ? path.join(home, "Library", "Application Support") : path.join(home, ".config"));
  const lutris = await require("./lutris-paths").lutrisLocations({ platform, env, home, signal });
  for (const { configRoot } of lutris) {
    signal?.throwIfAborted();
    const dir = path.join(configRoot, "games");
    for (const name of await fsp.readdir(dir).catch(() => [])) {
      if (!/\.ya?ml$/i.test(name)) continue;
      const raw = await text(path.join(dir, name));
      try { add(require("yaml").parse(raw, { maxAliasCount: 50 })?.game?.prefix, "lutris"); } catch {}
    }
  }
  for (const base of [path.join(config, "heroic"), path.join(home, ".var", "app", "com.heroicgameslauncher.hgl", "config", "heroic")]) {
    signal?.throwIfAborted();
    const dir = path.join(base, "GamesConfig");
    for (const name of await fsp.readdir(dir).catch(() => [])) {
      if (!name.endsWith(".json")) continue;
      try { const parsed = JSON.parse(await text(path.join(dir, name))); add(parsed.winePrefix, "heroic"); for (const value of Object.values(parsed)) add(value?.winePrefix, "heroic"); } catch {}
    }
  }
  const data = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  for (const base of [path.join(data, "bottles"), path.join(home, ".var", "app", "com.usebottles.bottles", "data", "bottles")]) {
    const settings = await text(path.join(base, "data.yml"));
    let custom;
    try { custom = require("yaml").parse(settings, { maxAliasCount: 50 })?.custom_bottles_path; } catch {}
    for (const dir of await directories(custom ? expandHome(custom, home) : path.join(base, "bottles"))) {
      let placeholder;
      try { placeholder = require("yaml").parse(await text(path.join(dir, "placeholder.yml")), { maxAliasCount: 50 })?.Path; } catch {}
      add(placeholder || dir, "bottles");
    }
  }
  const result = [], seen = new Set();
  // Prefer launcher identity over a manually added spelling of the same prefix.
  candidates.sort((a, b) => Number(!a.appid) - Number(!b.appid));
  for (const candidate of candidates) {
    signal?.throwIfAborted();
    const contexts = await prefixContext(candidate).catch(() => null);
    for (const context of contexts || []) if (!seen.has(context.id)) { seen.add(context.id); result.push(context); }
  }
  return result;
}

function sourceWatchRoots(contexts, { platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const result = [];
  if (platform !== "win32") result.push(...steamRoots({ platform, env, home }).map(root => path.join(root, "appcache", "stats")));
  for (const context of contexts) for (const [key, suffix] of SAVE_ROOTS) {
    if (context.folders[key]) result.push(path.join(context.folders[key], ...suffix.split("/")));
  }
  if (platform === "linux") {
    const data = env.XDG_DATA_HOME || path.join(home, ".local", "share");
    result.push(...["Goldberg SteamEmu Saves", "gbe_fork", "GSE Saves"].map(name => path.join(data, name)));
    result.push(...require("./linux-emulator-roots").emulatorRoots({ env, home }));
  }
  return [...new Set(result)];
}

async function inspectWatchRoots(roots, { signal } = {}) {
  const result = new Map(); let index = 0;
  await Promise.all(Array.from({ length: Math.min(8, roots.length) }, async () => {
    while (index < roots.length) {
      signal?.throwIfAborted();
      const raw = roots[index++];
      const present = await exists(raw);
      const resolved = present ? await fsp.realpath(raw).catch(() => raw) : raw;
      const entry = { path: resolved, exists: present };
      result.set(raw, entry); result.set(resolved, entry);
    }
  }));
  return result;
}

module.exports = { steamRoots, steamLibraries, discoverSourceContexts, sourceWatchRoots, inspectWatchRoots, parseWineRegistry };
