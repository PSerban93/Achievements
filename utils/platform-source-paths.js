"use strict";
const fs = require("fs"), path = require("path");
const { parseWineRegistry } = require("./platform-source-contexts");

function within(root, file) {
  const relative = path.relative(root, file);
  return relative === "" || relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}
function registry(file) {
  try { return fs.statSync(file).size <= 16 * 1024 * 1024 ? parseWineRegistry(fs.readFileSync(file, "utf8")) : new Map(); }
  catch { return new Map(); }
}
function casePath(base, parts) {
  let current = base;
  for (let index = 0; index < parts.length; index++) {
    const name = parts[index];
    if (!name || name === ".") continue;
    if (name === ".." || /[\0]/.test(name)) throw new Error("Invalid guest path component");
    let names;
    try { names = fs.readdirSync(current); }
    catch { return path.join(current, ...parts.slice(index)); }
    const matches = names.filter(value => value.toLowerCase() === name.toLowerCase());
    if (!names.includes(name) && matches.length > 1) throw Object.assign(new Error("Guest path has ambiguous letter casing"), { code: "SOURCE_PATH_AMBIGUOUS" });
    current = path.join(current, names.includes(name) ? name : matches[0] || name);
  }
  return current;
}
function resolveGuestPath(context, value) {
  if (typeof value !== "string" || !value.trim() || /[\0\r\n]/.test(value)) return "";
  const raw = value.trim(), guest = /^([a-z]):[\\/](.*)$/i.exec(path.win32.normalize(raw));
  if (!guest) return path.isAbsolute(raw) ? raw : "";
  if (!context?.root) return "";
  let drive;
  try { drive = fs.realpathSync(path.join(context.root, "dosdevices", guest[1].toLowerCase() + ":")); } catch {}
  if (!drive && guest[1].toLowerCase() === "c") drive = path.join(context.root, "drive_c");
  return drive ? casePath(drive, guest[2].split(/[\\/]/)) : "";
}
function sourceIdentity(value) {
  let current = path.resolve(value);
  const missing = [];
  // Resolve an existing parent too: a save file may not exist yet underneath
  // a launcher symlink/junction that already identifies the physical prefix.
  while (true) {
    try { return path.join(fs.realpathSync(current), ...missing); } catch {}
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(value);
    missing.unshift(path.basename(current));
    current = parent;
  }
}
function sourceContains(root, file) {
  return !!root && !!file && (within(root, file) || within(sourceIdentity(root), sourceIdentity(file)));
}
function contextError(message, file, candidates = []) {
  return Object.assign(new Error(message), { code: "SOURCE_CONTEXT_AMBIGUOUS", details: {
    sourcePath: file, candidates: candidates.slice(0, 16).map(({ root, user }) => ({ root, user })),
  } });
}
function sourceContextForPath(input = "", options = {}) {
  if (options.sourceContext?.root) {
    assertSourcePath(options.sourceContext, input);
    return options.sourceContext;
  }
  if (process.platform === "win32" && !options.winePrefix && !options.wine_prefix) return null;
  const file = typeof input === "string" && input ? path.resolve(input) : "";
  const detected = require("./process-source-match").prefixForPath(file);
  const requested = options.winePrefix || options.wine_prefix || detected;
  if (requested) assertSourcePath({ root: requested }, file);
  const known = (options.sourceContexts || []).filter(context => context?.root &&
    (!requested || sourceIdentity(context.root) === sourceIdentity(requested)) &&
    [context.root, ...Object.values(context.folders || {})].some(root => sourceContains(root, file)));
  // A prefix root belongs to every profile. Only personal folders identify a
  // user; shared Public/ProgramData sources must not inherit an arbitrary one.
  const personal = known.map(context => {
    if ([context.folders?.PUBLIC, context.folders?.ProgramData].some(root => sourceContains(root, file))) return { context, score: 0 };
    const folders = ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "Documents"].map(key => context.folders?.[key]).filter(Boolean);
    const lexical = folders.filter(root => file && within(root, file));
    const resolved = folders.filter(root => sourceContains(root, file));
    return { context, score: lexical.length ? 2 : resolved.length ? 1 : 0 };
  });
  const bestScore = Math.max(0, ...personal.map(row => row.score));
  const matches = personal.filter(row => bestScore && row.score === bestScore).map(row => row.context);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw contextError("Achievement source belongs to multiple Wine contexts", file, matches);
  const roots = [...new Set(known.map(context => sourceIdentity(context.root)))];
  if (!requested && roots.length > 1) throw contextError("Achievement source belongs to multiple Wine contexts", file, known);
  const root = requested || roots[0];
  if (!root || !path.isAbsolute(root)) return null;
  const reg = registry(path.join(root, "user.reg"));
  const env = reg.get("environment") || new Map();
  const shell = new Map([...(reg.get("software\\microsoft\\windows\\currentversion\\explorer\\shell folders") || []),
    ...(reg.get("software\\microsoft\\windows\\currentversion\\explorer\\user shell folders") || [])]);
  const system = registry(path.join(root, "system.reg"));
  const context = { root, folders: {}, user: "" };
  assertSourcePath(context, file);
  const allUsers = system.get("software\\microsoft\\windows nt\\currentversion\\profilelist") || new Map();
  const systemShell = system.get("software\\microsoft\\windows\\currentversion\\explorer\\shell folders") || new Map();
  context.folders.ProgramData = resolveGuestPath(context, allUsers.get("programdata") || systemShell.get("common appdata") || "C:\\ProgramData");
  context.folders.PUBLIC = resolveGuestPath(context, "C:\\users\\Public");
  for (const key of ["PUBLIC", "ProgramData"]) {
    const folders = [...new Map(known.filter(c => c.folders?.[key]).map(c => [sourceIdentity(c.folders[key]), c.folders[key]])).values()];
    if (folders.length === 1) context.folders[key] = folders[0];
  }
  if ([context.folders.PUBLIC, context.folders.ProgramData].some(root => sourceContains(root, file))) {
    context.id = sourceIdentity(root) + "\0shared";
    context.scope = "prefix";
    return context;
  }
  const usersRoot = casePath(path.join(root, "drive_c"), ["users"]);
  const users = (() => { try { return fs.readdirSync(usersRoot, { withFileTypes: true }).filter(row => {
    if (/^(public|default(?: user)?|all users)$/i.test(row.name)) return false;
    try { return row.isDirectory() || row.isSymbolicLink() && fs.statSync(path.join(usersRoot, row.name)).isDirectory(); } catch { return false; }
  }).map(row => row.name); } catch { return []; } })();
  const usersForPath = users.filter(user => file && within(path.join(usersRoot, user), file));
  const named = env.get("userprofile") ? path.win32.basename(env.get("userprofile")) : "";
  const selected = usersForPath.length === 1 ? usersForPath[0] : users.find(user => user.toLowerCase() === named.toLowerCase()) || (users.length === 1 ? users[0] : "");
  if (!selected) throw contextError("Wine source user is ambiguous or unavailable", file, known.length ? known : users.map(user => ({ root, user })));
  context.user = selected;
  const profile = `C:\\users\\${selected}`;
  const registeredUser = named ? named.toLowerCase() === selected.toLowerCase() : users.length === 1;
  const folder = (key, fallback) => resolveGuestPath(context, String(registeredUser && shell.get(key) || fallback).replace(/%USERPROFILE%/gi, profile));
  context.folders.USERPROFILE = path.join(usersRoot, selected);
  context.folders.APPDATA = folder("appdata", profile + "\\AppData\\Roaming");
  context.folders.LOCALAPPDATA = folder("local appdata", profile + "\\AppData\\Local");
  context.folders.Documents = folder("personal", profile + "\\Documents");
  return context;
}
function assertSourcePath(context, file) {
  if (!file || typeof file !== "string") return;
  const detected = require("./process-source-match").prefixForPath(file);
  if (detected && sourceIdentity(detected) !== sourceIdentity(context.root)) throw Object.assign(new Error("Source path belongs to a different Wine prefix"), { code: "SOURCE_CONTEXT_MISMATCH" });
}
function sourceOptions(options = {}, hint = "") {
  const context = sourceContextForPath(options.sourcePath || hint || options.gameplayDbPath || options.applicationsRoot || options.storageDbPath || "", options);
  if (!context) return { ...options };
  for (const file of [options.gameplayDbPath, options.applicationsRoot, options.storageDbPath]) assertSourcePath(context, file);
  return { ...options, sourceContext: context,
    applicationsRoot: options.applicationsRoot || (context.folders?.LOCALAPPDATA ? casePath(context.folders.LOCALAPPDATA, ["GOG.com", "Galaxy", "Applications"]) : ""),
    storageDbPath: options.storageDbPath || (context.folders?.ProgramData ? casePath(context.folders.ProgramData, ["GOG.com", "Galaxy", "storage", "galaxy-2.0.db"]) : ""),
  };
}
function ubisoftSourceOptions(options = {}, hint = "") {
  const context = sourceContextForPath(options.sourcePath || hint || options.spoolFilePath || options.spoolRoot || options.achievementsRoot || "", options);
  if (!context) return { ...options };
  for (const file of [options.spoolFilePath, options.spoolRoot, options.achievementsRoot, options.configurationsPath]) assertSourcePath(context, file);
  return { ...options, sourceContext: context,
    spoolRoot: options.spoolRoot || (context.folders?.LOCALAPPDATA ? casePath(context.folders.LOCALAPPDATA, ["Ubisoft Game Launcher", "spool"]) : ""),
    configurationsPath: options.configurationsPath || (context.folders?.LOCALAPPDATA ? casePath(context.folders.LOCALAPPDATA, ["Ubisoft Game Launcher", "cache", "configuration", "configurations"]) : ""),
    achievementsRoot: options.achievementsRoot || (context.folders?.ProgramData ? casePath(context.folders.ProgramData, ["Ubisoft", "Ubisoft Game Launcher", "cache", "achievements"]) : ""),
  };
}
module.exports = { within, casePath, sourceContextForPath, resolveGuestPath, sourceOptions, ubisoftSourceOptions };
