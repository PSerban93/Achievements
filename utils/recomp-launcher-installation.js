"use strict";

// Installation hints only. No RecompAchievements lists, protocol or state is
// consumed here. Each native adapter still validates its own game and files.
const fs = require("fs");
const path = require("path");
const os = require("os");
const cache = new Map();
const NAME = "recomplauncher.json";
const object = value => value && typeof value === "object" && !Array.isArray(value);
const key = value => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
const same = (a, b) => !!a && !!b && key(a) === key(b);
function inside(root, file) {
  const rel = path.relative(key(root), key(file));
  return !rel || rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
function allowed(file, options = {}) {
  for (let at = path.resolve(file); ; at = path.dirname(at)) {
    if (options.isBlocked?.(at)) return false;
    try { if (fs.lstatSync(at).isSymbolicLink()) return false; }
    catch (error) { if (error.code !== "ENOENT") return false; }
    if (path.dirname(at) === at) return true;
  }
}
function regular(file, options) {
  try { return allowed(file, options) && fs.statSync(file).isFile(); } catch { return false; }
}
function json(file, options, max = 2 * 1024 * 1024) {
  if (!allowed(file, options)) throw new Error("Blocked or linked RecompLauncher declaration");
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > max) throw new Error("Invalid RecompLauncher declaration size");
  const stamp = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  const old = cache.get(file);
  if (old?.stamp === stamp) return old.value;
  const value = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""), (name, value) => {
    if (["__proto__", "prototype", "constructor"].includes(name)) throw new Error("Invalid declaration key");
    return value;
  });
  if (!object(value)) throw new Error("Invalid RecompLauncher declaration");
  if (cache.size >= 16) cache.delete(cache.keys().next().value);
  cache.set(file, { stamp, value });
  return value;
}
function libraryPaths(options = {}) {
  if (options.recompLauncherLibraryPaths) return options.recompLauncherLibraryPaths;
  const home = os.homedir(), platform = process.platform;
  const bases = platform === "win32" ? [process.env.APPDATA, process.env.LOCALAPPDATA] : platform === "darwin" ?
    [path.join(home, "Library", "Application Support")] :
    [process.env.XDG_DATA_HOME || path.join(home, ".local", "share"),
      path.join(home, ".var", "app", "com.recomplauncher.app", "data")];
  return [...new Set(bases.filter(Boolean).flatMap(base => ["com.recomplauncher.app", "RecompLauncher"].map(name => path.join(base, name, "library.json"))))];
}
function libraryEntry(root, options) {
  const matches = [];
  for (const file of libraryPaths(options)) {
    if (!regular(file, options)) continue;
    const doc = json(file, options, 32 * 1024 * 1024);
    for (const row of Object.values(object(doc.installed) ? doc.installed : {})) {
      if (object(row) && typeof row.path === "string" && path.isAbsolute(row.path) && same(row.path, root)) matches.push({ row, file });
    }
  }
  // Two libraries claiming the same install are not resolved by title/order.
  if (matches.length > 1) throw new Error("Multiple RecompLauncher entries for this installation");
  return matches[0];
}
function list(value) { return value === undefined ? [] : Array.isArray(value) ? value : [value]; }
function unique(values) { return values.filter((v, i) => v && values.findIndex(other => same(v, other)) === i); }
// Persist the declaration, not just its enclosing directory: *.toml must not
// become permission to bind a neighbouring file or another installation.
function saveSource(file) {
  const wildcard = /[?*]/.exec(file);
  if (wildcard) {
    const prefix = file.slice(0, wildcard.index), directory = path.dirname(prefix + "_");
    return { kind: "glob", path: file, directory };
  }
  let isFile = /(?:\.(?:json|ini|toml|tsv)|[\\/]ACH-DATA)$/i.test(file);
  try { isFile = fs.statSync(file).isFile(); } catch { /* The game may create it later. */ }
  return { kind: isFile ? "file" : "directory", path: file, directory: isFile ? path.dirname(file) : file };
}
function sourceMatches(source, file) {
  if (!source || typeof source.path !== "string" || !path.isAbsolute(source.path)) return false;
  if (source.kind === "file") return same(source.path, file);
  if (source.kind === "directory") return inside(source.path, file);
  if (source.kind !== "glob" || !source.directory || !inside(source.directory, file)) return false;
  const pattern = path.relative(source.directory, source.path).replace(/\\/g, "/");
  let expression = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*" && pattern[i + 1] === "*") {
      i++;
      if (pattern[i + 1] === "/") { i++; expression += "(?:.*/)?"; }
      else expression += ".*";
    } else if (char === "*") expression += "[^/]*";
    else if (char === "?") expression += "[^/]";
    else expression += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${expression}$`, process.platform === "win32" ? "i" : "").test(path.relative(source.directory, file).replace(/\\/g, "/"));
}
function progressSources(context) {
  const paths = context.paths.user.length ? context.paths.user : context.saves.length ? context.saves :
    context.paths.data.length ? context.paths.data : [context.dataRoot];
  return unique(paths).map(saveSource);
}
function acceptsIdentity(context, id) {
  const normalized = String(id || "").toUpperCase().replace(/^0X/, "");
  return (!context.titleId || context.titleId === normalized) &&
    (!context.expectedIds?.length || context.expectedIds.includes(normalized));
}
function configPath(file, cfg, options) { return configValue(file, cfg.format, cfg.game_path, options); }
function configValue(file, format, key, options) {
  if (!regular(file, options)) return undefined;
  const stat = fs.statSync(file);
  if (stat.size > 2 * 1024 * 1024) throw new Error("RecompLauncher path configuration exceeds size limit");
  let values;
  if (format === "json") values = json(file, options);
  else {
    const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    if (format === "toml") values = require("smol-toml").parse(text);
    else if (format === "ini") values = require("ini").parse(text);
    else return undefined;
  }
  // Some INI writers use a literal dotted key, others a section/key pair.
  const name = String(key);
  if (Object.hasOwn(values, name)) return values[name];
  return name.split(/[/.]/).reduce((v, k) => object(v) && Object.hasOwn(v, k) ? v[k] : undefined, values);
}
function literalArguments(value) {
  if (!value) return [];
  if (typeof value !== "string" || value.length > 32768 || /[\0\r\n]/.test(value)) throw new Error("Invalid saved launch arguments");
  const tokens = []; let token = "", quote = "", started = false;
  for (const char of value) {
    if (quote) { if (char === quote) quote = ""; else token += char; }
    else if (char === '"' || char === "'") { quote = char; started = true; }
    else if (/\s/.test(char)) { if (started) tokens.push(token); token = ""; started = false; }
    else { token += char; started = true; }
  }
  if (quote) throw new Error("Unclosed quote in saved launch arguments");
  if (started) tokens.push(token);
  return tokens;
}
function executable(file, options) {
  if (!regular(file, options)) return false;
  const fd = fs.openSync(file, "r"), head = Buffer.alloc(4);
  try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
  const platform = options.platform || process.platform;
  if (platform === "win32") return head.toString("ascii", 0, 2) === "MZ";
  if (platform === "linux") return head.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) || head.toString("ascii", 0, 2) === "#!";
  return [0xfeedface, 0xfeedfacf, 0xcafebabe, 0xbebafeca, 0xcefaedfe, 0xcffaedfe].includes(head.readUInt32BE(0));
}
function programFile(file, options) {
  if ((options.platform || process.platform) !== "darwin" || !/\.app$/i.test(file)) return file;
  const plist = path.join(file, "Contents", "Info.plist");
  if (!regular(plist, options)) return "";
  const stat = fs.statSync(plist);
  if (stat.size > 1024 * 1024) return "";
  const bytes = fs.readFileSync(plist);
  let name;
  if (bytes.subarray(0, 8).toString() === "bplist00") {
    // macOS's metadata reader only; never execute the declared game/launcher.
    if (process.platform !== "darwin") return "";
    try { name = require("node:child_process").execFileSync("/usr/bin/plutil", ["-extract", "CFBundleExecutable", "raw", "-o", "-", plist],
      { timeout: 2000, maxBuffer: 1024 * 1024, encoding: "utf8" }).trim(); } catch { return ""; }
  } else name = /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(bytes.toString("utf8"))?.[1]?.replace(/&amp;/g, "&").replace(/&quot;/g, '"').trim();
  if (!name || path.basename(name) !== name || /[\\/\0]/.test(name) || name === "." || name === "..") return "";
  return path.join(file, "Contents", "MacOS", name);
}
function read(root, options = {}) {
  root = path.resolve(root);
  const declared = require("./recomp-source-contract").read(root, options);
  if (declared.owned) return declared;
  const result = { contexts: [], errors: [], files: [], collection: false };
  if (!allowed(root, options)) return result;
  const files = [NAME, `usr/bin/${NAME}`, `Contents/Resources/${NAME}`].map(name => path.join(root, name)).filter(file => regular(file, options));
  let local, stored;
  try {
    if (files.length > 1) throw new Error("Multiple local RecompLauncher manifests; select the actual installation folder");
    if (files.length) { local = json(files[0], options); result.files.push(files[0]); }
    // The local file wins. Read stored values only to fill setup inputs, or to
    // recover a release manifest when the installed package has no sidecar.
    try { stored = libraryEntry(root, options); }
    catch (error) { if (!local) throw error; result.errors.push({ root, error: error.message }); }
    if (stored) result.files.push(stored.file);
    const profile = local || stored?.row.release_file;
    if (!profile) return result;
    if (!object(profile) || profile.format !== 1 || !object(profile.start)) throw new Error("Unsupported RecompLauncher installation manifest");
    const games = Array.isArray(profile.games) ? profile.games : [];
    if (games.length > 64) throw new Error("RecompLauncher collection exceeds discovery limit");
    result.collection = games.length > 1;
    const seen = new Set();
    for (const game of games.length ? games : [null]) {
      try {
        if (game && (!object(game) || typeof game.id !== "string" || !/^[\w.-]{1,128}$/.test(game.id) || seen.has(game.id))) throw new Error("Invalid or duplicate collection game");
        if (game) seen.add(game.id);
        const row = stored?.row || {}, played = game && object(row.games?.[game.id]) ? row.games[game.id] : {};
        const inputs = { ...(object(row.setup_inputs) ? row.setup_inputs : {}), ...(object(played.setup_inputs) ? played.setup_inputs : {}) };
        const home = options.home || os.homedir(), platform = options.platform || process.platform;
        const local = options.localAppDataPath || (platform === "win32" ? process.env.LOCALAPPDATA || path.join(home, "AppData", "Local") :
          platform === "darwin" ? path.join(home, "Library", "Application Support") : process.env.XDG_DATA_HOME || path.join(home, ".local", "share"));
        const appdata = options.appDataPath || (platform === "win32" ? process.env.APPDATA || path.join(home, "AppData", "Roaming") :
          platform === "darwin" ? path.join(home, "Library", "Application Support") : process.env.XDG_CONFIG_HOME || path.join(home, ".config"));
        const vars = { install: root, data: path.join(root, "recompdata"), home,
          local, appdata, config: platform === "win32" || platform === "darwin" ? appdata : process.env.XDG_CONFIG_HOME || path.join(home, ".config"),
          documents: options.documentsPath || path.join(home, "Documents") };
        const inputSpecs = list(profile.inputs).filter(object);
        const mainInput = inputSpecs.find(input => input.role === "game") ||
          inputSpecs.find(input => !input.optional && !["update", "dlc", "key"].includes(input.role));
        vars.game = inputs[mainInput?.id] || inputs.game || "";
        const optionalInputs = new Set(list(profile.inputs).filter(input => object(input) && input.optional).map(input => input.id));
        let launchComplete = true;
        const expand = value => {
          if (typeof value !== "string" || value.length > 32768 || /[\0\r\n]/.test(value)) return "";
          const text = value.replace(/\{([^{}]+)\}/g, (_, name) => {
            const v = name.startsWith("input:") ? inputs[name.slice(6)] : vars[name];
            if (!v && name.startsWith("input:") && optionalInputs.has(name.slice(6))) { launchComplete = false; return ""; }
            return typeof v === "string" && v ? v : `{${name}}`;
          });
          return /[{}]/.test(text) ? "" : text;
        };
        const resolve = value => {
          const text = expand(value);
          if (!text || /^(?:[a-z]+:\/\/|\\\\)/i.test(text) || (process.platform !== "win32" && /^[a-z]:[\\/]/i.test(text))) return "";
          const file = path.resolve(root, process.platform === "win32" ? text : text.replace(/\\/g, "/"));
          return allowed(file, options) ? file : "";
        };
        const start = { ...profile.start, ...(object(game?.start) ? game.start : {}) };
        const programs = list(start.program).flatMap(raw => {
          const direct = resolve(raw), candidates = direct ? [direct] : [];
          // Plain AppImage installations keep their declared binary in
          // usr/bin while {install}/{data} still refer to the package root.
          if (typeof raw === "string" && !path.isAbsolute(raw) && files[0] === path.join(root, "usr", "bin", NAME)) {
            const nested = resolve(`usr/bin/${raw}`); if (nested) candidates.push(nested);
          }
          return candidates;
        });
        const programPaths = unique(programs.map(file => programFile(file, options)).filter(file => file && inside(root, file)));
        const candidates = programPaths.filter(file => executable(file, options));
        // A Windows build installed under Wine is still readable on Linux.
        // Its runner must be configured separately; do not generate a native
        // Play command for it or prefer it over an available native binary.
        const compatible = platform === "linux" ? programPaths.filter(file => executable(file, { ...options, platform: "win32" })) : [];
        // Program arrays are ordered platform alternatives. Never choose by
        // title, a random executable in the directory, or the library's name.
        const program = candidates[0] || compatible[0];
        if (!program) throw new Error("No supported local program in RecompLauncher manifest");
        if (!candidates.length) launchComplete = false;
        const selectedArgs = [];
        for (const setting of list(profile.settings)) {
          if (!object(setting) || setting.target && setting.target !== "args" || !Array.isArray(setting.choices) || !Object.hasOwn(row.picks || {}, setting.id)) continue;
          const index = row.picks[setting.id];
          if (!Number.isInteger(index) || !setting.choices[index]) throw new Error("Invalid saved setting selection");
          selectedArgs.push(...list(setting.choices[index].args));
        }
        const rawArgs = [...list(start.args), ...list(game?.args), ...selectedArgs, ...literalArguments(row.args)];
        const expandedArgs = rawArgs.map(expand);
        if (expandedArgs.some((arg, index) => !arg && !optionalInputs.has(/^\{input:([^}]+)\}$/.exec(rawArgs[index])?.[1])) || expandedArgs.length > 256) throw new Error("Unresolved RecompLauncher launch arguments");
        const args = expandedArgs.filter(Boolean);
        const env = {};
        for (const [name, raw] of Object.entries({ ...(object(start.env) ? start.env : {}), ...(object(game?.env) ? game.env : {}) })) {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || !expand(raw)) throw new Error("Unresolved RecompLauncher environment");
          env[name] = expand(raw);
        }
        const paths = { game: [], user: [], metadata: [], data: [] };
        const add = (kind, raw) => { const file = resolve(raw); if (file) paths[kind].push(file); };
        const flags = { game: "game", "game-dir": "game", game_dir: "game", game_data_root: "game", app0: "game", data: "data",
          data_dir: "data", "data-dir": "data", user_data_root: "user", user_dir: "user", "user-dir": "user", saves: "user", metadata_root: "metadata" };
        for (let i = 0; i < args.length; i++) {
          const flag = /^--([\w-]+)(?:=(.*))?$/.exec(args[i]);
          if (flag && flags[flag[1]]) { const v = flag[2] ?? args[++i]; if (!v || v.startsWith("--")) throw new Error("Missing declared path argument"); add(flags[flag[1]], v); }
        }
        for (const [name, value] of Object.entries(env)) {
          const kind = /(?:GAME_DATA_ROOT|GAME_DIR)$/.test(name) ? "game" : /(?:USER_DATA_ROOT|USER_DIR)$/.test(name) ? "user" :
            /(?:GAMEDATA_ROOT|DATA_DIR)$/.test(name) ? "data" : /METADATA_ROOT$/.test(name) ? "metadata" : "";
          if (kind) add(kind, value);
        }
        for (const [name, entries] of Object.entries(object(profile.folders) ? profile.folders : {})) {
          const kind = { game: "game", data: "data", userdata: "user", user: "user", metadata: "metadata" }[name];
          if (!kind) continue;
          for (const entry of list(entries)) if (object(entry) && (!entry.if || fs.existsSync(resolve(entry.if)))) add(kind, entry.path);
        }
        if (vars.game) add("game", vars.game);
        for (const input of list(profile.inputs)) if (object(input) && input.role === "game" && inputs[input.id]) add("game", inputs[input.id]);
        for (const arg of args.filter(arg => !arg.startsWith("--"))) {
          const file = resolve(arg);
          if (file && /(?:default\.xex|PARAM\.SFO|EBOOT\.(?:BIN|elf))$/i.test(file)) paths.game.push(file);
        }
        const saves = list(game?.saves ?? profile.saves).map(resolve).filter(Boolean);
        const configFiles = [];
        for (const cfg of list(profile.config)) if (object(cfg) && cfg.game_path) {
          const candidates = list(cfg.file).filter(item => typeof item === "string" || object(item) && (!item.if || fs.existsSync(resolve(item.if))));
          for (const item of candidates) {
            const file = resolve(typeof item === "string" ? item : item.path);
            if (!file || !regular(file, options)) continue;
            const value = configPath(file, cfg, options);
            if (typeof value === "string") add("game", value);
            configFiles.push(file); break;
          }
        }
        // Settings files without a declared game path still belong to this
        // installation. Adapters may read their own platform's literal keys.
        const configs = [];
        for (const cfg of list(profile.config)) if (object(cfg) && !cfg.game_path) {
          for (const item of list(cfg.file)) {
            if (typeof item !== "string" && (!object(item) || item.if && !fs.existsSync(resolve(item.if)))) continue;
            const file = resolve(typeof item === "string" ? item : item.path);
            if (file && regular(file, options)) configs.push({ file, format: cfg.format });
            // A satisfied condition selects this layout (for example portable
            // mode), even before its file exists. Never use another copy's.
            if (file && (regular(file, options) || item.if)) break;
          }
        }
        for (const kind of Object.keys(paths)) paths[kind] = unique(paths[kind]);
        const declaredId = game?.title_id || profile.title_id || "";
        result.contexts.push({ root, gameKey: game?.id || "", executable: program, cwd: root, args, env, paths, saves, configs,
          titleId: typeof declaredId === "string" ? declaredId.toUpperCase().replace(/^0X/, "") : "",
          expectedIds: list(mainInput?.check?.ids).filter(id => typeof id === "string").map(id => id.toUpperCase().replace(/^0X/, "")),
          // The port's own settings; manifests only declare where they are.
          settingsFile: configFiles[0] || "",
          files: [...result.files, ...configFiles], dataRoot: vars.data, launchComplete });
      } catch (error) { result.errors.push({ root, game: game?.id, error: error.message }); }
    }
  } catch (error) { result.errors.push({ root, error: error.message }); }
  for (const context of result.contexts) context.sharedProgram = result.contexts.some(other => other !== context && same(other.executable, context.executable));
  return result;
}
// Whether this is a settings file the installation's own manifest names. The
// data folder is the program's own unless a launcher supplies another one.
function declaresSettings(root, file) {
  const manifest = path.join(root, NAME);
  if (!regular(manifest) || same(manifest, file)) return false;
  return list(json(manifest).config).filter(cfg => object(cfg) && cfg.game_path).flatMap(cfg => list(cfg.file))
    .map(item => typeof item === "string" ? item : object(item) ? item.path : "").filter(item => typeof item === "string")
    .some(item => ["", "recompdata"].some(data => same(path.join(root, item.replace(/^\{install\}/, "").replace(/^\{data\}/, data)), file)));
}
function gameDirectories(context, options = {}) {
  const roots = [];
  for (const hint of context.paths.game) {
    if (!allowed(hint, options)) continue;
    try {
      const stat = fs.statSync(hint);
      // An ISO/ROM has no readable identity through these adapters. Never
      // substitute an unrelated extracted game which happens to be beside it.
      if (!stat.isDirectory() && !/^(?:default\.xex|param\.sfo|eboot\.(?:bin|elf))$/i.test(path.basename(hint))) continue;
      const directory = stat.isDirectory() ? hint : path.dirname(hint);
      roots.push(directory, path.join(directory, "PS3_GAME"));
      if (/^(?:USRDIR|sce_sys)$/i.test(path.basename(directory))) roots.push(path.dirname(directory));
    } catch { /* A not-yet-extracted input is not a game identity. */ }
  }
  return unique(roots).filter(file => allowed(file, options));
}
function quoteArguments(args) {
  if (args.some(arg => /["\r\n\0]/.test(arg))) throw new Error("Unsupported embedded quote in declared launch arguments");
  return args.map(arg => /\s/.test(arg) ? `"${arg.replace(/\\+$/, value => value + value)}"` : arg).join(" ");
}
function selectors(args, cwd) {
  const found = {};
  const names = { game: "game", "game-dir": "game", game_dir: "game", game_data_root: "game", app0: "game",
    user_data_root: "user", user_dir: "user", "user-dir": "user", user: "user", data: "data", "data-dir": "data", data_dir: "data" };
  for (let i = 0; i < args.length; i++) {
    const option = /^--([\w-]+)(?:=(.*))?$/.exec(args[i]);
    if (!option || !names[option[1]]) continue;
    const value = option[2] ?? args[++i];
    if (!value || value.startsWith("--")) throw new Error("Invalid runtime path selector");
    (found[names[option[1]]] ||= []).push(path.resolve(cwd, value));
  }
  return found;
}
function processSelector(context) {
  return { cwd: context.cwd, shared: context.sharedProgram, paths: selectors(context.args, context.cwd) };
}
function matchesSelector(command, selector) {
  try {
    const expected = Object.entries(selector.paths), actual = selectors(literalArguments(command), selector.cwd);
    if (!expected.length) return !selector.shared;
    return expected.every(([kind, paths]) => actual[kind]?.length && actual[kind].every(file => paths.some(expected => same(file, expected))) &&
      paths.every(file => actual[kind].some(found => same(file, found))));
  } catch { return false; }
}
module.exports = { configValue, declaresSettings, NAME, read, gameDirectories, allowed, executable, regular, same, inside, quoteArguments, processSelector, matchesSelector,
  saveSource, sourceMatches, progressSources, acceptsIdentity };
