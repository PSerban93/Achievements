"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const state = require("./x360-recomp-state");
const { allowed, child, literalPath, token, inside, local, context, readCatalogue, runtimeManifest, readIni } = require("./evac-installation");

const programChecks = new Map();
function verifyProgram(file, definitions) {
  const fd = fs.openSync(file, "r");
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size > 256 * 1024 * 1024 || !definitions.some(entry => entry.bytes === before.size)) throw new Error("EVAC XEX size does not match its data manifest");
    const signature = [before.size, before.mtimeMs, before.ctimeMs, before.ino, before.dev].join(":");
    let cached = programChecks.get(file);
    if (cached?.signature !== signature) {
      const hash = crypto.createHash("sha256"), buffer = Buffer.alloc(1024 * 1024);
      for (let at = 0; at < before.size;) {
        const bytes = fs.readSync(fd, buffer, 0, Math.min(buffer.length, before.size - at), at);
        if (!bytes) throw new Error("EVAC XEX changed during identity verification");
        hash.update(buffer.subarray(0, bytes)); at += bytes;
      }
      const after = fs.fstatSync(fd);
      if ([after.size, after.mtimeMs, after.ctimeMs, after.ino, after.dev].join(":") !== signature) throw new Error("EVAC XEX changed during identity verification");
      cached = { signature, hash: hash.digest("hex") };
      if (programChecks.size >= 128) programChecks.clear();
      programChecks.set(file, cached);
    }
    if (!definitions.some(entry => entry.bytes === before.size && entry.sha256.toLowerCase() === cached.hash)) throw new Error("EVAC XEX belongs to another game or unsupported data version");
  } finally { fs.closeSync(fd); }
}
function hasHint(root, options) { return !!context(root, options); }
function validateKnown(config, options) {
  // Called by the main process's quick classifier. Full program hashes are
  // verified only by discoverAt in the discovery worker, never on this path.
  const root = config.x360_recomp_install_root, id = config.x360_recomp_evac_game_id;
  if (!root || !token(id)) return false;
  try {
    const found = context(root, options);
    if (!found) return false;
    const catalogue = readCatalogue(found, options);
    if (catalogue.format !== 1 || catalogue.runtimeContract !== 1 || !Array.isArray(catalogue.games)) return false;
    const entries = catalogue.games.filter(entry => entry.id === id && entry.backend === "xbox360" && entry.integrated === true && !entry.comingSoon);
    if (entries.length !== 1) return false;
    runtimeManifest(found, entries[0], options);
    const executable = local(root, entries[0].executable, options.isBlocked);
    return options.isPeFile(executable) && allowed(config.x360_recomp_xex_path, options.isBlocked) &&
      options.readXexTitle(config.x360_recomp_xex_path) === config.appid;
  } catch { return false; }
}
function profileRoot(config) {
  const id = config.evacId || config.x360_recomp_evac_game_id, root = config.installRoot || config.x360_recomp_install_root;
  return root && token(id) ? child(child(root, "user-data"), id) : "";
}
function profileForFile(config, file) {
  if (typeof file !== "string" || !file) return "";
  const root = profileRoot(config);
  if (!root || !inside(root, file)) return "";
  const parts = path.relative(root, file).split(path.sep);
  return parts.length === 3 && token(parts[0]) && parts[1].toLowerCase() === "achievements" &&
    parts[2].toUpperCase() === `${config.titleId || config.appid}.TOML` ? parts[0] : "";
}
function progressSources(game, options = {}) {
  const blocked = options.isBlocked || (() => false), root = profileRoot(game), profiles = {}, progress = {}, metadata = [], errors = [];
  if (!root || !allowed(root, blocked)) return { profiles, progress, metadata, errors };
  let folders = [];
  try { folders = fs.readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && token(entry.name)).map(entry => entry.name); }
  catch (error) { if (error.code !== "ENOENT") errors.push({ root, error: error.message }); }
  if (!folders.includes("default")) folders.unshift("default");
  const prior = (options.existingConfigs || []).find(config => config.x360_recomp_adapter === "evac" && matchesInstallation(config, game));
  for (const name of Object.keys(prior?.x360_recomp_profiles || {})) {
    const descriptor = prior.x360_recomp_progress?.[name];
    if (!folders.includes(name) && token(name) && descriptor?.format === "toml" && profileForFile(game, descriptor.file) === name &&
        state.hasConfirmedProgress({ x360_recomp_progress: { entry: descriptor } })) folders.push(name);
  }
  if (folders.length > 128) throw new Error("Too many EVAC player profiles");
  for (const name of folders.sort()) {
    const userRoot = child(root, name), file = child(child(userRoot, "achievements"), `${game.titleId}.toml`);
    if (!allowed(file, blocked)) continue;
    const parsed = state.readSnapshot(file), old = prior?.x360_recomp_progress?.[name];
    if (!parsed.valid && !parsed.missing) errors.push({ file, error: parsed.error });
    profiles[name] = userRoot;
    progress[name] = { format: "toml", file, source: "evac-profile", confirmed: parsed.valid ||
      state.samePath(old?.file, file) && state.hasConfirmedProgress({ x360_recomp_progress: { entry: old } }) };
    const exported = child(child(userRoot, "metadata"), "achievements.toml");
    if (allowed(exported, blocked) && fs.existsSync(exported)) metadata.push(exported);
  }
  // Definitions exported next to the actual game/runtime are local evidence,
  // not progress from another installation or a global Documents search.
  for (const directory of [game.evacDataRoot, game.installRoot && token(game.evacId) ? path.join(game.installRoot, "runtime", "games", game.evacId) : ""].filter(Boolean)) {
    for (const relative of ["metadata/achievements.toml", "achievements.toml"]) {
      const file = path.join(directory, relative);
      if (!allowed(file, blocked) || !fs.existsSync(file)) continue;
      try {
        const parsed = state.readMetadataFile(file);
        if (parsed.titleId && parsed.titleId !== game.titleId) throw new Error("EVAC local TOML belongs to another Xbox title");
        if (!parsed.titleId || !Array.isArray(parsed.doc.achievements) || !parsed.doc.achievements.length) continue;
        metadata.unshift(file);
      } catch (error) { errors.push({ file, error: error.message }); }
    }
  }
  metadata.splice(0, metadata.length, ...new Set(metadata));
  return { profiles, progress, metadata, errors };
}
function discoverAt(root, options = {}) {
  const found = context(root, options);
  if (!found) return null;
  const blocked = options.isBlocked || (() => false), games = [], errors = [];
  try {
    const catalogue = readCatalogue(found, options);
    if (catalogue.format !== 1 || catalogue.runtimeContract !== 1 || !Array.isArray(catalogue.games) || catalogue.games.length > 128) throw new Error("Unsupported EVAC game catalogue");
    const preferredConfig = child(child(root, "user-data"), "config.ini");
    const config = fs.existsSync(preferredConfig) ? preferredConfig : child(root, "config.ini");
    if (!allowed(config, blocked)) throw new Error("Excluded or linked EVAC configuration");
    const settings = readIni(config), seen = new Set();
    const supported = catalogue.games.filter(entry => entry?.backend === "xbox360" && entry.integrated === true && !entry.comingSoon);
    if (new Set(supported.map(entry => entry.id)).size !== supported.length) throw new Error("Duplicate EVAC game identity");
    for (const entry of supported) {
      try {
        if (!token(entry.id) || typeof entry.name !== "string" || !entry.name.trim() || seen.has(entry.id)) throw new Error("Invalid or duplicate EVAC game identity");
        seen.add(entry.id);
        const executable = local(root, entry.executable, blocked);
        if (!options.isPeFile(executable)) continue;
        const runtimeFile = runtimeManifest(found, entry, options);
        const configured = settings[`game.${entry.id.toLowerCase()}.data_dir`];
        const dataRoot = configured !== undefined ? literalPath(configured, root) : local(root, entry.dataDirectory, blocked);
        if (!dataRoot) throw new Error("Unresolved EVAC game data directory");
        if (!allowed(dataRoot, blocked)) continue;
        const writable = [profileRoot({ installRoot: root, evacId: entry.id }),
          path.join(root, "prepared", entry.id), path.join(root, "logs", entry.id),
          path.join(root, "cache", entry.id, "contract-1"), path.join(root, "user-data", "cache")];
        if (writable.some(directory => inside(directory, dataRoot) || inside(dataRoot, directory))) throw new Error("EVAC game data overlaps its writable directories");
        const xexPath = child(dataRoot, "default.xex");
        if (!allowed(xexPath, blocked)) continue;
        const titleId = options.readXexTitle(xexPath);
        if (!titleId) continue; // Shipped executables are not installed game data.
        let dataManifest = "";
        if (!entry.releaseEntry) {
          dataManifest = local(child(root, "games"), entry.dataManifest, blocked);
          const declared = JSON.parse(state.readStateText(dataManifest));
          if (declared.format !== 1 || declared.game !== entry.id || declared.titleId !== undefined && state.titleId(declared.titleId) !== titleId) throw new Error("EVAC data manifest game/TitleID mismatch");
          const definitions = [...(Array.isArray(declared.files) ? declared.files : []),
            ...(Array.isArray(declared.variants) ? declared.variants.flatMap(variant => Array.isArray(variant.files) ? variant.files : []) : [])]
            .filter(file => file.program === true && typeof file.path === "string" && file.path.toLowerCase() === "default.xex");
          if (!definitions.length || definitions.some(file => !Number.isSafeInteger(file.bytes) || file.bytes < 24 || typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(file.sha256))) throw new Error("Invalid EVAC XEX definition in data manifest");
          verifyProgram(xexPath, definitions);
        }
        const game = { appid: titleId, titleId, title: entry.name.trim(), adapter: "evac", installRoot: root, executable: found.launcher,
          evacId: entry.id, evacDataRoot: dataRoot, evacExecutable: executable, preferredProfile: "default",
          native: { id: titleId, title: entry.name.trim(), names: [], processName: path.basename(executable) },
          xexPath, metadataPaths: [], pathConfigFiles: [found.catalogue, config, path.join(root, "user-data", "config.ini"), path.join(root, "config.ini"), dataManifest, runtimeFile].filter(Boolean),
          evacPackageKind: found.kind, declarations: [], installationConfirmed: true, sourceOnly: false };
        const sources = progressSources(game, options); errors.push(...sources.errors);
        game.metadataPaths = sources.metadata;
        game.stateAliases = [dataRoot, path.dirname(executable), ...Object.values(sources.profiles)];
        games.push(game);
      } catch (error) { errors.push({ root, game: entry.id, error: error.message }); }
    }
    const duplicateTitles = new Set(games.filter(game => games.some(other => game !== other && game.titleId === other.titleId)).map(game => game.titleId));
    for (const id of duplicateTitles) errors.push({ root, appid: id, error: "Multiple EVAC entries share one TitleID; separate manifests required" });
    return { games: games.filter(game => !duplicateTitles.has(game.titleId)), errors };
  } catch (error) { errors.push({ root, error: error.message }); return { games, errors }; }
}
function matchesInstallation(config, game) {
  if (config.platform !== "x360recomp" || config.appid !== game.titleId ||
      config.x360_recomp_evac_game_id && config.x360_recomp_evac_game_id !== game.evacId) return false;
  if (state.samePath(config.x360_recomp_install_root, game.installRoot)) return true;
  if (state.samePath(config.x360_recomp_install_root, game.evacDataRoot) ||
      state.samePath(config.x360_recomp_install_root, path.dirname(game.evacExecutable || "")) && state.samePath(config.executable, game.evacExecutable)) return true;
  return Object.keys(config.x360_recomp_profiles || {}).some(profile => !!profileForFile(game, state.progressPath(config, profile)));
}
function ownsConfig(config) {
  if (config.platform !== "x360recomp") return false;
  if (config.x360_recomp_adapter === "evac" && token(config.x360_recomp_evac_game_id)) return true;
  // Do not skip a legacy executable/save-only root before discoverAt can
  // associate it with its catalogue entry and validate the original XEX.
  for (const source of Object.values(config.x360_recomp_progress || {})) {
    if (!source.file || path.basename(source.file).toUpperCase() !== `${config.appid}.TOML`) continue;
    const profile = path.dirname(path.dirname(source.file)), game = path.dirname(profile), data = path.dirname(game);
    if (path.basename(data).toLowerCase() !== "user-data" || !token(path.basename(game)) || !token(path.basename(profile))) continue;
    const root = path.dirname(data);
    if (context(root)) return true;
  }
  return false;
}
function argumentsFor(id, profile) {
  if (!token(id) || !token(profile)) throw new Error("Invalid EVAC game/profile selection");
  return `--game ${id} --profile ${profile}`;
}
function launchFor(game, options = {}) {
  const matches = (options.existingConfigs || []).filter(config => matchesInstallation(config, game));
  const exact = matches.find(config => state.samePath(config.x360_recomp_install_root, game.installRoot));
  if (!exact && matches.length > 1) throw new Error("Multiple existing configs match this EVAC installation");
  const previous = exact || matches[0], generated = previous?.x360_recomp_generated_launch;
  let profile = previous?.x360_recomp_profile || "default";
  if (previous && previous.x360_recomp_adapter !== "evac") profile = profileForFile(game, state.progressPath(previous)) || "default";
  if (!token(profile)) throw new Error("Unsupported EVAC player profile");
  const edited = previous && (previous.executable && !state.samePath(previous.executable, generated?.executable || game.executable) ||
    String(previous.arguments || "") !== String(generated?.arguments || "") ||
    previous.working_directory && !state.samePath(previous.working_directory, generated?.workingDirectory || game.installRoot));
  const executable = previous?.executable || game.executable;
  return edited ? { executable, arguments: previous.arguments || "", workingDirectory: previous.working_directory || path.dirname(executable), runtime: {}, source: "config-launch" } :
    { executable: game.executable, arguments: argumentsFor(game.evacId, profile), workingDirectory: game.installRoot, runtime: {}, source: "auto" };
}
function syncProfileLaunch(config, profile) {
  const args = argumentsFor(config.x360_recomp_evac_game_id, profile), generated = config.x360_recomp_generated_launch;
  if (!generated || config.arguments !== generated.arguments || !state.samePath(config.executable, generated.executable) ||
      !state.samePath(config.working_directory || path.dirname(config.executable), generated.workingDirectory)) return false;
  config.arguments = args;
  config.x360_recomp_generated_launch = { ...generated, arguments: args };
  return true;
}

module.exports = { token, hasHint, validateKnown, discoverAt, profileRoot, profileForFile, progressSources, matchesInstallation, ownsConfig, launchFor, syncProfileLaunch };
