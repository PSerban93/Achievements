"use strict";

// Shared Larp discovery: declared launcher settings and native/DLL progress.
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
  return !!require("./larp-launcher-contexts").kind(root);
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
function metadata(modFile, options = {}) {
  const stat = fs.statSync(modFile), key = JSON.stringify([canonical(modFile), stat.size, stat.mtimeMs, stat.ctimeMs]);
  if (modCache.has(key)) return require("./sumonoir-metadata").overrides(modCache.get(key), modFile, options.progressDirectory, options);
  const data = bytes(modFile, 32 * 1024 * 1024);
  const sha256 = crypto.createHash("sha256").update(data).digest("hex");
  if (data.toString("ascii", 0, 2) !== "MZ") {
    fail("LARP_MOD_UNSUPPORTED", `Unsupported Achievements.dll version: ${modFile}`);
  }
  const images = pngs(data);
  if (!definitions.supportedDllSha256.includes(sha256)) {
    let result;
    try { result = require("./larp-achievements-presentation").complete({ ...require("./sumonoir-metadata").embedded(data, definitions, images), sha256 }); }
    catch (error) { fail("LARP_MOD_UNSUPPORTED", `${error.message}: ${modFile}`); }
    if (modCache.size >= 4) modCache.delete(modCache.keys().next().value);
    modCache.set(key, result);
    return require("./sumonoir-metadata").overrides(result, modFile, options.progressDirectory, options);
  }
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
  const result = require("./larp-achievements-presentation").complete({ entries, sha256, kind: "legacy", source: definitions.source }); modCache.set(key, result); return result;
}
function discoverGames(root, options = {}) {
  if (!isLauncherRoot(root)) return { games: [], errors: [], roots: [] };
  if (options.isBlocked?.(root)) fail("LARP_PATH_BLOCKED", `Blocked launcher: ${root}`);
  const appData = localData(options), launcher = require("./larp-launcher-contexts");
  const { contexts, errors, identityFiles: sourceFiles } = launcher.read(root, options);
  const groups = new Map();
  for (const context of contexts) try {
    if (!context.gameFolder || !path.isAbsolute(context.gameFolder)) fail("LARP_GAME_MISSING", "Choose the game folder in the launcher first");
    const installRoot = path.resolve(context.gameFolder);
    launcher.allowed(installRoot, options);
    const manifests = fs.readdirSync(installRoot).filter(name => name.toLowerCase() === "microsoftgame.config");
    if (manifests.length !== 1) fail("LARP_GAME_MISMATCH", "A unique MicrosoftGame.config is required");
    const manifestFile = path.join(installRoot, manifests[0]), manifest = launcher.text(manifestFile, options);
    const titleId = xmlValue(manifest, "TitleId").toLowerCase(), title = xmlAttribute(manifest, "ShellVisuals", "DefaultDisplayName");
    if (titleId !== APPID || title !== definitions.title) fail("LARP_GAME_UNSUPPORTED", "The selected game's achievement identity is not supported");
    const executableName = xmlAttribute(manifest, "Executable", "Name"), gameExecutable = path.resolve(installRoot, executableName);
    if (!executableName || !inside(installRoot, gameExecutable) || context.gameExecutable && !samePath(context.gameExecutable, gameExecutable) || !executableFile(gameExecutable)) {
      fail("LARP_GAME_MISMATCH", "The launcher executable does not match the game manifest");
    }
    launcher.allowed(gameExecutable, options);
    const gameDirFile = path.join(context.runnerRoot, "game-dir.txt");
    if (options.isBlocked?.(gameDirFile)) fail("LARP_PATH_BLOCKED", `Blocked Larp source: ${gameDirFile}`);
    if (fs.existsSync(gameDirFile) && !samePath(text(gameDirFile).trim(), installRoot)) fail("LARP_RUNNER_GAME_MISMATCH", "The runner and launcher point to different game folders");
    const native = require("./larp-native-achievements");
    const nativeFiles = launcher.nativePaths(context, APPID, options);
    let content, progressFile;
    if (context.mod) {
      const base = metadata(context.mod);
      progressFile = path.join(require("./americas-launcher-contexts").progressDirectory(context, base.kind, appData), "progress.txt");
      content = metadata(context.mod, { ...options, progressDirectory: path.dirname(progressFile) });
    } else {
      // Old progress elsewhere is never evidence that this runtime writes it.
      if (!context.native) {
        if (context.launcherKind === "americas" && !context.required) continue;
        fail("LARP_MOD_MISSING", `No compatible achievement mod is configured for '${context.runnerId}'`);
      }
      progressFile = nativeFiles.json;
      const format = context.launcherKind === "wingvin" ? native.WINGVIN_FORMAT : native.FORMAT;
      if (nativeFiles.txt) launcher.allowed(nativeFiles.txt, options);
      if (fs.existsSync(progressFile)) {
        const parsed = native.parse(progressFile, {}, { ...options, appid: APPID, format, profile: context.profile });
        if (!parsed.valid) fail("LARP_PROGRESS_INVALID", parsed.error);
      }
      content = native.metadata(format);
    }
    if (options.isBlocked?.(progressFile) || options.isBlocked?.(gameExecutable)) fail("LARP_PATH_BLOCKED", `Blocked Larp source: ${progressFile}`);
    const identityFiles = [...new Set([...(context.identityFiles || sourceFiles), manifestFile, gameExecutable, gameDirFile, ...(content.files || [])])];
    const game = { appid: APPID, title, name: title, platform: "pcports", provider: PROVIDER,
      ...context, installRoot, discoveryRoot: path.resolve(root), launcherRoot: path.resolve(root),
      modKind: content.kind, gameExecutable, executable: executableName, progressFile, identityFiles, portable: false };
    const key = canonical(progressFile), existing = groups.get(key);
    if (existing) {
      existing.runnerContexts.push({ ...context, discoveryRoot: path.resolve(root), modKind: content.kind });
      existing.identityFiles = [...new Set([...existing.identityFiles, ...identityFiles])];
    } else groups.set(key, { ...game, runnerContexts: [{ ...context, discoveryRoot: path.resolve(root), modKind: content.kind }] });
  } catch (error) { errors.push({ root: context.runnerRoot, runnerId: context.runnerId, code: error.code || "LARP_SETUP_PENDING", error: error.message }); }
  for (const game of groups.values()) {
    game.runnerContexts.sort((a, b) => canonical(a.runnerExecutable).localeCompare(canonical(b.runnerExecutable)) || a.runnerId.localeCompare(b.runnerId));
    const preferred = game.runnerContexts.find(context => context.modKind === "sumonoir") || game.runnerContexts[0];
    for (const field of ["runnerId", "runnerRoot", "runnerExecutable", "workingDirectory", "launchArgs", "mod", "modKind"]) game[field] = preferred[field];
    game.identityFiles = [...new Set(game.identityFiles)].sort();
  }
  return { games: [...groups.values()], errors, roots: [path.resolve(root)] };
}
function detectGame(root, options = {}) {
  if (!isLauncherRoot(root)) return null;
  const result = discoverGames(root, options);
  if (result.games.length) return result.games[0];
  const error = result.errors[0];
  fail(error?.code || "LARP_RUNNER_MISSING", error?.error || "No installed runner with a compatible achievement mod was found");
}
function fingerprint(game) {
  return JSON.stringify([PROVIDER, game.progressFile,
    ...game.identityFiles.map(require("./larp-launcher-contexts").identityFileState)]);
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
  const executableHash = await validateExecutable(game), content = require("./larp-native-achievements").native({ pc_port_mod_format: game.modKind })
    ? require("./larp-native-achievements").metadata(game.modKind) : metadata(game.mod, { ...options, progressDirectory: path.dirname(game.progressFile) });
  const { entries, sha256 } = content;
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
  const enriched = require("./larp-achievements-enrichment").readVerifiedMetadata(schemaDir, old);
  fs.mkdirSync(path.join(schemaDir, "img"), { recursive: true });
  const schema = entries.map(({ image, ...row }) => {
    const previous = oldById.get(row.name);
    const preserveNativePlatinum = content.native && require("./larp-achievements-enrichment").nativePlatinumMapped(previous, enriched);
    const preserveEnriched = preserveNativePlatinum || enriched && !content.externalPack &&
      previous?.displayName?.russian === row.displayName?.russian &&
      previous?.description?.russian === row.description?.russian;
    const result = { ...previous, ...row,
      displayName: preserveNativePlatinum ? { ...previous.displayName } : preserveEnriched ? { ...row.displayName, ...previous.displayName } : { ...previous?.displayName, ...row.displayName },
      description: preserveNativePlatinum ? { ...previous.description } : preserveEnriched ? { ...row.description, ...previous.description } : { ...previous?.description, ...row.description } };
    // A verified manual refresh can be newer than the packaged snapshot.
    if (preserveEnriched && Number.isFinite(previous?.rarityPct)) {
      for (const key of ["rarityPct", "raritySource", "raritySourcePlatform", "raritySourceUrl"]) if (previous[key] !== undefined) result[key] = previous[key];
    }
    if (preserveNativePlatinum) {
      result.larp_platinum = { ...previous.larp_platinum };
      result.larp_artwork_url = previous.larp_artwork_url;
    }
    // Keep already downloaded native artwork through a local regeneration.
    if (content.native && previous?.larp_artwork_source && previous.larp_artwork_source !== "fallback" && previous?.icon && inside(schemaDir, path.resolve(schemaDir, previous.icon)) && fs.existsSync(path.resolve(schemaDir, previous.icon))) {
      result.icon = previous.icon; result.icon_gray = previous.icon_gray || previous.icon; result.larp_artwork_source = previous.larp_artwork_source;
      return result;
    }
    const target = path.join(schemaDir, row.icon);
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(image)) fs.writeFileSync(target, image);
    return result;
  });
  if (cancelled()) fail("LARP_CANCELLED", "Larp generation cancelled");
  const schemaUpdated = changedWrite(schemaFile, schema);
  const related = fs.readdirSync(configsDir).some(file => {
    try { return file.endsWith(".json") && isConfig(json(path.join(configsDir, file))); } catch { return false; }
  });
  let name = existing ? path.basename(existing.file, ".json") : sanitizeConfigName(`${game.title} (PC Port${related ? ` - ${game.runnerId}` : ""})`);
  if (!existing) { const base = name; for (let suffix = 2; fs.existsSync(path.join(configsDir, `${name}.json`)); suffix++) name = `${base} [${suffix}]`; }
  const previous = existing ? json(path.join(configsDir, existing.file)) : {};
  const foundContexts = (game.runnerContexts || [game]).flatMap(context => (context.runtimeAlternatives || [context.runnerExecutable]).map(exe => ({ runnerId: context.runnerId,
    runnerRoot: context.runnerRoot, runnerExecutable: exe, discoveryRoot: context.discoveryRoot || game.discoveryRoot,
    launcherExecutable: context.launcherExecutable, launcherArguments: context.launcherArguments || "",
    gameExecutable: game.gameExecutable, workingDirectory: context.workingDirectory,
      launchArgs: context.inProcess ? "" : context.launchArgs || 'run "{gameExe}" --execute', ...(context.inProcess ? { inProcess: true } : {}),
      bindings: require("./larp-launcher-contexts").bindings([...(context.identityFiles || game.identityFiles), game.gameExecutable]),
    configSelector: context.launcherKind === "lmb" ? path.join(context.runnerRoot, "lmb.toml") : undefined })));
  const retainedContexts = (previous.pc_port_runner_contexts || []).filter(context =>
    context.discoveryRoot && !samePath(context.discoveryRoot, game.discoveryRoot) && executableFile(context.runnerExecutable) && samePath(context.gameExecutable, game.gameExecutable));
  const runnerContexts = [...new Map([...retainedContexts, ...foundContexts].map(context =>
    [JSON.stringify([canonical(context.runnerExecutable), canonical(context.workingDirectory), context.discoveryRoot || "", context.configSelector || ""]), context])).values()];
  const processNames = [...new Set([...(Array.isArray(previous.process_name) ? previous.process_name : previous.process_name ? [previous.process_name] : []),
    ...runnerContexts.map(context => path.basename(context.runnerExecutable))])];
  // Launch Xbox code through its configured launcher; track the game process, not the launcher.
  const config = { ...previous, name, displayName: game.title, appid: APPID, platform: "pcports", config_path: schemaDir,
    pc_port_game: PROVIDER, pc_port_install_root: game.installRoot, pc_port_progress_file: game.progressFile,
    pc_port_launcher_root: game.launcherRoot, pc_port_runner_root: game.runnerRoot, pc_port_runner_id: game.runnerId,
    pc_port_runner_executable: game.runnerExecutable, pc_port_game_executable: game.gameExecutable,
    pc_port_runner_contexts: runnerContexts,
    pc_port_discovery_roots: [...new Set(runnerContexts.map(context => context.discoveryRoot).filter(Boolean))],
    pc_port_identity_files: [...new Set([...(retainedContexts.length ? previous.pc_port_identity_files || [] : []), ...game.identityFiles])],
    pc_port_mod_file: game.mod, pc_port_mod_format: content.kind, pc_port_metadata_source: content.source, pc_port_mod_sha256: sha256,
    pc_port_external_pack: content.externalPack === true,
    ...(game.profile ? { pc_port_profile: game.profile } : {}),
    pc_port_english_source: definitions.englishSource?.url || "",
    pc_port_executable_sha256: executableHash, save_path: game.progressFile,
    achievement_source: { provider: PROVIDER, version: 1, ...(content.native ? { format: content.kind } : {}) }, game_path: game.installRoot,
    ...(content.native ? { native_platinum: true } : {}),
    executable: previous.executable || game.launcherExecutable || path.join(game.launcherRoot, "AmericasLauncher.exe"),
    arguments: previous.executable ? previous.arguments || "" : game.launcherArguments || "",
    process_name: processNames.length === 1 ? processNames[0] : processNames, ...(previous.language ? { language: previous.language } : {}) };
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
  if (config.pc_port_runner_contexts?.length && !config.pc_port_runner_contexts.some(context => require("./larp-launcher-contexts").current(context.bindings))) {
    return { valid: false, snapshot: previous, error: "Larp launcher settings changed; waiting for the configured achievement source to be resolved" };
  }
  if (require("./larp-native-achievements").native(config)) return require("./larp-native-achievements").parse(progressPath(config), previous, { appid: config.appid,
    format: config.achievement_source?.format, profile: config.pc_port_profile });
  return readSnapshot(progressPath(config), previous);
}
// Command-line text that must identify the game, for launchers that pass it.
function processArguments(config) {
  return config.pc_port_runner_contexts?.length && config.pc_port_runner_contexts.every(context => context.inProcess) ? [] :
    [config.pc_port_game_executable].filter(Boolean);
}
function matchesProcess(config, processInfo) {
  if (!isConfig(config)) return false;
  const command = processInfo?.cmd || processInfo?.command || "";
  const tokens = require("./americas-launcher-contexts").commandTokens, args = tokens(command);
  const actual = processInfo?.path || (path.isAbsolute(args[0] || "") ? args[0] : "");
  if (!actual) return false;
  const contexts = config.pc_port_runner_contexts || [{ runnerExecutable: config.pc_port_runner_executable,
    gameExecutable: config.pc_port_game_executable, launchArgs: 'run "{gameExe}" --execute' }];
  return contexts.some(context => {
    if (!require("./larp-launcher-contexts").current(context.bindings)) return false;
    if (!samePath(actual, context.runnerExecutable)) return false;
    if (context.inProcess) return true;
    if (context.configSelector) {
      // LMB reads lmb.toml through its launcher without passing --config to the
      // runtime. Keep its file bindings, and validate an explicit selector only
      // when the process actually supplies one. Required template args below
      // still have to match.
      const selectors = args.flatMap((arg, index) => arg === "--config" || arg.startsWith("--config=") ? [index] : []);
      if (selectors.length > 1) return false;
      if (selectors.length) {
        const index = selectors[0];
        const value = args[index].startsWith("--config=") ? args[index].slice(9) : args[index + 1];
        if (!value || !samePath(path.resolve(context.workingDirectory, value), context.configSelector)) return false;
      }
    }
    const template = tokens(context.launchArgs), index = template.findIndex(token => token.includes("{gameExe}"));
    if (index < 0) return false;
    return template.slice(0, index + 1).every((token, offset) => {
      const value = String(args[offset + 1] || ""), placeholder = /^(.*?)\{(gameExe|gameFolder)\}(.*)$/.exec(token);
      if (!placeholder) return value.toLowerCase() === token.toLowerCase();
      const [, prefix, field, suffix] = placeholder;
      if (!value.toLowerCase().startsWith(prefix.toLowerCase()) || !value.toLowerCase().endsWith(suffix.toLowerCase())) return false;
      return samePath(value.slice(prefix.length, suffix ? -suffix.length : undefined), field === "gameExe" ? context.gameExecutable : config.pc_port_install_root);
    });
  });
}
module.exports = { PROVIDER, APPID, isConfig, isLauncherRoot, detectGame, discoverGames, metadata, fingerprint, generateConfig,
  samePath, inside, progressPath, readSnapshot, loadConfigSnapshot, matchesProcess, processArguments, definitions };
