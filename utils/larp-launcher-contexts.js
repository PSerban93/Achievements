"use strict";

// Resolve declared launch settings only. Never execute a launcher or a script.
const fs = require("fs"), path = require("path"), os = require("os");
const americas = require("./americas-launcher-contexts");
const toml = require("smol-toml");
const relevant = new Set(["LARP_DATA_DIR", "LARP_MODS_DIR", "LARP_NO_MODS", "ACH_DIR", "VICTORY_ACH_DIR"]);
const bindingCache = new Map();
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
function allowed(file, options = {}) {
  if (options.isBlocked?.(file)) fail("LARP_PATH_BLOCKED", `Blocked Larp source: ${file}`);
  for (let at = path.resolve(file); ; at = path.dirname(at)) {
    try { if (fs.lstatSync(at).isSymbolicLink()) fail("LARP_INVALID_FILE", `Linked Larp source: ${at}`); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (path.dirname(at) === at) break;
  }
}
function text(file, options = {}) {
  allowed(file, options);
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) fail("LARP_INVALID_FILE", `Invalid Larp configuration: ${file}`);
  return fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
}
function json(file, options) { return JSON.parse(text(file, options)); }
function executable(file) {
  if (!fs.existsSync(file)) return false;
  try { return require("./recomp-launcher-installation").executable(file, { platform: "win32" }); } catch { return false; }
}
function canonical(file) {
  let value = path.resolve(file); try { value = fs.realpathSync.native(value); } catch {}
  return process.platform === "win32" ? value.toLowerCase() : value;
}
function same(a, b) { return !!a && !!b && canonical(a) === canonical(b); }
function inherited(options) {
  return Object.fromEntries(Object.entries(options.env || process.env).filter(([k]) => relevant.has(k.toUpperCase())).map(([k, v]) => [k.toUpperCase(), String(v)]));
}
function lmbVersion(root, options = {}) {
  // The runtime's metadata wins over a stale BUILD.txt in the enclosing folder.
  const file = path.join(root, "bin", "version.json");
  if (!fs.existsSync(file)) return null;
  const value = json(file, options);
  if (![value.release_api, value.fallback_release_api].some(url => typeof url === "string" && /\/larp-more-better\/larp-more-better\/releases\//.test(url))) return null;
  return { file, version: String(value.version || "").replace(/^v/, "") };
}
function kind(root) {
  try {
    if (executable(path.join(root, "AmericasLauncher.exe"))) return "americas";
    if (executable(path.join(root, "vodka-launcher.exe"))) return "vodka";
    if (executable(path.join(root, "larp-launcher.exe")) && lmbVersion(root)) return "lmb";
    if (executable(path.join(root, "WingVIn.exe"))) return "wingvin";
  } catch {}
  return "";
}
function absolute(value, label) {
  if (typeof value !== "string" || !path.isAbsolute(value) || /[\0\r\n]/.test(value)) fail("LARP_PROGRESS_UNRESOLVED", `Invalid ${label} in launcher settings`);
  return path.resolve(value);
}
function mods(context, options) {
  const dirs = [context.env.LARP_MODS_DIR && path.resolve(context.workingDirectory, context.env.LARP_MODS_DIR),
    path.join(path.dirname(context.runnerExecutable), "mods")].filter(Boolean);
  const unique = [...new Map(dirs.map(dir => [canonical(dir), dir])).values()];
  context.modDirs = unique;
  context.identityFiles.push(...unique.map(dir => path.join(dir, "Achievements.dll")));
  context.mod = null;
  if (context.env.LARP_NO_MODS?.trim() === "1") return;
  // Runtime loaders search the configured extra directory before beside the EXE.
  for (const dir of unique) {
    const file = path.join(dir, "Achievements.dll"); allowed(file, options);
    if (fs.existsSync(file)) { context.mod = file; return; }
  }
}
function read(root, options = {}) {
  root = path.resolve(root); allowed(root, options);
  const type = kind(root), local = options.localAppDataPath || process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share");
  if (!type) return { contexts: [], errors: [], identityFiles: [] };
  if (type === "americas") {
    const found = americas.read(root, local, { ...options, includeNative: true });
    return { ...found, contexts: found.contexts.map(context => ({ ...context, launcherKind: type,
      launcherRoot: root, launcherExecutable: path.join(root, "AmericasLauncher.exe"), gameFolder: found.config.GameFolder,
      gameExecutable: found.config.GameExe, required: [found.config.SelectedRunnerId, found.config.OneClickRunnerId].includes(context.runnerId),
      identityFiles: [...found.identityFiles], native: nativeCapability(context.runnerRoot, context.runnerExecutable, options) })) };
  }
  if (type === "wingvin") return readWingvin(root, options);
  const env = inherited(options);
  let context;
  if (type === "vodka") {
    const roaming = options.roamingAppDataPath || process.env.APPDATA || local;
    const portable = path.join(root, "launcher-config.json");
    const marker = path.join(root, "vodka-portable.txt");
    const file = fs.existsSync(portable) || fs.existsSync(marker) ? portable : path.join(roaming, "app.skuza.vodka", "launcher-config.json");
    const cfg = json(file, options), paths = cfg.paths || {};
    const exe = absolute(paths.larpExe, "runtime path");
    if (!executable(exe)) fail("LARP_RUNNER_MISSING", "The runtime selected in Vodka Launcher is missing");
    env.LARP_DATA_DIR = absolute(paths.dataDir, "data path");
    if (cfg.launch?.disableNativeMods === true) env.LARP_NO_MODS = "1";
    else if (paths.modsDir) env.LARP_MODS_DIR = absolute(paths.modsDir, "mods path");
    context = { runnerId: "vodka", runnerRoot: root, runnerExecutable: exe, workingDirectory: path.dirname(exe),
      launcherKind: type, launcherRoot: root, launcherExecutable: path.join(root, "vodka-launcher.exe"),
      launchArgs: 'run "{gameExe}" --execute', gameFolder: absolute(paths.gameDir, "game path"),
      env, identityFiles: [file, marker, exe, path.join(root, "vodka-launcher.exe")], native: nativeCapability(root, exe, options) };
  } else {
    const file = path.join(root, "lmb.toml"), version = lmbVersion(root, options);
    if (!fs.existsSync(file)) fail("LARP_GAME_MISSING", "Choose the game folder in LarpMoreBetter first");
    const cfg = toml.parse(text(file, options)), overrides = cfg.overrides || {};
    // LMB Launcher explicitly sets data beside itself, then applies overrides.
    env.LARP_DATA_DIR = path.join(root, "data");
    for (const [k, value] of Object.entries(overrides)) if (relevant.has(k.toUpperCase())) {
      if (typeof value !== "string") fail("LARP_PROGRESS_UNRESOLVED", `Invalid Larp override: ${k}`);
      if (value) env[k.toUpperCase()] = value; else delete env[k.toUpperCase()];
    }
    const exe = path.join(root, "bin", "larp.exe");
    if (!executable(exe)) fail("LARP_RUNNER_MISSING", "LarpMoreBetter runtime is missing");
    const runners = [exe, path.join(root, "bin", "larp-znver5.exe")].filter(executable);
    context = { runnerId: "larp-more-better", runnerRoot: root, runnerExecutable: exe, workingDirectory: root,
      runtimeAlternatives: runners, launcherKind: type, launcherRoot: root, launcherExecutable: path.join(root, "larp-launcher.exe"),
      launcherArguments: "--play", launchArgs: 'run "{gameExe}" --execute', gameFolder: absolute(cfg.meta?.game_dir, "game path"),
      env, identityFiles: [file, version.file, ...runners, path.join(root, "larp-launcher.exe"), path.join(root, "recomplauncher.json")],
      native: /^0\.(?:[7-9]|[1-9]\d+)\./.test(version.version) || /^[1-9]\d*\./.test(version.version) };
  }
  for (const file of [context.gameFolder, context.runnerExecutable, ...context.identityFiles]) allowed(file, options);
  mods(context, options);
  return { contexts: [context], errors: [], identityFiles: context.identityFiles };
}
function wingvinSettings(root, options = {}) {
  // The folder is portable: settings, profiles and achievements stay beside the program.
  const settingsFile = path.join(root, "config.toml"), launcherFile = path.join(root, "gui.json");
  const game = fs.existsSync(settingsFile) ? toml.parse(text(settingsFile, options)).game : "";
  const profile = fs.existsSync(launcherFile) ? json(launcherFile, options).profile : null;
  if (profile != null && (typeof profile !== "string" || profile.length > 256)) fail("LARP_PROGRESS_UNRESOLVED", "Invalid WingVIn profile");
  return { game: typeof game === "string" ? game : "", profile: profile || "default" };
}
function readWingvin(root, options) {
  const { game, profile } = wingvinSettings(root, options), exe = path.join(root, "WingVIn.exe");
  if (!game) fail("LARP_GAME_MISSING", "Choose the game folder in WingVIn first");
  const identityFiles = [path.join(root, "config.toml"), path.join(root, "gui.json"), exe];
  for (const file of identityFiles) allowed(file, options);
  // The launcher runs the game in its own process, without the game's path in
  // the command line, so there is no launch template to match.
  return { errors: [], identityFiles, contexts: [{ runnerId: "WingVIn", runnerRoot: root, runnerExecutable: exe, workingDirectory: root,
    launcherKind: "wingvin", launcherRoot: root, launcherExecutable: exe, launchArgs: "", inProcess: true, profile,
    gameFolder: absolute(game, "game path"), env: {}, mod: null, identityFiles, native: true }] };
}
function nativeCapability(root, exe, options) {
  for (const dir of [...new Set([root, path.dirname(path.dirname(exe))])]) {
    try { const version = lmbVersion(dir, options); if (version && /^(?:0\.(?:[7-9]|[1-9]\d+)|[1-9]\d*\.\d+)\./.test(version.version)) return true; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return false;
}
function nativePaths(context, appid, options = {}) {
  if (context.launcherKind === "wingvin") return { json: path.join(context.runnerRoot, "state", "achievements.json"), txt: "" };
  const local = options.localAppDataPath || process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share");
  const base = context.env.LARP_DATA_DIR ? path.resolve(context.workingDirectory, context.env.LARP_DATA_DIR) : path.join(local, "larp", "data");
  return { json: path.join(base, appid.toUpperCase(), "achievements.json"), txt: path.join(base, appid.toUpperCase(), "achievements.txt") };
}
function identityFileState(file) {
  if (path.basename(file).toLowerCase() === "launcher-config.json") {
    try { const cfg = json(file); return [file, "vodka-settings", JSON.stringify({ paths: Object.fromEntries(
      ["gameDir", "larpExe", "dataDir", "modsDir"].map(key => [key, cfg.paths?.[key] || ""])), disableNativeMods: cfg.launch?.disableNativeMods === true })]; } catch {}
  }
  if (path.basename(file).toLowerCase() === "lmb.toml") {
    try { const cfg = toml.parse(text(file)); return [file, "lmb-settings", JSON.stringify({ game: cfg.meta?.game_dir,
      overrides: Object.fromEntries(Object.entries(cfg.overrides || {}).filter(([key]) => relevant.has(key.toUpperCase())).sort(([a],[b]) => a.localeCompare(b))) })]; } catch {}
  }
  // Only the game and profile matter; other launcher preferences change often.
  if (["config.toml", "gui.json"].includes(path.basename(file).toLowerCase()) && kind(path.dirname(file)) === "wingvin") {
    try { return [file, "wingvin-settings", JSON.stringify(wingvinSettings(path.dirname(file)))]; } catch {}
  }
  return americas.identityFileState(file);
}
function bindings(files) { return [...new Set(files)].map(file => ({ file, state: JSON.stringify(identityFileState(file)) })); }
function current(bindings) {
  return !Array.isArray(bindings) || bindings.every(binding => {
    let stamp;
    try { const stat = fs.statSync(binding.file); stamp = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`; } catch { stamp = "missing"; }
    let cached = bindingCache.get(binding.file);
    if (cached?.stamp !== stamp) {
      cached = { stamp, state: JSON.stringify(identityFileState(binding.file)) };
      if (bindingCache.size >= 256) bindingCache.delete(bindingCache.keys().next().value);
      bindingCache.set(binding.file, cached);
    }
    return cached.state === binding.state;
  });
}
module.exports = { kind, read, nativePaths, text, json, allowed, same, canonical, identityFileState, bindings, current };
