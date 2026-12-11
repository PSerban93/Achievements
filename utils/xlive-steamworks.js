"use strict";
const { integrationPlatform } = require("./config-platform-groups");

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { writeJsonAtomic } = require("./atomic-json-store");
const { sanitizeConfigName } = require("./config-name");
const { normalizeProcessNameValue } = require("./process-name-utils");
const { normalizePathForComparison: normalize, runXLiveLessNessWorker } = require("./xlivelessness");

const PLATFORM = "xlive-steamworks";
const CONFIG_FILE = "xlive_steamworks.json";
const MAX_STATE_BYTES = 1024 * 1024;
const inspectionCache = new Map();
const generationQueues = new Map();
const samePath = (left, right) => !!left && !!right && normalize(left) === normalize(right);
const isConfig = config => integrationPlatform(config) === PLATFORM;
const uniquePaths = paths => [...new Map(paths.filter(value => typeof value === "string" && path.isAbsolute(value)).map(value => [normalize(value), value])).values()];
const gamePaths = config => uniquePaths([...(Array.isArray(config?.xls_game_paths) ? config.xls_game_paths : []), config?.xls_game_path, config?.game_path]);
const storageRoots = config => uniquePaths(Array.isArray(config?.xls_storage_roots) ? config.xls_storage_roots : []);
const activeFields = { file: "xls_active_state_file", profile: "xls_active_profile" };

function localStoragePath(directory, configured) {
  if (/[\0\r\n]/.test(configured)) throw new Error("Invalid xlive-steamworks storage.local_dir");
  if (process.platform === "win32") return path.resolve(directory, configured);
  if (/^[a-z]:[\\/]/i.test(configured)) {
    const paths = require("./platform-source-paths");
    const resolved = paths.resolveGuestPath(paths.sourceContextForPath(directory), configured);
    if (!resolved) throw new Error("Cannot resolve the bridge's absolute Windows storage path without its Wine prefix");
    return resolved;
  }
  if (/^[\\]/.test(configured)) throw new Error("Cannot resolve a rooted Windows bridge storage path on this platform");
  return path.resolve(directory, configured.replace(/\\/g, "/"));
}

function uint32(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !/^(?:\d+|0x[0-9a-f]+)$/i.test(value)) return null;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= 0xffffffff ? number : null;
}

// Called by the existing bounded GFWL discovery traversal, only in directories
// containing the bridge's JSON and DLL. No second recursive disk scan is needed.
async function inspectDirectory(directory, index) {
  const configEntry = index.get(CONFIG_FILE);
  if (!index.get("xlive.dll")?.isFile() || !configEntry?.isFile()) return [];
  const configPath = path.join(directory, configEntry.name);
  const stat = await fs.promises.stat(configPath);
  if (stat.size > MAX_STATE_BYTES) throw new Error("xlive-steamworks config is too large");
  const text = (await fs.promises.readFile(configPath, "utf8")).replace(/^\uFEFF/, "");
  const settings = JSON.parse(text);
  const title = uint32(settings?.title?.title_id);
  if (!title) throw new Error("xlive-steamworks requires a valid title.title_id for SPA identification");
  if (settings?.achievements?.local_fallback === false) {
    throw new Error("xlive-steamworks local achievement fallback is disabled; this source only monitors local unlocks");
  }
  const titleId = title.toString(16).toUpperCase().padStart(8, "0");
  const steamAppId = uint32(settings?.steam?.app_id);
  const configuredRoot = settings?.storage?.local_dir;
  const localDir = typeof configuredRoot === "string" && configuredRoot.length
    ? configuredRoot : "xlive-storage";
  const storageRoot = localStoragePath(directory, localDir);
  const matches = [];
  const rejected = [];
  for (const entry of index.values()) {
    if (!entry.isFile() || !/\.exe$/i.test(entry.name)) continue;
    const executablePath = path.join(directory, entry.name);
    const exeStat = await fs.promises.stat(executablePath);
    const key = [normalize(executablePath), exeStat.size, exeStat.mtimeMs, titleId].join("::");
    let inspected = inspectionCache.get(key);
    if (!inspected) {
      try {
        inspected = await runXLiveLessNessWorker({ operation: "inspect-executable", executablePath, titleId });
      } catch (error) {
        // Uninstallers and auxiliary executables usually have no SPAFILE.
        rejected.push({ executablePath, reason: error.message });
        continue;
      }
      if (!inspected.valid) continue;
      if (inspectionCache.size >= 16) inspectionCache.delete(inspectionCache.keys().next().value);
      inspectionCache.set(key, inspected);
    }
    // A title-less SPA cannot prove that this executable belongs to the JSON.
    if (inspected.spa?.titleId !== title || !inspected.spa.achievements?.length) continue;
    matches.push({
      valid: true, provider: PLATFORM, titleId, titleVersion: 0,
      executablePath, processName: entry.name, configPath,
      resourceFingerprint: inspected.resourceFingerprint,
      spa: inspected.spa, steamAppId: steamAppId ? String(steamAppId) : "",
      storageRoot,
    });
  }
  if (!matches.length) {
    throw new Error(`No executable SPAFILE matches xlive-steamworks title ${titleId}${rejected.length ? ` (${rejected[0].reason})` : ""}`);
  }
  return matches;
}

