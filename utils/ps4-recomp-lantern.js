"use strict";

// Lantern's installed package contract. Read settings and file headers only;
// never run the launcher, engine, or a script while discovering an installation.
const fs = require("fs"), path = require("path"), os = require("os");
const { regular, directory, text, readSettings } = require("./ps4-recomp-installation");
const { executableFile, matchesPathOptions } = require("./ps4-recomp-executables");
const { samePath, inside } = require("./pc-ports");
const { getProcessExecutableNames } = require("./process-name-utils");

function isPackage(root) {
  if (!directory(root)) return false;
  try {
    const pkg = JSON.parse(text(path.join(root, "package.json"), 65536));
    return typeof pkg.engine === "string" && /^lantern(?:[-_][a-z0-9._-]+)?$/i.test(pkg.engine) &&
      typeof pkg.version === "string" && /^v?\d+\.\d+\.\d+(?:[-.][a-z0-9.-]+)?$/i.test(pkg.version);
  } catch { return false; }
}
function nativeFile(root, file, script = false) {
  if (!inside(root, file) || !regular(file)) return false;
  let current = root;
  for (const part of path.relative(root, file).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) return false;
  }
  const fd = fs.openSync(file, "r"), bytes = Buffer.alloc(20);
  try { if (fs.readSync(fd, bytes, 0, bytes.length, 0) < bytes.length) return false; }
  finally { fs.closeSync(fd); }
  return script && bytes.toString("ascii", 0, 2) === "#!" ||
    bytes.readUInt32LE(0) === 0x464c457f && bytes[4] === 2 && bytes[5] === 1 && bytes.readUInt16LE(18) === 62;
}
function expand(value, root, env, home) {
  if (typeof value !== "string" || !value.trim()) return "";
  let result = value.trim().replace(/^~(?=$|[\\/])/, home)
    .replace(/%([^%]+)%/g, (all, key) => env[key] || all);
  if (/[\0\r\n]/.test(result) || /%[^%]+%/.test(result)) throw new Error("Unresolved Lantern Engine path setting");
  return path.resolve(root, result);
}
function resolve(root, { identity, platform = process.platform, env = process.env, home = os.homedir(), isBlocked } = {}) {
  if (!isPackage(root) || isBlocked?.(root)) return null;
  const native = platform === "linux" && ["engine/out", "out"].some(folder => nativeFile(root, path.join(root, folder, "bb-probe")));
  const runtimeRoots = ["engine/out", "out"].filter(folder => {
    const runtime = path.join(root, folder, native ? "bb-probe" : "bb-probe.exe");
    const start = path.join(root, folder, native ? "bb-start" : "bb-start.exe");
    return native ? nativeFile(root, runtime) && nativeFile(root, start, true) : executableFile(root, runtime) && executableFile(root, start);
  });
  if (!runtimeRoots.length) throw new Error("Lantern Engine runtime is missing or incomplete; keep the installed engine/out files together");
  // The package itself prefers engine/out over an old top-level out directory.
  const runtimeRoot = path.join(root, runtimeRoots[0]);
  const configRoot = platform === "win32" ? env.APPDATA || path.join(home, "AppData", "Roaming") : env.XDG_CONFIG_HOME || path.join(home, ".config");
  const files = ["Lantern Engine", "bbport-launcher"].map(name => path.join(configRoot, name, "settings.json"));
  const settingsFile = files.find(regular) || files[0];
  // A damaged new settings file must not fall through to a stale legacy copy.
  const hasSettings = regular(settingsFile);
  const cfg = hasSettings ? readSettings(settingsFile) : {};
  const configuredPort = expand(cfg.port_dir, root, env, home);
  if (configuredPort && !samePath(configuredPort, root)) throw new Error("Lantern Engine settings select a different installation; add that package folder instead");
  const extra = {};
  for (const match of String(cfg.extra_env || "").matchAll(/(?:^|\s)(BB_(?:GAME|USER|DATA)_DIR)=(?:"([^"]*)"|'([^']*)'|([^\s]+))/g))
    extra[match[1]] = match[2] ?? match[3] ?? match[4];
  const dataRoot = expand(extra.BB_DATA_DIR || env.BB_DATA_DIR, root, env, home) || root;
  const savesRoot = expand(cfg.user_dir, root, env, home) || path.join(dataRoot, "user");
  const profiles = String(cfg.player_profiles || "").split("|").map(value => value.trim()).filter(Boolean);
  const selected = typeof cfg.player_profile === "string" ? cfg.player_profile : "";
  let profile = selected && profiles.some(value => value.toLowerCase() === selected.toLowerCase()) ? selected : "Main";
  if (profile.toLowerCase() === "main") profile = "Main";
  if (profile !== "Main" && (profile.length > 32 || !/^[\p{L}\p{N} _-]+$/u.test(profile) || profile.trim() !== profile))
    throw new Error("Invalid Lantern Engine player profile name");
  const userRoot = expand(extra.BB_USER_DIR || (!hasSettings ? env.BB_USER_DIR : ""), root, env, home) ||
    (profile === "Main" ? savesRoot : path.join(savesRoot, "profiles", profile));
  const remembered = path.join(runtimeRoot, "game_dir.txt");
  // The launcher owns game_dir; the shell entry point remembers its last dump.
  // Never guess a neighbouring game just because it has a familiar directory name.
  const gameRoot = expand(extra.BB_GAME_DIR || cfg.game_dir || (!hasSettings ? env.BB_GAME_DIR : "") || text(remembered, 8192).trim(), root, env, home);
  if ([gameRoot, userRoot, dataRoot, settingsFile].some(file => file && isBlocked?.(file))) return null;
  if (gameRoot && identity?.(gameRoot)?.ps4_recomp_title_id !== "CUSA03173")
    throw new Error("Lantern Engine requires its original Bloodborne CUSA03173 dump; check the selected game folder");
  const runtime = path.join(runtimeRoot, native ? "bb-probe" : "bb-probe.exe");
  const launchers = native ? ["Lantern Engine"] : ["Bloodborne.exe", "Lantern Engine.exe", "Bloodborne Launcher.exe"];
  const entry = launchers.find(name => native ? nativeFile(root, path.join(root, name)) : executableFile(root, path.join(root, name))) || "";
  // --play uses the GUI's saved profile/settings on both OSes. Do not start the
  // raw runtime or a shell wrapper with an incomplete environment instead.
  return { port: "lantern", env: "BB", hasRunner: false, script: "", launcher: entry,
    settingsFile, settingsFiles: [...files, remembered, path.join(root, "package.json")],
    identityFiles: ["package.json", "lantern.ini", "bbport.ini", ...launchers,
      ...["engine/out", "out"].flatMap(folder => ["bb-probe", "bb-probe.exe", "bb-start", "bb-start.exe", "game_dir.txt"].map(name => `${folder}/${name}`))],
    lanternEnvironment: { gameRoot, userRoot, dataRoot, logRoot: userRoot, logFiles: [], logDirectories: [], userId: "", env: {} },
    lanternRuntime: runtime, lanternProfile: profile,
    lanternArguments: entry && entry !== "Bloodborne.exe" ? "--play" : "", allowRunnerGameDefault: false };
}
function commandMatches(entry, runtime) {
  if (typeof entry.path === "string" && path.isAbsolute(entry.path) && !/^wine(?:64)?(?:-preloader)?$/i.test(path.basename(entry.path)))
    return samePath(entry.path, runtime);
  const normalize = value => process.platform === "win32" ? value.toLowerCase() : value;
  const cmd = normalize(String(entry.cmd || entry.command || "").trim());
  return [runtime, `"${runtime}"`, `'${runtime}'`, JSON.stringify(runtime)]
    .map(normalize)
    .some(prefix => cmd.startsWith(prefix) && (!cmd[prefix.length] || /\s/.test(cmd[prefix.length])));
}
function mergedGameMatches(config, value, runtime) {
  if (!value || !path.isAbsolute(value)) return false;
  if (samePath(value, config.ps4_recomp_game_root)) return true;
  // Lantern creates its private mod view in engine/out/mod-game-*. Its app0
  // differs from the original dump even for normal patched launches. Accept
  // only that owned view and the same original SFO, never an arbitrary game.
  if (!samePath(path.dirname(value), path.dirname(runtime)) || !/^mod-game-[a-z0-9_-]+$/i.test(path.basename(value))) return false;
  try {
    const original = path.join(config.ps4_recomp_game_root, "sce_sys/param.sfo"), merged = path.join(value, "sce_sys/param.sfo");
    if (samePath(fs.realpathSync(original), fs.realpathSync(merged))) return true;
    const a = fs.statSync(original), b = fs.statSync(merged);
    return a.isFile() && b.isFile() && a.size === b.size && a.size <= 1024 * 1024 && fs.readFileSync(original).equals(fs.readFileSync(merged));
  } catch { return false; }
}
function matchesProcess(config, entry) {
  const runtime = config.ps4_recomp_runtime_executable;
  if (typeof runtime !== "string" || !path.isAbsolute(runtime) || !inside(config.ps4_recomp_install_root, runtime) ||
      !getProcessExecutableNames(config.process_name).includes(String(entry.name || "").toLowerCase()) || !commandMatches(entry, runtime)) return false;
  const command = String(entry.cmd || entry.command || "");
  const app0 = /(?:^|\s)--app0(?=\s|=|$)(?:\s+|=)?(?:"([^"]*)"|'([^']*)'|(\S+))?/i.exec(command);
  const selected = app0 && (app0[1] ?? app0[2] ?? app0[3]);
  if (app0 && !mergedGameMatches(config, selected, runtime)) return false;
  return matchesPathOptions(command, { user: config.ps4_recomp_user_root, app0: selected || config.ps4_recomp_game_root });
}
function discoveryRoot(file, { watchRoot } = {}) {
  if (!/^(?:package\.json|lantern\.ini|bbport\.ini|Lantern Engine(?:\.exe)?|Bloodborne\.exe|bb-(?:probe|start)(?:\.exe)?|game_dir\.txt)$/i.test(path.basename(file))) return "";
  let root = path.dirname(file);
  for (let depth = 0; depth < 4; depth++, root = path.dirname(root)) {
    if (watchRoot && !inside(watchRoot, root)) break;
    if (isPackage(root)) return root;
    if (root === path.dirname(root)) break;
  }
  return "";
}
module.exports = { isPackage, resolve, matchesProcess, discoveryRoot };
