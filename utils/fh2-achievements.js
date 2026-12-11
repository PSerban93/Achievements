"use strict";

// Offline FH2 achievements supplied by Trinculo54's Azimuth mod. This provider
// shares Xbox PC presentation, never Xbox Network credentials or polling.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { TextDecoder } = require("util");
const { writeJsonAtomicSync } = require("./atomic-json-store");
const { sanitizeConfigName } = require("./config-name");
const PROVIDER = "fh2-achievements";
// Azimuth/mod save_reader.cpp identifies the Xbox One title as 0x1A96545B.
const APPID = "446059611";
const TITLE = "Forza Horizon 2";
const SOURCE_URL = "https://raw.githubusercontent.com/Trinculo54/fh2-achievements/main/src/rules.cpp";
const PROFILE = /^User_([a-f0-9]{1,80})\.ini$/i;

function isConfig(config) {
  return config?.platform === "xbox-pc" && config.appid === APPID &&
    config.achievement_source?.provider === PROVIDER;
}
function samePath(a, b) {
  const key = value => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
  return !!a && !!b && key(a) === key(b);
}
function inside(root, file) {
  const rel = path.relative(path.resolve(root), path.resolve(file));
  return !rel || !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`);
}
function fileBytes(file, limit = 16 * 1024 * 1024) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw new Error(`Invalid FH2 data file: ${file}`);
  const bytes = fs.readFileSync(file), after = fs.statSync(file);
  if (bytes.length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ino !== stat.ino) {
    throw new Error("FH2 data changed during read");
  }
  return bytes;
}
function isExecutable(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) return false;
  const fd = fs.openSync(file, "r"), header = Buffer.alloc(2);
  try { return fs.readSync(fd, header, 0, 2, 0) === 2 && header.toString("ascii") === "MZ"; }
  finally { fs.closeSync(fd); }
}
function text(file) { return new TextDecoder("utf-8", { fatal: true }).decode(fileBytes(file)).replace(/^\uFEFF/, ""); }
function installation(root, options = {}) {
  try {
    if (options.isBlocked?.(root) || fs.lstatSync(root).isSymbolicLink()) return null;
    const executable = path.join(root, "azimuth.exe"), mod = path.join(root, "fh2-mods", "Achievements.dll");
    for (const file of [executable, mod, path.dirname(mod)]) if (options.isBlocked?.(file)) return null;
    if (fs.lstatSync(path.dirname(mod)).isSymbolicLink()) return null;
    const dll = fileBytes(mod, 32 * 1024 * 1024);
    if (!isExecutable(executable) ||
        dll.toString("ascii", 0, 2) !== "MZ" || !dll.includes(Buffer.from("welcome_festival\0")) ||
        !dll.includes(Buffer.from("Welcome to Horizon Europe\0"))) return null;
    return { installRoot: root, executable, mod, directory: path.join(root, "fh2-mods", "Achievements") };
  } catch { return null; }
}
function gamesAt(root, options = {}) {
  const install = installation(root, options);
  if (!install) return [];
  try {
    if (options.isBlocked?.(install.directory) || fs.lstatSync(install.directory).isSymbolicLink()) return [];
    return fs.readdirSync(install.directory, { withFileTypes: true }).filter(entry => entry.isFile() && PROFILE.test(entry.name))
      .map(entry => ({ ...install, appid: APPID, platform: "xbox-pc", title: TITLE,
        profile: entry.name.slice(0, -4), progressFile: path.join(install.directory, entry.name) }))
      .filter(game => !options.isBlocked?.(game.progressFile));
  } catch (error) { if (error.code === "ENOENT") return []; throw error; }
}
async function discoverGames(root, options = {}) {
  const queue = [{ root: path.resolve(root), depth: 0 }], games = [], roots = [], errors = [];
  let visited = 0;
  while (queue.length && visited++ < 400) {
    if (visited % 32 === 0) await new Promise(resolve => setImmediate(resolve));
    const current = queue.shift();
    if (options.isBlocked?.(current.root)) continue;
    try {
      if (fs.lstatSync(current.root).isSymbolicLink()) continue;
      if (installation(current.root, options)) {
        roots.push(current.root); games.push(...gamesAt(current.root, options)); continue;
      }
      if (current.depth >= 3) continue;
      for (const entry of fs.readdirSync(current.root, { withFileTypes: true })) {
        if (entry.isDirectory() && !/^(?:\.git|node_modules|fh2-mods|media|content|user-data)$/i.test(entry.name)) {
          queue.push({ root: path.join(current.root, entry.name), depth: current.depth + 1 });
        }
      }
    } catch (error) { errors.push({ root: current.root, error: error.message }); }
  }
  return { games, roots, errors, truncated: queue.length > 0 };
}
function progressPath(config) {
  if (!isConfig(config)) return "";
  const source = config.achievement_source;
  if (!path.isAbsolute(source.installRoot || "") || !PROFILE.test(`${source.profile || ""}.ini`)) return "";
  const expected = path.join(source.installRoot, "fh2-mods", "Achievements", `${source.profile}.ini`);
  return samePath(config.save_path, expected) ? expected : "";
}
function parseIni(contents, names) {
  if (!contents.includes("[unlocked]")) throw new Error("FH2 state has no [unlocked] section");
  const snapshot = Object.fromEntries(names.map(name => [name, { earned: false, earned_time: 0 }]));
  let section = "", seenSection = false;
  const seen = new Set();
  for (const raw of contents.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(";")) continue;
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) {
      section = header[1];
      if (section === "unlocked") { if (seenSection) throw new Error("Duplicate FH2 unlocked section"); seenSection = true; }
      continue;
    }
    if (section !== "unlocked") continue;
    const match = /^([a-z0-9_]+)=(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) UTC$/.exec(line);
    if (!match || seen.has(match[1])) throw new Error("Invalid or duplicate FH2 unlock record");
    seen.add(match[1]);
    if (!Object.hasOwn(snapshot, match[1])) throw new Error(`FH2 achievement ${match[1]} is missing from the schema; regenerate it`);
    const iso = `${match[2].replace(" ", "T")}Z`, time = Date.parse(iso);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 19) !== iso.slice(0, 19)) throw new Error("Invalid FH2 unlock time");
    snapshot[match[1]] = { earned: true, earned_time: time };
  }
  return snapshot;
}
function loadConfigSnapshot(config, previous = {}) {
  try {
    const file = progressPath(config);
    if (!file) throw new Error("Invalid FH2 profile source");
    for (const directory of [config.achievement_source.installRoot, path.join(config.achievement_source.installRoot, "fh2-mods"), path.dirname(file)]) {
      if (fs.lstatSync(directory).isSymbolicLink()) throw new Error("Symlinked FH2 profile source is unsupported");
    }
    const schema = JSON.parse(text(path.join(config.config_path, "achievements.json")));
    if (!Array.isArray(schema) || !schema.length) throw new Error("FH2 schema is missing");
    return { valid: true, snapshot: parseIni(text(file), schema.map(entry => entry.name)) };
  } catch (error) { return { valid: false, missing: error.code === "ENOENT", snapshot: previous, error: error.message }; }
}

// Read only declarative metadata, never evaluate C++ rules or load the mod DLL.
// Validate strings against the installed DLL to avoid importing newer mod-only
// achievements into an older installation. No fixed achievement count is used.
function parseDefinitions(source, dll) {
  const body = /const\s+std::vector<Def>\s+kDefs\s*=\s*\{([\s\S]*?)\n\};/.exec(source)?.[1];
  if (!body) throw new Error("Unsupported FH2 metadata format");
  const pattern = /\{("(?:[^"\\]|\\.)*"),\s*("(?:[^"\\]|\\.)*"),\s*("(?:[^"\\]|\\.)*"),\s*(\d+),\s*G::(\w+),[^\n]*\}/g;
  const rows = [...body.matchAll(pattern)];
  if (!rows.length || rows.length !== (body.match(/^\s*\{/gm) || []).length) throw new Error("Incomplete FH2 metadata");
  const names = new Set();
  const schema = rows.map(row => {
    const [id, title, description] = row.slice(1, 4).map(value => JSON.parse(value));
    if (!/^[a-z0-9_]+$/.test(id) || names.has(id)) throw new Error("Invalid or duplicate FH2 metadata ID");
    names.add(id);
    if (![id, title, description].every(value => dll.includes(Buffer.from(`${value}\0`)))) return null;
    return { name: id, displayName: { english: title }, description: { english: description }, hidden: 0,
      points: Number(row[4]), gamerscore: Number(row[4]), group: row[5], icon: "img/fh2.png", icon_gray: "img/fh2.png" };
  }).filter(Boolean);
  if (!schema.some(entry => entry.name === "welcome_festival")) throw new Error("FH2 metadata does not match the installed mod");
  return schema;
}
function scope(game) {
  const source = path.resolve(game.progressFile);
  return crypto.createHash("sha256").update(process.platform === "win32" ? source.toLowerCase() : source).digest("hex").slice(0, 16);
}
function writeChanged(file, value) {
  try { if (JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8"))) === JSON.stringify(value)) return false; }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  writeJsonAtomicSync(file, value, { backup: true }); return true;
}
async function generateConfig(game, configsDir, options = {}) {
  if (options.isCancelled?.()) throw new Error("FH2 generation cancelled");
  const current = installation(game.installRoot, options);
  if (!current || !PROFILE.test(`${game.profile}.ini`) ||
      !samePath(game.progressFile, path.join(current.directory, `${game.profile}.ini`))) throw new Error("Invalid FH2 installation/profile");
  fs.mkdirSync(configsDir, { recursive: true });
  const existing = fs.readdirSync(configsDir).filter(name => name.endsWith(".json")).map(file => {
    try { return { file, config: JSON.parse(fs.readFileSync(path.join(configsDir, file), "utf8")) }; } catch { return null; }
  }).find(entry => entry && isConfig(entry.config) && samePath(progressPath(entry.config), game.progressFile));
  const previous = existing?.config || {};
  const schemaDir = previous.config_path || path.join(configsDir, "schema", "xbox-pc", APPID, scope(game));
  let schema = [], provenance;
  try { schema = JSON.parse(text(path.join(schemaDir, "achievements.json"))); } catch {}
  if (!Array.isArray(schema)) schema = [];
  const dll = fileBytes(current.mod, 32 * 1024 * 1024);
  const modHash = crypto.createHash("sha256").update(dll).digest("hex");
  try { provenance = JSON.parse(text(path.join(schemaDir, "fh2-source.json"))); } catch {}
  let metadataUpdated = false;
  if (!schema.length || options.force || provenance?.modSha256 !== modHash) {
    options.onProgress?.({ phase: "generatingSchema", percent: 15, appid: APPID, itemName: TITLE });
    const source = (await require("axios").get(SOURCE_URL, {
      timeout: 15000, maxContentLength: 1024 * 1024, responseType: "text", transformResponse: [data => data],
    })).data;
    if (typeof source !== "string" || Buffer.byteLength(source) > 1024 * 1024) throw new Error("Invalid FH2 metadata response");
    const byName = new Map(schema.map(entry => [entry.name, entry]));
    schema = parseDefinitions(source, dll).map(entry => {
      const saved = byName.get(entry.name);
      return { ...saved, ...entry, displayName: { ...saved?.displayName, ...entry.displayName },
        description: { ...saved?.description, ...entry.description },
        icon: saved?.icon || entry.icon, icon_gray: saved?.icon_gray || entry.icon_gray };
    });
    provenance = { provider: PROVIDER, url: SOURCE_URL,
      license: "https://github.com/Trinculo54/fh2-achievements/blob/main/LICENSE",
      sha256: crypto.createHash("sha256").update(source).digest("hex"), modSha256: modHash };
    metadataUpdated = true;
  }
  // A partial/newer state must never be silently imported as fewer achievements.
  parseIni(text(game.progressFile), schema.map(entry => entry.name));
  if (options.isCancelled?.()) throw new Error("FH2 generation cancelled");
  fs.mkdirSync(path.join(schemaDir, "img"), { recursive: true });
  const image = path.join(schemaDir, "img", "fh2.png");
  if (!fs.existsSync(image)) fs.copyFileSync(path.join(__dirname, "..", "assets", "icon.png"), image);
  await require("./fh2-achievement-images").updateIcons(schemaDir, schema, options);
  if (options.isCancelled?.()) throw new Error("FH2 generation cancelled");
  const schemaUpdated = writeChanged(path.join(schemaDir, "achievements.json"), schema);
  if (metadataUpdated) writeChanged(path.join(schemaDir, "fh2-source.json"), provenance);
  let name = existing ? path.basename(existing.file, ".json") : sanitizeConfigName(`${TITLE} (Xbox PC - ${game.profile})`);
  if (!existing) { const base = name; let i = 2; while (fs.existsSync(path.join(configsDir, `${name}.json`))) name = `${base} [${i++}]`; }
  const config = { ...previous, name, displayName: TITLE, appid: APPID, xbox_title_id: APPID, platform: "xbox-pc", config_path: schemaDir,
    save_path: game.progressFile, executable: previous.executable || current.executable,
    process_name: previous.process_name || "azimuth.exe", language: previous.language || "english",
    achievement_source: { provider: PROVIDER, installRoot: game.installRoot, profile: game.profile } };
  const configUpdated = writeChanged(path.join(configsDir, `${name}.json`), config);
  require("./achievement-groups").notifyGenerated(path.join(configsDir, `${name}.json`), { created: !existing, regenerated: schemaUpdated, bootMode: options.bootMode });
  return { ...config, config, created: !existing, configUpdated, schemaUpdated, schemaDir };
}
function gameFromConfig(config) {
  const progressFile = progressPath(config);
  if (!progressFile) throw new Error("Invalid FH2 config");
  return { installRoot: config.achievement_source.installRoot, profile: config.achievement_source.profile,
    progressFile, appid: APPID, title: TITLE, platform: "xbox-pc" };
}
async function refreshRarity(config, options = {}) {
  if (!isConfig(config)) throw new Error("Unsupported FH2 config");
  const file = path.join(config.config_path, "achievements.json");
  const read = () => {
    const schema = JSON.parse(text(file));
    if (!Array.isArray(schema) || !schema.length) throw new Error("FH2 schema is missing");
    return schema;
  };
  const { EXOPHASE_RARITY_SOURCE } = require("./exophase-scraper");
  const images = require("./fh2-achievement-images");
  const fetched = await images.fetchCatalog(read(), { ...options, refreshCatalog: true });
  const schema = read(), items = fetched.items || [];
  let matchedCount = 0;
  for (const { entry, item } of images.matchAchievements(schema, items)) {
    const percent = item?.rarityPct;
    if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) continue;
    entry.rarityPct = percent; entry.raritySource = EXOPHASE_RARITY_SOURCE; matchedCount++;
  }
  if (!matchedCount) throw new Error("No FH2 Xbox One rarity matches were found");
  const icons = await images.updateIcons(config.config_path, schema, { ...options, fetched });
  if (options.isCancelled?.()) return { skipped: true, updated: false };
  const updated = writeChanged(file, schema);
  return { updated, matchedCount, fetchedCount: items.length, baseUrl: fetched.baseUrl, icons };
}
function watchConfig(config, callbacks = {}) {
  const target = progressPath(config);
  if (!target) throw new Error("Invalid FH2 watch source");
  let closed = false, closing = false, operation = Promise.resolve(), closePromise;
  let known = callbacks.getCached?.() || {};
  config.__pcPortsClosed = false;
  const initial = loadConfigSnapshot(config, known);
  let needsBaseline = !initial.valid;
  if (initial.valid) { known = initial.snapshot; callbacks.onSeed?.(known); }
  else if (!initial.missing) callbacks.onError?.(initial.error);
  let anchor = path.dirname(target);
  while (!fs.existsSync(anchor) && path.dirname(anchor) !== anchor) anchor = path.dirname(anchor);
  const watcher = require("chokidar").watch(anchor, {
    ignoreInitial: true, ignorePermissionErrors: true, followSymlinks: false,
    depth: path.relative(anchor, path.dirname(target)).split(path.sep).filter(Boolean).length + 1,
    ignored: candidate => !inside(candidate, target),
    awaitWriteFinish: { stabilityThreshold: 350, pollInterval: 75 },
  });
  const hit = (file, flush = false) => {
    if (closed || closing && !flush || !samePath(file, target)) return;
    operation = operation.then(async () => {
      const parsed = loadConfigSnapshot(config, known);
      if (!parsed.valid) { if (!parsed.missing) callbacks.onError?.(parsed.error); return; }
      if (needsBaseline) { needsBaseline = false; known = parsed.snapshot; callbacks.onSeed?.(known); return; }
      await callbacks.onEvent?.(target, parsed.snapshot); known = parsed.snapshot;
    }).catch(error => callbacks.onError?.(error.message));
  };
  watcher.on("add", hit).on("change", hit).on("error", error => callbacks.onError?.(error.message));
  let resolveReady;
  const readyPromise = new Promise(resolve => {
    resolveReady = resolve;
    watcher.once("ready", () => { hit(target); resolve(true); });
    watcher.once("error", () => resolve(false));
  });
  return { appid: config.appid, meta: config, readyPromise, close: () => {
    if (closePromise) return closePromise;
    closing = true; resolveReady(false);
    closePromise = (async () => { await watcher.close(); hit(target, true); await operation; closed = true; config.__pcPortsClosed = true; })();
    return closePromise;
  } };
}
module.exports = { PROVIDER, APPID, TITLE, isConfig, installation, gamesAt, discoverGames, progressPath,
  samePath, inside, parseIni, parseDefinitions, loadConfigSnapshot, generateConfig, gameFromConfig, watchConfig, refreshRarity,
  cacheOptions: () => ({}) };