function profileFromPath(config, value) {
  if (!value) return "";
  const resolved = path.resolve(value);
  const directory = path.basename(resolved).toLowerCase() === "achievements.bin" ? path.dirname(resolved) : resolved;
  if (path.basename(directory).toLowerCase() !== "xlive") return "";
  const parent = path.dirname(directory);
  for (const root of storageRoots(config)) {
    if (samePath(parent, root)) return "offline";
    if (samePath(path.dirname(parent), root) && /^\d{1,10}$/.test(path.basename(parent)) && Number(path.basename(parent)) <= 0xffffffff) {
      return path.basename(parent);
    }
  }
  return "";
}

function isExpectedStateFile(config, file) {
  return isConfig(config) && path.basename(file || "").toLowerCase() === "achievements.bin" && !!profileFromPath(config, file);
}

function shouldIgnoreWatchPath(root, file) {
  if (samePath(root, file)) return false;
  const relative = path.relative(root, file);
  const ancestor = path.relative(file, root);
  if (!ancestor.startsWith(`..${path.sep}`) && ancestor !== ".." && !path.isAbsolute(ancestor)) return false;
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return true;
  const parts = relative.toLowerCase().split(path.sep);
  if (parts[0] === "xlive") return parts.length > 2 || parts.length === 2 && parts[1] !== "achievements.bin";
  if (!/^\d{1,10}$/.test(parts[0]) || Number(parts[0]) > 0xffffffff) return true;
  return parts.length > 3 || parts.length >= 2 && parts[1] !== "xlive" || parts.length === 3 && parts[2] !== "achievements.bin";
}

function listStateFiles(root) {
  const result = [];
  const add = file => {
    try {
      const stat = fs.lstatSync(file);
      if (stat.isFile() && !stat.isSymbolicLink()) result.push({
        filePath: file, profile: profileFromPath({ xls_storage_roots: [root] }, file), mtimeMs: stat.mtimeMs,
      });
    } catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  };
  add(path.join(root, "xlive", "achievements.bin"));
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return result; throw error; }
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.isSymbolicLink() && /^\d{1,10}$/.test(entry.name) && Number(entry.name) <= 0xffffffff) {
      add(path.join(root, entry.name, "xlive", "achievements.bin"));
    }
  }
  return result.sort((a, b) => b.mtimeMs - a.mtimeMs || a.filePath.localeCompare(b.filePath));
}

function listAllStateFiles(config) {
  return storageRoots(config).flatMap(listStateFiles).sort((a, b) => b.mtimeMs - a.mtimeMs || a.filePath.localeCompare(b.filePath));
}

function parseState(buffer, previous = {}) {
  const invalid = reason => ({ valid: false, reason, snapshot: previous });
  if (!Buffer.isBuffer(buffer) || buffer.length > MAX_STATE_BYTES) return invalid("state-size-invalid");
  if (buffer.length < 4 || (buffer.length - 4) % 12 !== 0) return invalid("partial-record");
  if (buffer.readUInt32LE(0) !== 0x41534c58) return invalid("state-signature-invalid");
  if (buffer.length === 4 && Object.keys(previous).length) return invalid("state-empty-after-unlocks");
  const snapshot = { ...previous };
  for (let offset = 4; offset < buffer.length; offset += 12) {
    const id = String(buffer.readUInt32LE(offset));
    const milliseconds = buffer.readBigUInt64LE(offset + 4) * 1000n;
    if (milliseconds > BigInt(Number.MAX_SAFE_INTEGER)) return invalid("state-timestamp-invalid");
    snapshot[id] = {
      earned: true,
      earned_time: Math.max(Number(milliseconds), previous[id]?.earned ? Number(previous[id].earned_time) || 0 : 0),
    };
  }
  return { valid: true, reason: "", snapshot };
}

