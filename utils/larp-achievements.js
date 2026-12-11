"use strict";

// AmericasLauncher discovery and Sumo1433's offline Larp mod. Never load the DLL.
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const { TextDecoder } = require("util");
const { writeJsonAtomicSync } = require("./atomic-json-store");
const { sanitizeConfigName } = require("./config-name");
const definitions = require("./vendor/larp-achievements/definitions.json");
const PROVIDER = "larp-achievements";
const APPID = definitions.titleId.toLowerCase();
const textDecoder = new TextDecoder("utf-8", { fatal: true });
const modCache = new Map(), executableCache = new Map();
const samePath = (a, b) => !!a && !!b && canonical(a) === canonical(b);
function canonical(file) {
  let value = path.resolve(file);
  try { value = fs.realpathSync.native(value); } catch {}
  return process.platform === "win32" ? value.toLowerCase() : value;
}
function inside(root, file) {
  const rel = path.relative(path.resolve(root), path.resolve(file));
  return !rel || !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`);
}
function fail(code, message) { throw Object.assign(new Error(message), { code }); }
function bytes(file, max = 1024 * 1024) {
  const before = fs.lstatSync(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size > max) fail("LARP_INVALID_FILE", `Invalid Larp data file: ${file}`);
  const data = fs.readFileSync(file), after = fs.statSync(file);
  if (data.length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ino !== before.ino) {
    fail("LARP_FILE_CHANGED", `Larp data changed during read: ${file}`);
  }
  return data;
}
const text = file => textDecoder.decode(bytes(file)).replace(/^\uFEFF/, "");
const json = file => JSON.parse(text(file));
function isConfig(config) {
  return config?.platform === "pcports" && config.pc_port_game === PROVIDER &&
    config.achievement_source?.provider === PROVIDER && String(config.appid).toLowerCase() === APPID;
}
function isLauncherRoot(root) {
  try { return fs.readdirSync(root).some(name => /^AmericasLauncher\.exe$/i.test(name)); } catch { return false; }
}
function executableFile(file) {
  try {
    const stat = fs.lstatSync(file); if (!stat.isFile() || stat.isSymbolicLink()) return false;
    const fd = fs.openSync(file, "r"), header = Buffer.alloc(2);
    try { return fs.readSync(fd, header, 0, 2, 0) === 2 && header.toString("ascii") === "MZ"; }
    finally { fs.closeSync(fd); }
  } catch { return false; }
}
function localData(options) {
  return options.localAppDataPath || process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share");
}
function xmlValue(xml, name) { return new RegExp(`<${name}\\b[^>]*>([^<]+)</${name}>`, "i").exec(xml)?.[1]?.trim() || ""; }
function xmlAttribute(xml, element, attribute) {
  const tag = new RegExp(`<${element}\\b[^>]*>`, "i").exec(xml)?.[0] || "";
  return new RegExp(`\\b${attribute}="([^"]+)"`, "i").exec(tag)?.[1] || "";
}
function pngs(data) {
  const signature = Buffer.from("89504e470d0a1a0a", "hex"), result = new Map();
  for (let start = data.indexOf(signature); start >= 0; start = data.indexOf(signature, start + 1)) {
    let at = start + 8;
    while (at + 12 <= data.length) {
      const size = data.readUInt32BE(at);
      if (size > 8 * 1024 * 1024 || at + 12 + size > data.length) break;
      const type = data.toString("ascii", at + 4, at + 8); at += size + 12;
      if (type !== "IEND") continue;
      const image = data.subarray(start, at);
      const sha = crypto.createHash("sha1").update(`blob ${image.length}\0`).update(image).digest("hex");
      result.set(sha, image); break;
    }
  }
  return result;
}
function metadata(modFile) {
  const stat = fs.statSync(modFile), key = JSON.stringify([canonical(modFile), stat.size, stat.mtimeMs, stat.ctimeMs]);
  if (modCache.has(key)) return modCache.get(key);
  const data = bytes(modFile, 32 * 1024 * 1024);
  const sha256 = crypto.createHash("sha256").update(data).digest("hex");
  if (data.toString("ascii", 0, 2) !== "MZ" || !definitions.supportedDllSha256.includes(sha256)) {
    fail("LARP_MOD_UNSUPPORTED", `Unsupported Achievements.dll version: ${modFile}`);
  }
  const images = pngs(data);
  const entries = definitions.achievements.map(row => {
    const image = images.get(row.iconGitSha);
    if (!image || image.length !== row.iconSize || !data.includes(Buffer.from(row.title)) || !data.includes(Buffer.from(row.description))) {
      fail("LARP_MOD_INCOMPLETE", `The achievement mod is missing verified data for ID ${row.id}`);
    }
    return { name: String(row.id), displayName: { russian: row.title, ...(row.englishTitle ? { english: row.englishTitle } : {}) },
      description: { russian: row.description, ...(row.englishDescription ? { english: row.englishDescription } : {}) },
      gamerscore: row.gamerscore, icon: `img/${row.id}.png`, icon_gray: `img/${row.id}.png`, image };
  });
  if (modCache.size >= 4) modCache.delete(modCache.keys().next().value);
  const result = { entries, sha256 }; modCache.set(key, result); return result;
}
function runnerFor(config, appData) {
  const id = String(config.OneClickRunnerId || config.SelectedRunnerId || "").toLowerCase();
  const known = {
    "cnf:community": ["CnfCommunityFolder", "CNF-Larp-Community"],
    "cnf": ["CnfFolder", "CNF-Larp"], "cnf:official": ["CnfFolder", "CNF-Larp"],
    "cnf:amd": ["CnfAmdFolder", "CNF-Larp-AMD"], "revictory": ["ReVIctoryFolder", "victory"],
  };
  if (!known[id]) fail("LARP_RUNNER_UNSUPPORTED", `The configured runner '${id || "none"}' is not a supported Larp mod runner`);
  const [field, folder] = known[id];
  return { id, root: config[field] ? path.resolve(config[field]) : path.join(appData, folder) };
}
function progressDirectory(runnerRoot, launcherHome, runnerId, appData, options) {
  const file = path.join(launcherHome, "launch-options.json");
  const runnerOptions = fs.existsSync(file) ? json(file)[runnerId] : null;
  const env = runnerOptions?.Env || {};
  const entry = Object.entries(env).find(([key]) => key.toUpperCase() === "VICTORY_ACH_DIR");
  let value = entry ? String(entry[1] || "") : String(options.env?.VICTORY_ACH_DIR ?? process.env.VICTORY_ACH_DIR ?? "");
  const script = path.join(runnerRoot, "bin", "launch.ps1");
  if (fs.existsSync(script)) {
    const assignment = text(script).split(/\r?\n/).filter(line => /^\s*\$env:VICTORY_ACH_DIR\s*=/i.test(line));
    if (assignment.length) {
      const literal = /^\s*\$env:VICTORY_ACH_DIR\s*=\s*(['"])([^'"$`]+)\1\s*$/i.exec(assignment.at(-1));
      const joined = /^\s*\$env:VICTORY_ACH_DIR\s*=\s*Join-Path\s+\$here\s+(['"])([^'"$`]+)\1\s*$/i.exec(assignment.at(-1));
      if (!literal && !joined) fail("LARP_PROGRESS_UNRESOLVED", "The runner overrides VICTORY_ACH_DIR with an unsupported expression");
      value = literal ? literal[2] : path.join(runnerRoot, joined[2]);
    }
  }
  return value ? path.resolve(runnerRoot, value) : path.join(appData, "victory", "Achievements");
}
function detectGame(root, options = {}) {
  if (!isLauncherRoot(root)) return null;
  if (!executableFile(path.join(root, "AmericasLauncher.exe"))) fail("LARP_LAUNCHER_INVALID", "AmericasLauncher.exe is missing or invalid");
  const appData = localData(options), home = path.join(appData, "AmericasLauncher");
  const configFile = path.join(home, "config.json"), config = json(configFile);
  const runner = runnerFor(config, appData), installRoot = path.resolve(String(config.GameFolder || ""));
  const runnerExecutable = [path.join(runner.root, "bin", "larp.exe"), path.join(runner.root, "larp.exe")].find(executableFile);
  if (!runnerExecutable) fail("LARP_RUNNER_MISSING", `The configured Larp runner is missing: ${runner.root}`);
  if (!config.GameFolder) fail("LARP_GAME_MISSING", "Choose the game folder in AmericasLauncher first");
  if (!path.isAbsolute(config.GameFolder)) fail("LARP_GAME_MISMATCH", "AmericasLauncher must point to an absolute game folder");
  const manifestFile = path.join(installRoot, "MicrosoftGame.Config"), manifest = text(manifestFile);
  const titleId = xmlValue(manifest, "TitleId").toLowerCase(), title = xmlAttribute(manifest, "ShellVisuals", "DefaultDisplayName");
  if (titleId !== APPID || title !== definitions.title) fail("LARP_GAME_UNSUPPORTED", "The launcher's game is not supported by this achievement mod");
  const executableName = xmlAttribute(manifest, "Executable", "Name");
  const gameExecutable = path.resolve(installRoot, executableName);
  if (!executableName || !inside(installRoot, gameExecutable) || config.GameExe && !samePath(config.GameExe, gameExecutable)) {
    fail("LARP_GAME_MISMATCH", "The launcher executable does not match the game manifest");
  }
  const gameDirFile = path.join(runner.root, "game-dir.txt");
  if (fs.existsSync(gameDirFile) && !samePath(text(gameDirFile).trim(), installRoot)) {
    fail("LARP_RUNNER_GAME_MISMATCH", "The runner and launcher point to different game folders");
  }
  const mod = path.join(runner.root, "mods", "Achievements.dll");
  if (!fs.existsSync(mod)) fail("LARP_MOD_MISSING", `Achievements.dll is missing from the configured runner: ${runner.root}`);
  const progressFile = path.join(progressDirectory(runner.root, home, runner.id, appData, options), "progress.txt");
  const identityFiles = [configFile, manifestFile, mod, gameExecutable, runnerExecutable, path.join(root, "AmericasLauncher.exe"), gameDirFile,
    path.join(home, "launch-options.json"), path.join(runner.root, "bin", "launch.ps1")];
  for (const file of [...identityFiles, root, installRoot, runner.root, path.dirname(mod), progressFile]) {
    if (options.isBlocked?.(file)) fail("LARP_PATH_BLOCKED", `Blocked Larp source: ${file}`);
  }
  metadata(mod);
  return { appid: APPID, title, name: title, platform: "pcports", provider: PROVIDER,
    installRoot, discoveryRoot: path.resolve(root), launcherRoot: path.resolve(root), runnerRoot: runner.root,
    runnerId: runner.id, runnerExecutable, mod, gameExecutable, executable: executableName, progressFile, identityFiles, portable: false };
}
function fingerprint(game) {
  return JSON.stringify([PROVIDER, game.progressFile, ...game.identityFiles.map(file => {
    try { const s = fs.statSync(file); return [file, s.size, s.mtimeMs, s.ctimeMs]; } catch { return [file, null]; }
  })]);
}
async function validateExecutable(game) {
  const stat = fs.statSync(game.gameExecutable), key = JSON.stringify([canonical(game.gameExecutable), stat.size, stat.mtimeMs, stat.ctimeMs]);
  let hash = executableCache.get(key);
  if (!hash) {
    const h = crypto.createHash("sha256");
    for await (const chunk of fs.createReadStream(game.gameExecutable)) h.update(chunk);
    const after = fs.statSync(game.gameExecutable);
    if (stat.size !== after.size || stat.mtimeMs !== after.mtimeMs || stat.ctimeMs !== after.ctimeMs) fail("LARP_FILE_CHANGED", "Game executable changed during validation");
    hash = h.digest("hex");
    if (executableCache.size >= 8) executableCache.delete(executableCache.keys().next().value);
    executableCache.set(key, hash);
  }
  if (!hash.startsWith(definitions.executableSha256Prefix)) fail("LARP_GAME_BUILD_UNSUPPORTED", "This game executable build is not supported by the achievement mod");
  return hash;
}
function progressPath(config) { return String(config?.pc_port_progress_file || config?.save_path || "").trim(); }
function changedWrite(file, value) {
  try { if (JSON.stringify(json(file)) === JSON.stringify(value)) return false; } catch (error) { if (error.code !== "ENOENT") throw error; }
  writeJsonAtomicSync(file, value, { backup: true }); return true;
}
async function generateConfig(game, configsDir, options = {}) {
  const cancelled = () => options.isCancelled?.() === true;
  if (cancelled()) fail("LARP_CANCELLED", "Larp generation cancelled");
  const contextFingerprint = fingerprint(game);
  const executableHash = await validateExecutable(game), { entries, sha256 } = metadata(game.mod);
  if (fingerprint(game) !== contextFingerprint) fail("LARP_CONTEXT_CHANGED", "The launcher configuration changed during generation; rescan the launcher folder");
  fs.mkdirSync(configsDir, { recursive: true });
  const existing = fs.readdirSync(configsDir).filter(f => f.endsWith(".json")).map(file => {
    try { return { file, data: json(path.join(configsDir, file)) }; } catch { return null; }
  }).find(entry => entry && isConfig(entry.data) && samePath(progressPath(entry.data), game.progressFile));
  const scope = crypto.createHash("sha256").update(canonical(game.progressFile)).digest("hex").slice(0, 12);
  const schemaDir = path.join(configsDir, "schema", "pcports", APPID, scope);
  const schemaFile = path.join(schemaDir, "achievements.json");
  let old = [];
  try { old = json(schemaFile); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (!Array.isArray(old)) fail("LARP_SCHEMA_INVALID", "Existing Larp schema is invalid");
  const oldById = new Map(old.map(row => [row.name, row]));
  fs.mkdirSync(path.join(schemaDir, "img"), { recursive: true });
  const schema = entries.map(({ image, ...row }) => {
    const previous = oldById.get(row.name);
    const result = { ...previous, ...row, displayName: { ...previous?.displayName, ...row.displayName },
      description: { ...previous?.description, ...row.description } };
    const target = path.join(schemaDir, row.icon);
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(image)) fs.writeFileSync(target, image);
    return result;
  });
  if (cancelled()) fail("LARP_CANCELLED", "Larp generation cancelled");
  const schemaUpdated = changedWrite(schemaFile, schema);
  let name = existing ? path.basename(existing.file, ".json") : sanitizeConfigName(`${game.title} (PC Port)`);
  if (!existing) { const base = name; for (let suffix = 2; fs.existsSync(path.join(configsDir, `${name}.json`)); suffix++) name = `${base} [${suffix}]`; }
  const previous = existing ? json(path.join(configsDir, existing.file)) : {};
  // Launch Xbox code through its configured launcher; track the game process, not the launcher.
  const config = { ...previous, name, displayName: game.title, appid: APPID, platform: "pcports", config_path: schemaDir,
    pc_port_game: PROVIDER, pc_port_install_root: game.installRoot, pc_port_progress_file: game.progressFile,
    pc_port_launcher_root: game.launcherRoot, pc_port_runner_root: game.runnerRoot, pc_port_runner_id: game.runnerId,
    pc_port_runner_executable: game.runnerExecutable, pc_port_game_executable: game.gameExecutable,
    pc_port_identity_files: game.identityFiles,
    pc_port_mod_file: game.mod, pc_port_metadata_source: definitions.source, pc_port_mod_sha256: sha256,
    pc_port_english_source: definitions.englishSource?.url || "",
    pc_port_executable_sha256: executableHash, save_path: game.progressFile,
    achievement_source: { provider: PROVIDER, version: 1 }, game_path: game.installRoot,
    executable: previous.executable || path.join(game.launcherRoot, "AmericasLauncher.exe"),
    process_name: previous.process_name || path.basename(game.runnerExecutable), language: previous.language || "english" };
  const configUpdated = changedWrite(path.join(configsDir, `${name}.json`), config);
  return { ...config, config, created: !existing, configUpdated, schemaUpdated, schemaDir };
}
function readSnapshot(file, previous = {}, options = {}) {
  try {
    const source = text(file), snapshot = { ...previous }, seen = new Set();
    let header = false;
    for (const line of source.split(/\r?\n/)) {
      const value = line.trim(); if (!value) continue;
      if (value.startsWith("#")) { if (/^#\s*id\s+percent\s+unlocked_unix\s*$/i.test(value)) header = true; continue; }
      const match = /^(\d+)\s+(\d+)\s+(\d+)$/.exec(value);
      if (!match) fail("LARP_PROGRESS_INVALID", "Invalid Larp achievement progress record");
      const id = Number(match[1]), percent = Number(match[2]), seconds = Number(match[3]);
      if (!Number.isSafeInteger(id) || id < 1 || id > definitions.achievements.length || seen.has(id) ||
          percent > 100 || !Number.isSafeInteger(seconds) || seconds < 0 || seconds > 8640000000000 || percent < 100 && seconds !== 0) {
        fail("LARP_PROGRESS_INVALID", "Invalid or duplicate Larp achievement progress values");
      }
      seen.add(id);
      const name = String(id), old = previous[name] || {}, earned = old.earned === true || old.earned === 1 || percent === 100;
      snapshot[name] = { ...old, earned, earned_time: earned ? old.earned_time || seconds * 1000 : 0,
        progress: Math.max(Number(old.progress) || 0, percent), max_progress: 100 };
    }
    if (!header && !seen.size) fail("LARP_PROGRESS_INVALID", "Empty Larp progress file; keeping the previous snapshot");
    for (const row of definitions.achievements) snapshot[String(row.id)] ||= { earned: false, earned_time: 0, progress: 0, max_progress: 100 };
    return { valid: true, snapshot };
  } catch (error) { return { valid: false, missing: error.code === "ENOENT", snapshot: previous, error: error.message }; }
}
function loadConfigSnapshot(config, previous = {}) {
  if (!isConfig(config)) return { valid: false, snapshot: previous, error: "Invalid Larp config identity" };
  return readSnapshot(progressPath(config), previous);
}
function matchesProcess(config, processInfo) {
  if (!isConfig(config)) return false;
  const command = String(processInfo?.cmd || processInfo?.command || "");
  const actual = require("./ps4-recomp-executables").commandExecutable(processInfo || {}) || processInfo?.path;
  if (!actual || !samePath(actual, config.pc_port_runner_executable)) return false;
  const args = [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(match => match[1] ?? match[2] ?? match[3]);
  const run = args.findIndex((value, index) => index > 0 && value.toLowerCase() === "run");
  return run >= 0 && samePath(args[run + 1], config.pc_port_game_executable);
}
module.exports = { PROVIDER, APPID, isConfig, isLauncherRoot, detectGame, metadata, fingerprint, generateConfig,
  samePath, inside, progressPath, readSnapshot, loadConfigSnapshot, matchesProcess, definitions };
