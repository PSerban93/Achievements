"use strict";

const fs = require("fs");
const path = require("path");
const state = require("./x360-recomp-state");
const { normalizeProcessNameList, normalizeProcessNameValue } = require("./process-name-utils");

// COGBox's launcher owns version selection, graphics settings, shared DLLs and
// the current player. Use its public --play entry point instead of guessing a
// command line for one of the disc/TU executables.
const GAMES = [
  { id: "4D5307D5", folder: "Gears1", key: "gears1", title: "Gears of War", exe: "gow1.exe", ports: ["port"] },
  { id: "4D53082D", folder: "Gears2", key: "gears2", title: "Gears of War 2", exe: "gow2.exe", ports: ["port-tu6", "port-disc"] },
  { id: "4D5308AB", folder: "Gears3", key: "gears3", title: "Gears of War 3", exe: "gow3.exe", ports: ["port-tu6", "port-disc"] },
  { id: "4D530A26", folder: "Judgment", key: "judgment", title: "Gears of War: Judgment", exe: "gowj.exe", ports: ["port"] },
];
function entries(root) { try { return fs.readdirSync(root, { withFileTypes: true }); } catch { return []; } }
function child(root, name) {
  const entry = entries(root).find(entry => entry.name.toLowerCase() === name.toLowerCase() && !entry.isSymbolicLink());
  return path.join(root, entry?.name || name);
}
function allowed(file, blocked = () => false) {
  if (!file) return false;
  // Also inspect existing ancestors of a not-yet-created progress path.
  for (let at = path.resolve(file); ; at = path.dirname(at)) {
    if (blocked(at)) return false;
    try { if (fs.lstatSync(at).isSymbolicLink()) return false; }
    catch (error) { if (error.code !== "ENOENT") return false; }
    if (path.dirname(at) === at) return true;
  }
}
function ini(file, blocked) {
  const result = Object.create(null);
  if (!allowed(file, blocked)) return result;
  try {
    let section = "";
    for (const line of state.readStateText(file).split(/\r?\n/)) {
      const text = line.trim();
      if (!text || /^[;#]/.test(text)) continue;
      const heading = /^\[([^\]]+)\]$/.exec(text);
      if (heading) { section = heading[1].toLowerCase(); continue; }
      const at = text.indexOf("=");
      if (at >= 0) result[`${section}.${text.slice(0, at).trim().toLowerCase()}`] = text.slice(at + 1).trim();
    }
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  return result;
}
function literalPath(value, base) {
  if (!value || /[\x00\r\n]/.test(value)) return "";
  if (process.platform !== "win32" && path.isAbsolute(value)) return path.normalize(value);
  if (process.platform !== "win32" && path.win32.isAbsolute(value)) {
    // Proton's Z: maps to the host root. Other drives need an explicit host
    // mapping and must never become a fictitious relative Linux directory.
    return /^z:[\\/]/i.test(value) ? path.resolve("/", value.slice(3).replace(/\\/g, "/")) : "";
  }
  if (process.platform !== "win32" && /^[a-z]:/i.test(value)) return "";
  return path.resolve(base, process.platform === "win32" ? value : value.replace(/\\/g, "/"));
}
function location(root, isPeFile, blocked = () => false) {
  const ownLauncher = child(root, "CogBox.exe");
  if (allowed(ownLauncher, blocked) && isPeFile(ownLauncher)) return { collection: root, launcher: ownLauncher };
  const game = GAMES.find(game => game.folder.toLowerCase() === path.basename(root).toLowerCase());
  if (!game) return null;
  const collection = path.dirname(root), launcher = child(collection, "CogBox.exe");
  return allowed(launcher, blocked) && isPeFile(launcher) ? { collection, launcher, only: game.id } : null;
}
function hasHint(root, options) { return !!location(root, options.isPeFile, options.isBlocked); }

function parseCatalog(file, expectedId) {
  const lines = state.readStateText(file).split(/\r?\n/);
  if (lines.shift()?.replace(/^\uFEFF/, "") !== "# COGBox achievement catalog 1") throw new Error("Unsupported COGBox achievement catalog");
  const header = Object.create(null), rows = []; let current = header;
  const decode = value => value.replace(/\\(\\|n)/g, (_, char) => char === "n" ? "\n" : "\\");
  for (const line of lines) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (line === "[achievement]") { current = Object.create(null); rows.push(current); continue; }
    const at = line.indexOf("=");
    if (at < 1) throw new Error("Incomplete COGBox catalog row");
    const key = line.slice(0, at);
    if (Object.hasOwn(current, key)) throw new Error("Duplicate COGBox catalog field");
    current[key] = decode(line.slice(at + 1));
  }
  if (state.titleId(header.title) !== expectedId || !header.game?.trim() || !/^\d+$/.test(header.language || "") || !rows.length) {
    throw new Error("Missing or mismatched COGBox catalog identity");
  }
  const uint = (value, key) => {
    if (!/^\d+$/.test(value || "") || !Number.isSafeInteger(Number(value)) || Number(value) > 0xffffffff) throw new Error(`Invalid COGBox catalog ${key}`);
    return Number(value);
  };
  const seen = new Set();
  const achievements = rows.map(row => {
    const id = state.achievementId(row.id);
    if (seen.has(id) || !row.label?.trim() || row.description === undefined || row.unachieved === undefined) throw new Error("Duplicate or incomplete COGBox achievement");
    seen.add(id);
    return { id, label: row.label, description: row.description, unachieved: row.unachieved,
      gamerscore: uint(row.gamerscore, "gamerscore"), flags: uint(row.flags, "flags"), imageId: uint(row.image, "image") };
  });
  return { title: header.game, language: Number(header.language), achievements };
}

function discoverAt(root, options = {}) {
  const blocked = options.isBlocked || (() => false), context = location(root, options.isPeFile, blocked);
  if (!context) return null;
  const settings = ini(child(context.collection, "CogBox.ini"), blocked), games = [], errors = [];
  for (const definition of GAMES.filter(game => !context.only || game.id === context.only)) {
    const installRoot = child(context.collection, definition.folder);
    if (!allowed(installRoot, blocked)) continue;
    try {
      const ports = definition.ports.map(folder => child(child(installRoot, folder), definition.exe));
      for (const key of ["porttu", "portdisc"]) {
        const custom = literalPath(settings[`${definition.key}.${key}`], context.collection);
        if (custom) ports.push(custom);
      }
      const executables = [...new Set(ports)].filter(file => allowed(file, blocked) && options.isPeFile(file));
      if (!executables.length) continue; // An empty game slot is not installed.
      const catalogFile = child(child(child(context.collection, "achievements"), definition.id), "catalog.txt");
      let catalog;
      if (allowed(catalogFile, blocked) && fs.existsSync(catalogFile)) {
        try { catalog = parseCatalog(catalogFile, definition.id); }
        catch (error) { errors.push({ file: catalogFile, error: error.message }); }
      }
      const configured = literalPath(settings[`${definition.key}.gamefolder`], context.collection);
      const xexPaths = [configured && child(configured, "default.xex"), child(child(child(installRoot, "game"), "extracted"), "default.xex")].filter(Boolean);
      const xexPath = xexPaths.find(file => allowed(file, blocked) && options.readXexTitle(file) === definition.id) || "";
      // Releases ship all four ports, including unconfigured slots. Require
      // matching imported data, a catalog export or actual saved unlock state.
      const saved = progressSources({ installRoot, titleId: definition.id, preferredProfile: "default" }, blocked);
      if (!catalog && !xexPath && !Object.values(saved.progress).some(entry => entry.confirmed)) continue;
      const current = Number(settings["profiles.current"] || 1);
      const processNames = normalizeProcessNameValue([definition.exe, definition.exe.replace(/\.exe$/i, "-normal.exe"),
        ...executables.flatMap(file => [path.basename(file), path.basename(file).replace(/\.exe$/i, "-normal.exe")])]);
      games.push({ titleId: definition.id, appid: definition.id, title: definition.title, installRoot, adapter: "cogbox",
        native: { id: definition.id, title: definition.title, names: [], processName: processNames },
        cogboxRoot: context.collection, cogboxKey: definition.key,
        preferredProfile: Number.isSafeInteger(current) && current > 1 ? `user-p${current}` : "default",
        executable: context.launcher, executableNames: executables.map(file => path.basename(file)),
        xexPath, metadataPaths: catalog ? [catalogFile] : [], declarations: [], sourceOnly: false, installationConfirmed: true });
    } catch (error) { errors.push({ root: installRoot, error: error.message }); }
  }
  return { games, errors };
}

function profileForFile(config, file) {
  if (typeof file !== "string" || !file) return "";
  const relative = path.relative(config.x360_recomp_install_root || config.installRoot, file).split(path.sep);
  if (relative.length !== 3 || relative[1].toLowerCase() !== "achievements" ||
      relative[2].toUpperCase() !== `${config.appid || config.titleId}.TOML`) return "";
  if (relative[0].toLowerCase() === "user") return "default";
  return /^user-p(?:[2-9]\d*|1\d+)$/i.test(relative[0]) ? relative[0].toLowerCase() : "";
}
function progressSources(game, blocked = () => false) {
  const folders = entries(game.installRoot).filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && /^user(?:-p(?:[2-9]\d*|1\d+))?$/i.test(entry.name)).map(entry => entry.name);
  if (!folders.some(name => name.toLowerCase() === "user")) folders.unshift("user");
  if (game.preferredProfile !== "default" && /^user-p(?:[2-9]\d*|1\d+)$/.test(game.preferredProfile) && !folders.some(folder => folder.toLowerCase() === game.preferredProfile)) folders.push(game.preferredProfile);
  const profiles = {}, progress = {}, errors = [];
  for (const folder of folders.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
    const userRoot = path.join(game.installRoot, folder), file = child(child(userRoot, "achievements"), `${game.titleId}.toml`);
    if (!allowed(file, blocked)) continue;
    const profile = folder.toLowerCase() === "user" ? "default" : folder.toLowerCase();
    const parsed = state.readSnapshot(file);
    if (!parsed.valid && !parsed.missing) errors.push({ file, error: parsed.error });
    profiles[profile] = userRoot;
    progress[profile] = { format: "toml", file, source: "cogbox-profile", confirmed: parsed.valid };
  }
  return { profiles, progress, errors };
}
function matchesInstallation(config, game) {
  if (config.platform !== "x360recomp" || config.appid !== game.titleId) return false;
  const oldRoot = config.x360_recomp_install_root;
  if (state.samePath(oldRoot, game.installRoot)) return true;
  const definition = GAMES.find(entry => entry.id === game.titleId);
  if (!oldRoot || !definition || !state.samePath(path.dirname(oldRoot), game.installRoot)) return false;
  // Upgrade only this collection's recognized port/save roots, never another
  // Gears 2 integration or an unrelated installation with the same TitleID.
  return definition.ports.includes(path.basename(oldRoot).toLowerCase()) ||
    /^user(?:-p(?:[2-9]\d*|1\d+))?$/i.test(path.basename(oldRoot));
}
function ownsConfig(config) {
  const definition = GAMES.find(game => game.id === config.appid), root = config.x360_recomp_install_root;
  if (!definition || !root) return false;
  const gameRoot = path.basename(root).toLowerCase() === definition.folder.toLowerCase() ? root : path.dirname(root);
  if (path.basename(gameRoot).toLowerCase() !== definition.folder.toLowerCase() || !matchesInstallation(config, { titleId: definition.id, installRoot: gameRoot })) return false;
  // Used only to disable the old skip-existing optimization during migration.
  // discoverAt still validates the launcher and actual game executable as PE.
  const launcher = child(path.dirname(gameRoot), "CogBox.exe");
  return allowed(launcher) && fs.existsSync(launcher);
}
function launchFor(game, options = {}) {
  const matches = (options.existingConfigs || []).filter(config => matchesInstallation(config, game));
  const exact = matches.find(config => state.samePath(config.x360_recomp_install_root, game.installRoot));
  if (!exact && matches.length > 1) throw new Error("Multiple existing configs match this COGBox installation; choose one before importing");
  const previous = exact || matches[0];
  const generated = previous?.x360_recomp_generated_launch;
  const edited = previous && (previous.executable && !state.samePath(previous.executable, generated?.executable || game.executable) ||
    String(previous.arguments || "") !== String(generated?.arguments || "") ||
    previous.working_directory && !state.samePath(previous.working_directory, generated?.workingDirectory || game.cogboxRoot));
  return edited ? { executable: previous.executable, arguments: previous.arguments || "", workingDirectory: previous.working_directory || path.dirname(previous.executable), source: "config-launch", runtime: {} } :
    { executable: game.executable, arguments: `--play ${game.cogboxKey}`, workingDirectory: game.cogboxRoot, source: "auto", runtime: {} };
}
function processNamesFor(game, previous) {
  return normalizeProcessNameValue([...normalizeProcessNameList(previous?.process_name, { splitString: true }),
    ...normalizeProcessNameList(game.native?.processName, { splitString: true })]);
}

module.exports = { GAMES, allowed, child, literalPath, hasHint, parseCatalog, discoverAt, progressSources, profileForFile, matchesInstallation, ownsConfig, launchFor, processNamesFor };