function readSnapshot(file, previous = {}) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > MAX_STATE_BYTES) return { valid: false, reason: "state-size-invalid", snapshot: previous };
    const bytes = fs.readFileSync(file);
    const after = fs.statSync(file);
    if (stat.size !== after.size || stat.mtimeMs !== after.mtimeMs || stat.ino !== after.ino || bytes.length !== after.size) {
      return { valid: false, reason: "partial-record", snapshot: previous };
    }
    return parseState(bytes, previous);
  } catch (error) {
    return { valid: false, reason: "state-file-read-failed", code: error.code, error: error.message, snapshot: previous };
  }
}

function cacheProfile(config, options = {}) {
  const file = options.filePath || options.savePath || options.save_path || config?.xls_active_state_file;
  const profile = profileFromPath(config, file);
  if (!profile) return "unassigned";
  const directory = path.basename(file).toLowerCase() === "achievements.bin" ? path.dirname(file) : file;
  const hash = crypto.createHash("sha256").update(normalize(directory)).digest("hex").slice(0, 16);
  return `${profile}_${hash}`;
}

async function ensureConfigUnlocked(options) {
  const { game, configsDir, schemaLanguages, forceSchemaRefresh, onSchemaRefresh } = options;
  if (game?.provider !== PLATFORM || !/^[0-9A-F]{8}$/.test(game.titleId) || !game.spa) throw new Error("Validated xlive-steamworks detection required");
  await fs.promises.mkdir(configsDir, { recursive: true });
  let existing;
  for (const entry of await fs.promises.readdir(configsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.json$/i.test(entry.name)) continue;
    try {
      const config = JSON.parse(await fs.promises.readFile(path.join(configsDir, entry.name), "utf8"));
      if (isConfig(config) && config.appid === game.titleId) { existing = { config, file: path.join(configsDir, entry.name) }; break; }
    } catch (error) { if (!(error instanceof SyntaxError) && !["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  }
  const previous = existing?.config || {};
  const titles = new Map(game.spa.titleNames || []);
  const title = titles.get(1) || [...titles.values()][0] || path.basename(game.root);
  let file = existing?.file;
  if (!file) {
    const base = sanitizeConfigName(`${title} (xlive-steamworks)`);
    for (let index = 1; index <= 999; index++) {
      const candidate = path.join(configsDir, `${base}${index === 1 ? "" : ` [${index}]`}.json`);
      try { await fs.promises.access(candidate); } catch (error) {
        if (error.code !== "ENOENT") throw error;
        file = candidate; break;
      }
    }
    if (!file) throw new Error("Could not allocate xlive-steamworks config filename");
  }
  const schemaDir = path.join(configsDir, "schema", PLATFORM, game.titleId);
  const schemaFile = path.join(schemaDir, "achievements.json");
  const selection = [...new Set(schemaLanguages || [])].sort();
  let oldSchema;
  try { oldSchema = JSON.parse(await fs.promises.readFile(schemaFile, "utf8")); }
  catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
  const schemaUpdated = forceSchemaRefresh === true || !Array.isArray(oldSchema) || !oldSchema.length ||
    previous.xls_resource_fingerprint !== game.resourceFingerprint ||
    JSON.stringify(previous.xls_schema_languages_selection) !== JSON.stringify(selection);
  let languages = previous.schema_languages || [];
  let count = previous.xls_schema_achievement_count || oldSchema?.length || 0;
  let warnings = [];
  if (schemaUpdated) {
    onSchemaRefresh?.();
    const built = await runXLiveLessNessWorker({ operation: "build-schema", spa: game.spa, schemaLanguages, packFiles: [] });
    const old = new Map((Array.isArray(oldSchema) ? oldSchema : []).map(row => [row.name, row]));
    for (const row of built.schema) {
      const entry = old.get(row.name);
      if (Number.isFinite(entry?.rarityPct)) {
        row.rarityPct = entry.rarityPct;
        if (entry.raritySource !== undefined) row.raritySource = entry.raritySource;
      }
    }
    await fs.promises.mkdir(path.join(schemaDir, "img"), { recursive: true });
    for (const [id, bytes] of built.images) {
      if (!/^\d{1,10}$/.test(id)) throw new Error("Invalid SPA achievement image ID");
      const destination = path.join(schemaDir, "img", `${id}.png`);
      const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
      try { await fs.promises.writeFile(temporary, Buffer.from(bytes)); await fs.promises.rename(temporary, destination); }
      finally { await fs.promises.rm(temporary, { force: true }); }
    }
    await writeJsonAtomic(schemaFile, built.schema);
    languages = built.languages;
    count = built.schema.length;
    warnings = built.warnings;
  }
  const retained = [];
  for (const entry of Array.isArray(previous.xls_detected_executables) ? previous.xls_detected_executables : []) {
    if (!entry?.path || samePath(entry.game_path, game.root)) continue;
    try {
      if ((await fs.promises.stat(entry.path)).isFile() &&
          (await fs.promises.stat(path.join(path.dirname(entry.path), CONFIG_FILE))).isFile()) retained.push(entry);
    } catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  }
  const executables = [...retained,
    ...game.executables.map(entry => ({ ...entry, game_path: game.root, steam_appid: game.steamAppId }))]
    .sort((a, b) => normalize(a.path).localeCompare(normalize(b.path)));
  const roots = uniquePaths(executables.map(entry => entry.storage_root));
  const primary = executables.find(entry => samePath(entry.path, previous.executable)) || executables.find(entry => samePath(entry.path, game.primaryExecutable));
  const config = {
    ...previous, name: path.basename(file, ".json"), displayName: `${title} (xlive-steamworks)`,
    appid: game.titleId, platform: "xlivelessness", config_path: schemaDir,
    game_path: primary.game_path, xls_game_path: primary.game_path,
    xls_game_paths: [...new Set(executables.map(entry => entry.game_path))],
    xls_config_path: primary.title_config_path, xls_title_id: game.titleId,
    xls_steam_appid: primary.steam_appid || "", xls_detected_executables: executables, xls_storage_roots: roots,
    executable: primary.path,
    process_name: normalizeProcessNameValue([previous.process_name, ...executables.map(entry => path.basename(entry.path))], { splitString: true }),
    arguments: typeof previous.arguments === "string" ? previous.arguments : "",
    xls_resource_fingerprint: game.resourceFingerprint, xls_schema_languages_selection: selection,
    xls_schema_achievement_count: count, schema_languages: languages,
    achievement_source: { type: "local-mod", provider: PLATFORM, version: 1 },
  };
  const states = listAllStateFiles(config);
  const active = states.find(state => samePath(state.filePath, previous.xls_active_state_file)) || states[0];
  config.xls_active_state_file = active?.filePath || "";
  config.xls_active_profile = active?.profile || "";
  config.save_path = active ? path.dirname(active.filePath) : roots[0];
  const changed = !existing || JSON.stringify(previous) !== JSON.stringify(config);
  if (changed) await writeJsonAtomic(file, config, { backup: true });
  return { created: !existing, updated: !!existing && changed, unchanged: !changed && !schemaUpdated,
    schemaUpdated, name: config.name, configPath: file, schemaDir, config,
    achievementCount: count, activeStateFile: config.xls_active_state_file, stateFiles: states, metadataWarnings: warnings };
}

async function ensureConfig(options) {
  // Serialize filename allocation too: two different titles can have the same
  // display name, and overlapping watched roots may discover a title together.
  const key = normalize(options.configsDir);
  const previous = generationQueues.get(key) || Promise.resolve();
  const operation = previous.catch(() => {}).then(() => ensureConfigUnlocked(options));
  generationQueues.set(key, operation);
  try { return await operation; }
  finally { if (generationQueues.get(key) === operation) generationQueues.delete(key); }
}

module.exports = { PLATFORM, CONFIG_FILE, isConfig, inspectDirectory, ensureConfig, gamePaths, storageRoots,
  activeFields, profileFromPath, isExpectedStateFile, shouldIgnoreWatchPath, listStateFiles, listAllStateFiles, parseState, readSnapshot, cacheProfile };
