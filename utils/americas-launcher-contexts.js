"use strict";

const fs = require("fs"), path = require("path");
const { TextDecoder } = require("util");
const decoder = new TextDecoder("utf-8", { fatal: true });
const keys = new Set(["LARP_DATA_DIR", "LARP_MODS_DIR", "LARP_NO_MODS", "VICTORY_ACH_DIR", "ACH_DIR"]);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
function inside(root, file) {
  const rel = path.relative(root, file);
  return !rel || !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`);
}
function allowed(file, options) {
  if (options.isBlocked?.(file)) fail("LARP_PATH_BLOCKED", `Blocked AmericasLauncher source: ${file}`);
}
function text(file, options) {
  allowed(file, options);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) fail("LARP_INVALID_FILE", `Invalid launcher data: ${file}`);
  return decoder.decode(fs.readFileSync(file)).replace(/^\uFEFF/, "");
}
function isLauncherConfig(file) {
  return path.basename(file).toLowerCase() === "config.json" &&
    path.basename(path.dirname(file)).toLowerCase() === "americaslauncher";
}
function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
}
function identityFileState(file) {
  try {
    if (isLauncherConfig(file)) {
      const config = JSON.parse(text(file, {}));
      if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Invalid launcher config");
      // The launcher persists its playtime every minute in this same file.
      // All other fields remain significant, including future launch options.
      const { PlayTime, ...identity } = config;
      return [file, "launcher-config", stableValue(identity)];
    }
  } catch {}
  try {
    const stat = fs.statSync(file);
    return [file, stat.size, stat.mtimeMs, stat.ctimeMs];
  } catch { return [file, null]; }
}
function executable(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    const fd = fs.openSync(file, "r"), header = Buffer.alloc(2);
    try { return fs.readSync(fd, header, 0, 2, 0) === 2 && header.toString("ascii") === "MZ"; }
    finally { fs.closeSync(fd); }
  } catch { return false; }
}
function expand(value, sourceDir, config, options, identityFiles) {
  if (typeof value !== "string") fail("LARP_PROGRESS_UNRESOLVED", "Invalid launch environment value");
  let result = value.replaceAll("{sourceDir}", sourceDir).replaceAll("{gameFolder}", config.GameFolder || "")
    .replaceAll("{gameExe}", config.GameExe || "");
  result = result.replace(/\{file:([^}]+)\}/g, (_match, relative) => {
    const file = path.resolve(sourceDir, relative);
    if (!inside(sourceDir, file)) fail("LARP_PROGRESS_UNRESOLVED", "Launch option file leaves the runner source directory");
    identityFiles.push(file); return text(file, options).trim();
  });
  if (/[\u0000\r\n]/.test(result) || /\{[^}]*\}/.test(result)) fail("LARP_PROGRESS_UNRESOLVED", "Unresolved launcher environment expression");
  return result;
}
function environment(profile, config, runnerOptions, sourceDir, workDir, appData, options, identityFiles, legacy) {
  const env = {};
  for (const [key, value] of Object.entries(options.env || process.env)) if (keys.has(key.toUpperCase())) env[key.toUpperCase()] = String(value);
  const gpu = config.RunnerGpu?.[profile.id] || (/nvidia/i.test(profile.notes || "") ? "nvidia" : "amd");
  const preset = config.UseRecommended !== false && gpu !== "off" ? profile.recommended?.[gpu] || profile.recommended?.both : null;
  const values = [...(preset?.env || []).map(row => [row.name, row.value]), ...Object.entries(runnerOptions?.Env || {})];
  const configured = new Set();
  for (const [name, raw] of values) {
    const key = String(name).toUpperCase(); if (!keys.has(key)) continue;
    configured.add(key);
    if (raw === null) delete env[key]; else env[key] = expand(raw, sourceDir, config, options, identityFiles);
  }
  // This is a launcher setting outside runners.json, not an executable-name rule.
  if (profile.id === "vodka" && config.VodkaRoot && !configured.has("LARP_DATA_DIR")) {
    if (!path.isAbsolute(config.VodkaRoot)) fail("LARP_PROGRESS_UNRESOLVED", "Vodka data root must be absolute");
    env.LARP_DATA_DIR = path.join(config.VodkaRoot, "data");
  }
  if (legacy) {
    const script = path.join(sourceDir, "bin", "launch.ps1"); identityFiles.push(script);
    if (fs.existsSync(script)) for (const line of text(script, options).split(/\r?\n/)) {
      const assignment = /^\s*\$env:(LARP_DATA_DIR|LARP_MODS_DIR|LARP_NO_MODS|VICTORY_ACH_DIR|ACH_DIR)\s*=\s*(.*?)\s*$/i.exec(line);
      if (!assignment) continue;
      const literal = /^(['"])([^'"$`]+)\1$/.exec(assignment[2]);
      const joined = /^Join-Path\s+\$here\s+(['"])([^'"$`]+)\1$/i.exec(assignment[2]);
      if (!literal && !joined) fail("LARP_PROGRESS_UNRESOLVED", "The runner script uses an unsupported data-path expression");
      env[assignment[1].toUpperCase()] = literal ? literal[2] : path.resolve(sourceDir, joined[2]);
    }
  }
  return env;
}

