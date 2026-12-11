"use strict";

const fs = require("fs");
const path = require("path");
const contract = require("./evac-installation");
const trophies = require("./ps4-recomp-trophies");
const executables = require("./ps4-recomp-executables");
const { executableFile } = executables;
const { normalizeProcessNameList, normalizeProcessNameValue, getProcessExecutableNames } = require("./process-name-utils");

function document(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) throw new Error("Invalid EVAC PS4 manifest");
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}
function catalogue(root, options = {}) {
  const found = contract.context(root, options);
  if (!found) return null;
  const manifest = contract.readCatalogue(found, options);
  if (manifest.format !== 1 || manifest.runtimeContract !== 1 || !Array.isArray(manifest.games) || manifest.games.length > 128) throw new Error("Unsupported EVAC catalogue contract");
  const games = manifest.games.filter(entry => entry?.backend === "ps4" && entry.integrated === true && !entry.comingSoon);
  if (games.some(entry => !contract.token(entry.id)) || new Set(games.map(entry => entry.id)).size !== games.length) throw new Error("Invalid or duplicate EVAC PS4 game identity");
  const preferred = contract.child(contract.child(root, "user-data"), "config.ini");
  const settingsFile = fs.existsSync(preferred) ? preferred : contract.child(root, "config.ini");
  if (!contract.allowed(settingsFile, options.isBlocked)) throw new Error("Excluded EVAC configuration");
  return { ...found, games, settingsFile, settings: contract.readIni(settingsFile) };
}
function installation(root, options = {}) {
  const found = contract.context(root, options);
  return found ? { port: "evac", launcher: path.basename(found.launcher), hasRunner: false,
    identityFiles: ["games/catalogue.json", "release.json", "user-data/config.ini", "config.ini"] } : null;
}
function dataRoot(found, entry, options) {
  const configured = found.settings[`game.${entry.id.toLowerCase()}.data_dir`];
  const root = configured !== undefined ? contract.literalPath(configured, found.root) : contract.local(found.root, entry.dataDirectory, options.isBlocked);
  if (!root || !contract.allowed(root, options.isBlocked)) throw new Error("Unresolved, excluded or linked EVAC PS4 game directory");
  const writable = [path.join(found.root, "user-data", entry.id), path.join(found.root, "prepared", entry.id),
    path.join(found.root, "logs", entry.id), path.join(found.root, "cache", entry.id, "contract-1"), path.join(found.root, "user-data", "cache")];
  if (writable.some(directory => contract.inside(directory, root) || contract.inside(root, directory))) throw new Error("EVAC PS4 original game data overlaps writable folders");
  return root;
}
function profiles(root, id, selected, blocked) {
  const base = path.join(root, "user-data", id);
  if (!contract.allowed(base, blocked)) throw new Error("Excluded EVAC PS4 profile directory");
  if (!contract.allowed(path.join(base, selected), blocked)) throw new Error("Excluded EVAC PS4 selected profile");
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const names = new Set(["default", selected]);
  for (const entry of entries) if (entry.isDirectory() && !entry.isSymbolicLink() && contract.token(entry.name) && contract.allowed(path.join(base, entry.name), blocked)) names.add(entry.name);
  if (names.size > 128) throw new Error("Too many EVAC PS4 profiles");
  return Object.fromEntries([...names].sort().map(name => [name, path.join(base, name)]));
}
function detectGames(root, options = {}) {
  const found = catalogue(root, options);
  if (!found) return [];
  const games = [];
  for (const entry of found.games) {
    try {
      const runtime = contract.local(root, entry.executable, options.isBlocked);
      if (!executableFile(root, runtime)) continue;
      const runtimeFile = contract.runtimeManifest(found, entry, options);
      const gameRoot = dataRoot(found, entry, options);
      if (!fs.existsSync(gameRoot)) continue;
      const sfo = path.join(gameRoot, "sce_sys", "param.sfo"), eboot = path.join(gameRoot, "eboot.bin");
      if (![sfo, eboot].every(file => contract.allowed(file, options.isBlocked))) throw new Error("Excluded EVAC PS4 identity files");
      if (!fs.existsSync(sfo) || !fs.existsSync(eboot)) continue; // A bundled runtime alone is not an installed game.
      if (!fs.lstatSync(eboot).isFile()) throw new Error("Invalid EVAC PS4 original program");
      if (![path.join(gameRoot, "sce_sys", "trophy"), path.join(gameRoot, "sce_sys", "npbind.dat")].every(file => contract.allowed(file, options.isBlocked))) throw new Error("Excluded or linked EVAC PS4 trophy metadata");
      const identity = options.identity(gameRoot), titleId = identity.ps4_recomp_title_id;
      if (!/^CUSA\d{5}$/.test(titleId || "")) throw new Error("EVAC PS4 original CUSA identity is missing");
      let dataManifest = "";
      if (!entry.releaseEntry) {
        dataManifest = contract.local(path.join(root, "games"), entry.dataManifest, options.isBlocked);
        const declared = document(dataManifest);
        if (declared.format !== 1 || declared.game !== entry.id || declared.titleId !== titleId) throw new Error("EVAC PS4 data manifest and original CUSA identity differ");
      }
      const previous = (options.configs || []).filter(config => config.platform === "ps4recomp" &&
        contract.samePath(config.ps4_recomp_install_root, root) && config.ps4_recomp_evac_game_id === entry.id);
      if (previous.length > 1) throw new Error("Multiple configs select this EVAC PS4 game");
      const profile = previous[0]?.ps4_recomp_evac_profile || "default";
      if (!contract.token(profile)) throw new Error("Invalid EVAC PS4 profile");
      const playerProfiles = profiles(root, entry.id, profile, options.isBlocked);
      const set = trophies.nativeSet(gameRoot, gameRoot);
      if (!set) throw new Error("EVAC PS4 original trophy data is missing");
      const appid = (set.npcommid || titleId).toLowerCase();
      games.push({ ...identity, platform: "ps4recomp", port: "evac", appid, game: appid, title: identity.ps4_recomp_title || entry.name || titleId,
        name: identity.ps4_recomp_title || entry.name || titleId, installRoot: root, gameRoot, dataRoot: gameRoot,
        userRoot: playerProfiles[profile], logRoot: path.join(root, "logs", entry.id), hasRunner: false,
        settingsFile: found.settingsFile, settingsFiles: [found.settingsFile, path.join(root, "config.ini"), path.join(root, "user-data", "config.ini"), found.catalogue, dataManifest, runtimeFile].filter(Boolean),
        executable: path.basename(found.launcher), runtimeExecutable: runtime, runtimeExecutables: [runtime], processName: path.basename(runtime),
        defaultArguments: argumentsFor(entry.id, profile), evacId: entry.id, evacProfile: profile, evacProfiles: playerProfiles,
        progressFormat: "evac-journal", trophySet: set.trophySet, npcommid: set.npcommid });
    } catch (error) {
      if (!options.onError) throw error;
      options.onError({ root, game: entry.id, error: error.message });
    }
  }
  const duplicate = games.find(game => games.some(other => other !== game && game.appid === other.appid));
  if (duplicate) throw new Error("EVAC PS4 entries share a trophy identity; refusing to merge games");
  return games;
}
function argumentsFor(id, profile) {
  if (!contract.token(id) || !contract.token(profile)) throw new Error("Invalid EVAC PS4 game/profile selection");
  return `--game ${id} --profile ${profile}`;
}
function currentMatches(config, identity) {
  const root = config.ps4_recomp_install_root, found = catalogue(root);
  if (!found || !contract.token(config.ps4_recomp_evac_profile)) return false;
  const entry = found.games.find(entry => entry.id === config.ps4_recomp_evac_game_id);
  if (!entry) return false;
  const original = dataRoot(found, entry, {});
  return contract.samePath(original, config.ps4_recomp_game_root) &&
    identity(original).ps4_recomp_title_id === config.ps4_recomp_title_id &&
    contract.samePath(config.ps4_recomp_user_root, path.join(root, "user-data", entry.id, config.ps4_recomp_evac_profile));
}
function applyLaunch(config, previous, game) {
  const generated = previous.ps4_recomp_evac_generated_launch;
  const launcher = path.join(game.installRoot, game.executable);
  if (!previous.executable || generated && previous.executable === generated.executable &&
      String(previous.arguments || "") === generated.arguments && (!previous.working_directory || previous.working_directory === generated.workingDirectory)) {
    config.executable = launcher; config.arguments = argumentsFor(game.evacId, game.evacProfile); config.working_directory = game.installRoot;
    config.ps4_recomp_evac_generated_launch = { executable: launcher, arguments: config.arguments, workingDirectory: game.installRoot };
  }
  config.process_name = normalizeProcessNameValue([...normalizeProcessNameList(previous.process_name), game.processName]);
  config.ps4_recomp_runtime_executable = game.runtimeExecutable;
  config.ps4_recomp_runtime_executables = game.runtimeExecutables;
}
function selectProfile(config, profile) {
  if (config.platform !== "ps4recomp" || config.ps4_recomp_port !== "evac" || !contract.token(profile) ||
      !Object.hasOwn(config.ps4_recomp_evac_profiles || {}, profile)) throw new Error("Unknown EVAC PS4 profile");
  const userRoot = path.join(config.ps4_recomp_install_root, "user-data", config.ps4_recomp_evac_game_id, profile);
  if (!contract.token(config.ps4_recomp_evac_game_id) || !contract.samePath(config.ps4_recomp_evac_profiles[profile], userRoot) || !contract.allowed(userRoot)) throw new Error("Invalid EVAC PS4 profile directory");
  const generated = config.ps4_recomp_evac_generated_launch;
  if (generated && config.executable === generated.executable && config.arguments === generated.arguments &&
      (!config.working_directory || config.working_directory === generated.workingDirectory)) {
    config.arguments = argumentsFor(config.ps4_recomp_evac_game_id, profile);
    config.ps4_recomp_evac_generated_launch = { ...generated, arguments: config.arguments };
  }
  config.ps4_recomp_evac_profile = profile;
  config.ps4_recomp_user_root = userRoot;
  return config;
}
function matchesProcess(config, entry, platform = process.platform) {
  const cmd = String(entry.cmd || entry.command || "");
  if (!getProcessExecutableNames(config.process_name).includes(String(entry.name || "").toLowerCase())) return false;
  if (platform === "linux") {
    // Linux process enrichment represents /proc argv as JSON-quoted tokens.
    // Decode those tokens, including quoted --key=value options and Wine paths,
    // without changing the established Windows command-line reader.
    try {
      const encoded = [...cmd.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(match => match[0]);
      if (!encoded.length || encoded.join(" ") !== cmd.trim()) return false;
      const argv = encoded.map(value => JSON.parse(value));
      const resolve = value => path.isAbsolute(value) ? value : require("./platform-source-paths").resolveGuestPath({ root: entry.winePrefix || config.wine_prefix }, value);
      const executable = argv.find(value => /\.exe$/i.test(value));
      if (!executable || !contract.samePath(resolve(executable), config.ps4_recomp_runtime_executable)) return false;
      const options = new Map();
      for (let i = 0; i < argv.length; i++) {
        const match = /^--(game_id|user_data_root|game_data_root|collection_root)(?:=(.*))?$/.exec(argv[i]);
        if (!match) continue;
        const value = match[2] ?? argv[++i];
        if (!value || options.has(match[1])) return false;
        options.set(match[1], value);
      }
      if (options.get("game_id") !== config.ps4_recomp_evac_game_id || !options.has("user_data_root")) return false;
      return Object.entries({ user_data_root: config.ps4_recomp_user_root, game_data_root: config.ps4_recomp_game_root,
        collection_root: config.ps4_recomp_install_root }).every(([key, expected]) => !options.has(key) || contract.samePath(resolve(options.get(key)), expected));
    } catch { return false; }
  }
  const game = /(?:^|\s)--game_id(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(cmd);
  return contract.samePath(executables.commandExecutable(entry), config.ps4_recomp_runtime_executable) &&
    !!game && (game[1] || game[2] || game[3]) === config.ps4_recomp_evac_game_id && /(?:^|\s)--user_data_root(?:=|\s)/.test(cmd) &&
    executables.matchesPathOptions(cmd, { user_data_root: config.ps4_recomp_user_root, game_data_root: config.ps4_recomp_game_root,
      collection_root: config.ps4_recomp_install_root });
}
function discoveryRootForFile(file, options = {}) {
  if (!/^(?:EVAC PC LABEL\.exe|catalogue\.json|release\.json|runtime-manifest\.ini|config\.ini|data\.json|param\.sfo|npbind\.dat|trophy\d{2}\.trp|eboot\.bin|unlocks\.bin)$/i.test(path.basename(file))) return "";
  for (let root = path.dirname(file), depth = 0; depth < 12; depth++, root = path.dirname(root)) {
    if (options.watchRoot && !contract.inside(options.watchRoot, root)) return "";
    if (contract.context(root)) return root;
    if (path.dirname(root) === root) break;
  }
  return "";
}
function watchLocations(root, options = {}) {
  const found = catalogue(root, options);
  if (!found) return { files: [], trophyDirectories: [] };
  const files = [found.catalogue, path.join(root, "config.ini"), path.join(root, "user-data", "config.ini")], trophyDirectories = [];
  for (const entry of found.games) {
    const original = dataRoot(found, entry, options);
    if (entry.releaseEntry) files.push(contract.local(root, entry.runtimeManifest, options.isBlocked));
    else files.push(contract.local(path.join(root, "games"), entry.dataManifest, options.isBlocked));
    files.push(path.join(original, "sce_sys", "param.sfo"), path.join(original, "sce_sys", "npbind.dat"), path.join(original, "eboot.bin"));
    trophyDirectories.push(path.join(original, "sce_sys", "trophy"));
  }
  return { files, trophyDirectories };
}
module.exports = { installation, detectGames, currentMatches, argumentsFor, applyLaunch, selectProfile, matchesProcess, profiles, discoveryRootForFile, watchLocations };