function read(root, appData, options = {}) {
  const home = path.join(appData, "AmericasLauncher"), configFile = path.join(home, "config.json");
  const config = JSON.parse(text(configFile, options));
  if (!config || typeof config !== "object" || Array.isArray(config)) fail("LARP_INVALID_FILE", "Invalid AmericasLauncher config");
  const profileFile = path.join(root, "Data", "runners.json"), launchFile = path.join(home, "launch-options.json");
  const profiles = fs.existsSync(profileFile) ? JSON.parse(text(profileFile, options)) : [];
  if (!Array.isArray(profiles) || profiles.length > 128) fail("LARP_INVALID_FILE", "Invalid AmericasLauncher runner catalog");
  const launch = fs.existsSync(launchFile) ? JSON.parse(text(launchFile, options)) : {};
  if (!launch || typeof launch !== "object" || Array.isArray(launch)) fail("LARP_INVALID_FILE", "Invalid runner launch options");
  const identityFiles = [configFile, profileFile, launchFile, path.join(root, "AmericasLauncher.exe")];
  const contexts = [], errors = [], seen = new Set();
  const sources = config.CustomRunnersDir ? path.resolve(config.CustomRunnersDir) : home;
  if (config.CustomRunnersDir && !path.isAbsolute(config.CustomRunnersDir)) fail("LARP_RUNNER_UNSUPPORTED", "Runner source root must be absolute");
  const add = (profile, sourceDir, fallback, legacy = false) => {
    const id = profile?.id;
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9:_-]{0,80}$/i.test(id) || seen.has(id.toLowerCase())) return;
    seen.add(id.toLowerCase());
    try {
      allowed(sourceDir, options);
      const marker = path.join(sourceDir, ".al-exe.txt");
      const relative = !legacy && fs.existsSync(marker) ? text(marker, options).trim() : fallback;
      if (!relative) return;
      const exe = path.resolve(sourceDir, relative);
      if (!inside(sourceDir, exe) || path.extname(exe).toLowerCase() !== ".exe") fail("LARP_RUNNER_UNSUPPORTED", "Runner executable leaves its source directory");
      allowed(exe, options);
      identityFiles.push(marker, exe, path.join(path.dirname(exe), "mods", "Achievements.dll"), path.join(sourceDir, "mods", "Achievements.dll"));
      if (!executable(exe)) return;
      const workDir = legacy ? sourceDir : path.dirname(exe);
      const runnerOptions = Object.entries(launch).find(([name]) => name.toLowerCase() === id.toLowerCase())?.[1];
      const env = environment(profile, config, runnerOptions, sourceDir, workDir, appData, options, identityFiles, legacy);
      const directories = [env.LARP_MODS_DIR && path.resolve(workDir, env.LARP_MODS_DIR),
        path.join(path.dirname(exe), "mods"), ...(legacy ? [path.join(sourceDir, "mods")] : [])].filter(Boolean);
      const modDirs = [...new Map(directories.map(dir => [process.platform === "win32" ? dir.toLowerCase() : dir, dir])).values()];
      for (const dir of modDirs) { allowed(dir, options); identityFiles.push(path.join(dir, "Achievements.dll")); }
      if (env.LARP_NO_MODS?.trim() === "1" && !options.includeNative) return;
      const mods = modDirs.map(dir => path.join(dir, "Achievements.dll")).filter(file => fs.existsSync(file));
      if (!mods.length && !options.includeNative) {
        if ([config.SelectedRunnerId, config.OneClickRunnerId].includes(id)) errors.push({ root: sourceDir, runnerId: id,
          code: "LARP_MOD_MISSING", error: `Achievements.dll is missing for runner '${id}': ${modDirs[0]}` });
        return;
      }
      if (mods.length > 1 && !options.includeNative) fail("LARP_MOD_AMBIGUOUS", `More than one Achievements.dll would be loaded by '${id}'`);
      if (mods[0]) allowed(mods[0], options);
      contexts.push({ runnerId: id, runnerRoot: sourceDir, runnerExecutable: exe, workingDirectory: workDir,
        launchArgs: typeof profile.launchArgs === "string" ? profile.launchArgs : 'run "{gameExe}" --execute',
        mod: env.LARP_NO_MODS?.trim() === "1" ? null : mods[0] || null, env });
    } catch (error) { errors.push({ root: sourceDir, runnerId: id, code: error.code || "LARP_SETUP_PENDING", error: error.message }); }
  };
  for (const profile of profiles) if (typeof profile?.id === "string" && typeof profile.exe === "string" && profile.exe) {
    add(profile, path.join(sources, "sources", profile.id), profile.exe);
  }
  // Older dedicated pages do not publish profiles in runners.json. Keep their
  // existing configuration adapter, separate from generic source-built runners.
  const legacy = {
    "cnf:community": ["CnfCommunityFolder", "CNF-Larp-Community"], "cnf:official": ["CnfFolder", "CNF-Larp"],
    "cnf:amd": ["CnfAmdFolder", "CNF-Larp-AMD"], "revictory": ["ReVIctoryFolder", "victory"],
  };
  if (config.OneClickRunnerId === "cnf" || config.SelectedRunnerId === "cnf") legacy.cnf = legacy["cnf:official"];
  for (const [id, [field, folder]] of Object.entries(legacy)) {
    const dir = config[field] ? path.resolve(config[field]) : path.join(appData, folder);
    const rel = executable(path.join(dir, "bin", "larp.exe")) ? path.join("bin", "larp.exe") : "larp.exe";
    add({ id }, dir, rel, true);
  }
  contexts.sort((a, b) => {
    const rank = ctx => ctx.runnerId === config.SelectedRunnerId ? 0 : ctx.runnerId === config.OneClickRunnerId ? 1 : 2;
    return rank(a) - rank(b);
  });
  return { config, contexts, errors, identityFiles: [...new Set(identityFiles)], configFile, home };
}

function progressDirectory(context, kind, appData) {
  const clean = value => String(value || "").trim().replace(/^"|"$/g, "").trim();
  const env = context.env, root = context.workingDirectory;
  if (kind === "sumonoir" && Object.hasOwn(env, "ACH_DIR")) return path.resolve(root, env.ACH_DIR);
  const custom = kind === "sumonoir" ? "" : clean(env.VICTORY_ACH_DIR);
  if (custom) return path.resolve(root, custom);
  if (kind === "sumonoir") {
    const data = clean(env.LARP_DATA_DIR);
    return data ? path.resolve(root, data, "achievements") : path.join(appData, "larp", "achievements");
  }
  return path.join(appData, "victory", "Achievements");
}

function commandTokens(input) {
  if (Array.isArray(input)) return input.map(String);
  const source = String(input || ""), result = [];
  let token = "", quote = "", active = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (/\s/.test(ch) && !quote) { if (active) result.push(token); token = ""; active = false; continue; }
    if (ch === "\\" && quote !== "'") {
      let end = i; while (source[end] === "\\") end++;
      const count = end - i;
      if (source[end] === '"') {
        token += "\\".repeat(Math.floor(count / 2));
        if (count % 2) token += '"'; else quote = quote ? "" : '"';
        active = true; i = end; continue;
      }
      token += "\\".repeat(count); active = true; i = end - 1; continue;
    }
    if (ch === '"' && quote !== "'" || ch === "'" && (quote === "'" || !quote && !active)) {
      quote = quote ? "" : ch; active = true; continue;
    }
    token += ch; active = true;
  }
  if (quote) return [];
  if (active) result.push(token);
  return result;
}

module.exports = { read, progressDirectory, commandTokens, isLauncherConfig, identityFileState };
