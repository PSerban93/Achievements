const { parseSteamCommunityTitle } = require("./steam-community-schema");
// auto-config-generator.js
const { app } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const axios = require("axios");
const { fork } = require("child_process");
const { createSchemaDownloadWarningReceiver } = require("./schema-download-warning");
const ini = require("ini");
const CRC32 = require("crc-32");
const { loadAchievementsFromSaveFile } = require("./achievement-data");
const { sanitizeConfigName } = require("./config-name");
const { normalizeUplaySchema } = require("./uplay-achievement-identity");
const { createLogger } = require("./logger");
const {
  buildGogOfficialSnapshot,
  ensureGogOfficialSchema,
  parseGameplayDirIdentity,
  resolveGogGalaxyLaunchMetadataByProductId,
  resolveGogGalaxyProductByProductId,
  resolveGogOfficialGameplayEntryForProduct,
  waitForStableGogGameplayDb,
} = require("./gog-galaxy-local");
const {
  buildUbisoftOfficialSnapshot,
  ensureUbisoftOfficialSchema,
  readUbisoftSpoolFile,
  resolveUbisoftAchievementsArchiveForAppId,
  resolveUbisoftOfficialSpoolEntryForAppId,
  resolveUbisoftSteamAppId,
} = require("./ubisoft-connect-local");
const {
  buildEaOfficialSnapshot,
  ensureEaOfficialSchema,
  resolveEaOfficialAchievementSetForAppId,
  resolveEaOfficialVerboseLogPath,
} = require("./ea-desktop-local");
const autoConfigLogger = createLogger("autoconfig");
const {
  normalizePlatform,
  inferPlatformAndSteamId,
  sanitizeAppId,
} = require("./config-platform-migrator");
const {
  lookupSteamDbName,
  lookupUplayMappingEntry,
} = require("./local-game-name-cache");
const uplayMappingStore = require("./uplay-mapping-store");
const { fetchSteamDbLaunchMetadata } = require("./steamdb-launch-metadata");
const {
  hasSchemaParseOutputArtifacts,
  readSchemaParseGeneratedDisplayName,
  resolveSchemaParseAppOutputDir,
  resolveSchemaParseRuntimeDir,
} = require("./steam-schema-parse");
const { resolveEpicArtifactIdentity } = require("./epic-identity");
const { fetchEpicCatalogItem } = require("./epic-api");
const { resolveEpicGameIdentity } = require("./epic-game-identity");
const { isEmulatorGeneration, blacklistScope, generationDetail, getGenerationBlacklistDecision, getEpicIdentityAliases } = require("./emulator-generation-result");
const { createBlacklistState } = require("./blacklist-identity");
const { watchGenerationProcess } = require("./generation-process-timeout");
const { attachSchemaParseCoordinator, IPC_ENV: SCHEMA_PARSE_IPC_ENV } = require("./schema-parse-coordinator");
let autoGenerationBlacklistHandler = null;
let generatedConfigPlatinumHandler = null;
let generatedConfigExecutableHandler = null;
const { notifyGenerated: notifyGeneratedConfigAchievementGroups } = require("./achievement-groups");
const generatedConfigEnrichment = require("./generated-config-enrichment").createGeneratedConfigEnrichment({
  findExecutable: (config, metadata) => require("./game-executable-finder").autoFindExecutable(config, metadata),
  onUpdated: (file, config) => generatedConfigExecutableHandler?.(file, config),
  onReady: (file, details) => {
    if (details.platinum) notifyGeneratedConfigPlatinum(file);
    notifyGeneratedConfigAchievementGroups(file, details);
  },
  logger: { info: (...args) => autoConfigLogger.info(...args), warn: (...args) => autoConfigLogger.warn(...args) },
});
function configureGeneratedConfigExecutable(handler) { generatedConfigExecutableHandler = handler; }
function isGeneratedConfigEnrichmentPending(file) { return generatedConfigEnrichment.hasPending(file); }
function notifyGeneratedConfigEnrichment(file, details, opts = {}) {
  if (opts.deferAchievementGroups) { opts.deferredConfigEnrichment?.set(path.resolve(file), details); return; }
  void generatedConfigEnrichment.enqueue(file, { ...details, bootMode: opts.bootMode, generationId: opts.generationId });
}
function configureGeneratedConfigPlatinum(handler) {
  generatedConfigPlatinumHandler = typeof handler === "function" ? handler : null;
}
function notifyGeneratedConfigPlatinum(filePath) {
  if (!generatedConfigPlatinumHandler) return;
  // Enrichment runs after schema generation (including rarity), without holding
  // the batch open or changing its successful result on a lookup failure.
  Promise.resolve().then(() => generatedConfigPlatinumHandler(filePath)).catch(error => {
    autoConfigLogger.warn("platinum:lookup-failed", { filePath, error: error?.message || String(error) });
  });
}
function configureAutoGenerationBlacklist(handler) {
  autoGenerationBlacklistHandler = typeof handler === "function" ? handler : null;
}
async function persistGenerationBlacklist(result) {
  if (!result) return result;
  // Earlier negative lookups must survive a later success or technical failure.
  if (result.platformResultsPersisted !== true && Array.isArray(result.platformResults)) {
    for (const platformResult of result.platformResults) {
      await persistGenerationBlacklist(platformResult);
    }
    result.platformResultsPersisted = true;
  }
  if (!blacklistScope(result)) return result;
  if (result.blacklistPersisted === true) return result;
  if (!autoGenerationBlacklistHandler) throw new Error("Automatic generation blacklist handler is unavailable");
  const persisted = await autoGenerationBlacklistHandler(result);
  if (persisted?.applied === false) {
    result.status = "existing-schema";
    result.reason = persisted.reason || "existing-valid-schema";
    result.blacklistScope = null;
  } else {
    result.blacklistPersisted = true;
  }
  return result;
}
function skippedGenerationResult(outcome) {
  return { ...outcome, created: false, updated: false, skipped: true, pendingSchema: false,
    reason: outcome.status, failed: ["technical-error", "ambiguous"].includes(outcome.status) };
}
const {
  hasProcessNameValue,
  normalizeProcessNameValue,
} = require("./process-name-utils");
const userDataDir = app?.getPath("userData")
  ? app.getPath("userData")
  : path.join(os.tmpdir(), "Achievements");
let preferencesPath = path.join(userDataDir, "preferences.json");
const defaultUplaySteamMapPath = path.join(
  __dirname,
  "..",
  "assets",
  "uplay-steam.json",
);
let uplaySteamMapPath = path.join(userDataDir, "uplay-steam.json");
function ensureUplayMappingFile() {
  try {
    if (fs.existsSync(uplaySteamMapPath)) return;
    const source =
      fs.existsSync(defaultUplaySteamMapPath) &&
      fs.statSync(defaultUplaySteamMapPath).isFile()
        ? defaultUplaySteamMapPath
        : null;
    fs.mkdirSync(path.dirname(uplaySteamMapPath), { recursive: true });
    if (source) {
      fs.copyFileSync(source, uplaySteamMapPath);
    } else {
      fs.writeFileSync(uplaySteamMapPath, "[]", "utf8");
    }
    autoConfigLogger.info("uplay-mapping:initialized", {
      path: uplaySteamMapPath,
      source: source || null,
    });
  } catch (err) {
    autoConfigLogger.warn("uplay-mapping:init-failed", {
      error: err?.message || String(err),
      target: uplaySteamMapPath,
    });
  }
}
ensureUplayMappingFile();
uplayMappingStore.configure({
  runtimePath: uplaySteamMapPath,
  assetPath: defaultUplaySteamMapPath,
});
uplayMappingStore.reloadSnapshot({ preserveLastValid: true });
const uplayToSteam = uplayMappingStore.getMap();
const SCHEMA_LANGUAGE_VALUES = [
  "arabic",
  "bulgarian",
  "schinese",
  "tchinese",
  "czech",
  "danish",
  "dutch",
  "english",
  "finnish",
  "french",
  "german",
  "greek",
  "hungarian",
  "indonesian",
  "italian",
  "japanese",
  "koreana",
  "norwegian",
  "polish",
  "portuguese",
  "brazilian",
  "romanian",
  "russian",
  "spanish",
  "latam",
  "swedish",
  "thai",
  "turkish",
  "ukrainian",
  "vietnamese",
];
const ACHGEN_UI_SUPPRESSED_MESSAGES = new Set([
  "rarity:steam:request",
  "rarity:steam:success",
  "rarity:steam:written",
  "rarity:epic:request",
  "rarity:epic:success",
  "rarity:epic:written",
  "rarity:gog:request",
  "rarity:gog:success",
  "rarity:gog:written",
]);
function shouldSuppressAchgenMessageInUi(message) {
  const msg = String(message || "")
    .trim()
    .replace(/^[\u2705\u2139\u23ed\u23e9\u26a0]\s*/i, "");
  if (!msg) return true;
  return ACHGEN_UI_SUPPRESSED_MESSAGES.has(msg);
}
const gogNameFallbackAppIds = new Set();
function reloadUplayMappingFromDisk() {
  const result = uplayMappingStore.reloadSnapshot({ preserveLastValid: true });
  if (!result.ok) {
    autoConfigLogger.warn("uplay-mapping:reload-failed", {
      error: result.error?.message || "Invalid Uplay mapping",
      preserved: result.preserved === true,
      entries: result.entries,
    });
    return false;
  }
  return true;
}

async function waitForUplayMappingReady(reason) {
  const before = uplayMappingStore.getStatus();
  const result = await uplayMappingStore.waitUntilReady();
  const after = uplayMappingStore.getStatus();
  if (after.refreshGeneration !== before.refreshGeneration) {
    autoConfigLogger.info("uplay-mapping:ready", {
      reason,
      source: after.source,
      entries: after.entries,
      version: after.version,
      refreshOk: result?.refreshResult?.ok !== false,
    });
  }
  return result;
}
function loadConfigVariantIndex(outputDir) {
  const map = new Map();
  try {
    if (!fs.existsSync(outputDir)) return map;
    const files = fs
      .readdirSync(outputDir)
      .filter((f) => f.toLowerCase().endsWith(".json"));
    for (const file of files) {
      const full = path.join(outputDir, file);
      try {
        const data = JSON.parse(fs.readFileSync(full, "utf8"));
        const appid = sanitizeAppId(
          data?.appid || data?.appId || data?.steamAppId,
        );
        if (!appid) continue;
        const platform = normalizePlatform(data?.platform) || "steam";
        const name = data?.name || path.basename(file, ".json");
        if (!map.has(appid)) map.set(appid, new Map());
        map.get(appid).set(platform, { filePath: full, name });
      } catch {}
    }
  } catch (err) {
    autoConfigLogger.warn("config-index:build-failed", {
      error: err?.message || String(err),
    });
  }
  return map;
}

function registerConfigVariant(index, appid, platform, info) {
  const key = sanitizeAppId(appid);
  if (!key || !info?.filePath) return;
  const normalizedPlatform = normalizePlatform(platform) || "steam";
  if (!index.has(key)) index.set(key, new Map());
  index.get(key).set(normalizedPlatform, {
    filePath: info.filePath,
    name: info.name,
  });
}

function resolveExistingVariant(index, appid, platform) {
  const key = sanitizeAppId(appid);
  if (!key) return null;
  const bucket = index.get(key);
  if (!bucket) return null;
  const normalizedPlatform = normalizePlatform(platform) || "steam";
  return bucket.get(normalizedPlatform) || null;
}

function resolveConfigTarget({ outputDir, baseName, appid, platform, index }) {
  const existing = resolveExistingVariant(index, appid, platform);
  if (existing) {
    return {
      filePath: existing.filePath,
      name: existing.name || baseName,
      reused: true,
    };
  }
  const platformLabel =
    platform === "uplay"
      ? "Uplay"
      : platform === "ubisoft-official"
        ? "Ubisoft Official"
        : platform === "ea-official"
          ? "EA Official"
          : platform === "gog"
            ? "GOG"
            : platform === "gog-official"
              ? "GOG Official"
              : platform === "epic"
                ? "Epic"
                : "Steam";
  let candidateName = baseName;
  let candidatePath = path.join(outputDir, `${candidateName}.json`);
  let suffix = 1;
  while (fs.existsSync(candidatePath)) {
    const label = suffix === 1 ? platformLabel : `${platformLabel} ${suffix}`;
    candidateName = `${baseName} (${label})`;
    candidatePath = path.join(outputDir, `${candidateName}.json`);
    suffix++;
  }
  return { filePath: candidatePath, name: candidateName, reused: false };
}

function resolvePlatformMetadata({ appid, mapping, forcePlatform }) {
  const normalizedForce = normalizePlatform(forcePlatform) || "";
  const sanitizedMappingSteamId = mapping?.steam_appid
    ? sanitizeAppId(mapping.steam_appid)
    : "";
  const mappingForInference =
    normalizedForce === "steam" || normalizedForce === "epic" ? null : mapping;
  const seed = {
    appid,
    platform: normalizedForce || undefined,
    steamAppId: sanitizedMappingSteamId || undefined,
  };
  const { platform, steamAppId } = inferPlatformAndSteamId({
    config: seed,
    mapping: mappingForInference,
  });
  return {
    platform: platform || normalizedForce || "steam",
    steamAppId: steamAppId || "",
  };
}
function readPrefsSafe() {
  try {
    return fs.existsSync(preferencesPath)
      ? JSON.parse(fs.readFileSync(preferencesPath, "utf8"))
      : {};
  } catch {
    return {};
  }
}

function normalizeSchemaLanguageList(value) {
  const allowed = new Set(SCHEMA_LANGUAGE_VALUES);
  const list = Array.isArray(value) ? value : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const token = String(item || "")
      .trim()
      .toLowerCase();
    if (!token || !allowed.has(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

function resolveSchemaLanguagesForGenerator(candidate = undefined) {
  const source =
    candidate !== undefined ? candidate : readPrefsSafe()?.schemaLanguages;
  const normalized = normalizeSchemaLanguageList(source);
  if (normalized.length) return normalized;
  if (candidate !== undefined || source !== undefined) return ["english"];
  return [...SCHEMA_LANGUAGE_VALUES];
}
function getGeneratorBlacklistDecision(appid, platform = null, options = {}) {
  const state = options.state || createBlacklistState(readPrefsSafe());
  const mode = normalizePlatform(platform) || "auto";
  // A newly updated local mapping can make an otherwise blocked raw ID a
  // valid Uplay candidate. Refresh the snapshot without any network lookup.
  if (mode === "auto" || mode === "uplay") uplayMappingStore.reloadSnapshot({ preserveLastValid: true });
  return getGenerationBlacklistDecision(appid, mode, state, { ...options, mapping: uplayMappingStore.lookup(appid) });
}
function readJsonSafe(fp) {
  try {
    return JSON.parse(fs.readFileSync(fp, "utf8"));
  } catch {
    return null;
  }
}
function looksLikeSchemaPayload(parsed) {
  return Array.isArray(parsed) || Array.isArray(parsed?.achievements);
}
function resolveExistingConfigSchemaInfo(config, appid = "") {
  const basePath = String(config?.config_path || "").trim();
  if (!basePath) return null;
  const normalizedAppId = String(appid || config?.appid || "").trim();
  const candidates = [
    path.join(basePath, "achievements.json"),
    path.join(basePath, "steam_settings", "achievements.json"),
  ];
  if (normalizedAppId) {
    candidates.push(path.join(basePath, normalizedAppId, "achievements.json"));
  }
  for (const schemaPath of candidates) {
    if (!fs.existsSync(schemaPath)) continue;
    const parsed = readJsonSafe(schemaPath);
    if (!looksLikeSchemaPayload(parsed)) continue;
    return {
      configPath: basePath,
      schemaPath,
    };
  }
  return null;
}
function normalizeSavePath(p) {
  if (!p) return "";
  if (process.platform !== "win32") return path.normalize(String(p).trim()).replace(/[\\/]+$/g, "");
  return String(p)
    .trim()
    .replace(/[\\/]+/g, "\\")
    .replace(/\\+$/g, "")
    .toLowerCase();
}
function findExistingConfigBySavePath(index, appid, expectedSavePath) {
  const key = sanitizeAppId(appid);
  if (!key) return null;
  const normalizedExpected = normalizeSavePath(expectedSavePath);
  if (!normalizedExpected) return null;
  const bucket = index.get(key);
  if (!bucket) return null;
  for (const entry of bucket.values()) {
    if (!entry?.filePath) continue;
    const cfg = readJsonSafe(entry.filePath);
    if (!cfg) continue;
    const cfgSavePath = normalizeSavePath(cfg.save_path || cfg.savePath || "");
    if (cfgSavePath && cfgSavePath === normalizedExpected) {
      return {
        filePath: entry.filePath,
        name: cfg.name || entry.name || null,
        config: cfg,
      };
    }
  }
  return null;
}
async function maybeSeedAchCache({
  appid,
  configName,
  save_path,
  config_path,
  platform = "steam",
  onSeedCache,
}) {
  if (typeof onSeedCache !== "function" || !save_path) return;
  const id = String(appid);
  const meta = { appid: id, config_path, platform };
  const candidates = [
    path.join(save_path, "gameplay.db"),
    path.join(save_path, "achievements.json"),
    path.join(save_path, id, "achievements.json"),
    path.join(save_path, "steam_settings", id, "achievements.json"),
    path.join(save_path, "achievements.ini"),
    path.join(save_path, "stats.ini"),
    path.join(save_path, "SteamData", "user_stats.ini"),
    path.join(save_path, id, "SteamData", "user_stats.ini"),
    path.join(save_path, "Stats", "achievements.ini"),
    path.join(save_path, "Stats", "stats.ini"),
    path.join(save_path, id, "achievements.ini"),
    path.join(save_path, "stats.bin"),
    path.join(save_path, id, "stats.bin"),
  ];
  if (String(platform || "").trim().toLowerCase() === "uplay") {
    candidates.unshift(path.join(save_path, "achievements.cfg"));
  }
  let snapshot = null;
  for (const fp of candidates) {
    try {
      if (!fs.existsSync(fp)) continue;
      const cur = loadAchievementsFromSaveFile(
        path.dirname(fp),
        {},
        { configMeta: meta },
      );
      if (cur && Object.keys(cur).length) {
        snapshot = { ...(snapshot || {}), ...cur };
      }
    } catch (err) {
      autoConfigLogger.warn("seed-cache:candidate-failed", {
        appid: id,
        configName,
        path: fp,
        error: err?.message || String(err),
      });
    }
  }
  if (snapshot && Object.keys(snapshot).length) {
    try {
      onSeedCache({ appid: id, configName, snapshot });
      autoConfigLogger.info("seed-cache:success", {
        appid: id,
        configName,
        entries: Object.keys(snapshot).length,
      });
    } catch (err) {
      autoConfigLogger.error("seed-cache:handler-error", {
        appid: id,
        configName,
        error: err?.message || String(err),
      });
    }
  }
}
function sanitizeFilename(name) {
  return sanitizeConfigName(name);
}

function applyLaunchMetadataToConfig(configData, metadata) {
  if (!configData || !metadata) return false;
  let changed = false;
  for (const field of ["relative_executable", "relative_working_directory"]) {
    if (typeof metadata[field] === "string" && metadata[field].trim() && !String(configData.launch_metadata?.[field] || "").trim()) {
      configData.launch_metadata = { ...configData.launch_metadata, [field]: metadata[field] };
      changed = true;
    }
  }
  const processName = normalizeProcessNameValue(metadata.process_name);
  const args = String(metadata.arguments || "");
  if (
    hasProcessNameValue(processName) &&
    !hasProcessNameValue(configData.process_name)
  ) {
    configData.process_name = processName;
    changed = true;
  }
  if (args && !String(configData.arguments || "").trim()) {
    configData.arguments = args;
    changed = true;
  }
  return changed;
}

function applyExecutableLaunchMetadataToConfig(configData, metadata) {
  if (!configData || !metadata) return false;
  let changed = applyLaunchMetadataToConfig(configData, metadata);
  const executable = String(metadata.executable || "").trim();
  if (executable && !String(configData.executable || "").trim()) {
    configData.executable = executable;
    changed = true;
  }
  return changed;
}

async function generateGogOfficialConfigForProduct(
  appid,
  outputDir,
  opts = {},
) {
  opts = require("./platform-source-paths").sourceOptions(opts, opts.savePathOverride || opts.gogGameplayDbPath);
  const productId = String(appid || "").trim();
  if (!/^\d+$/.test(productId)) {
    autoConfigLogger.error("gog-official:invalid-product-id", {
      appid: productId,
    });
    throw new Error(`Invalid GOG Product ID: ${productId}`);
  }

  const configVariantIndex = loadConfigVariantIndex(outputDir);
  const product = resolveGogGalaxyProductByProductId(productId, {
    sourceContext: opts.sourceContext,
    storageDbPath: opts.storageDbPath,
  });
  const gogLaunchMetadata = resolveGogGalaxyLaunchMetadataByProductId(
    productId,
    {
      sourceContext: opts.sourceContext,
      storageDbPath: opts.storageDbPath,
    },
  );

  let gameplayDir =
    typeof opts.savePathOverride === "string"
      ? opts.savePathOverride.trim()
      : "";
  let gameplayDbPath =
    typeof opts.gogGameplayDbPath === "string"
      ? opts.gogGameplayDbPath.trim()
      : "";
  let clientId =
    typeof opts.gogClientId === "string" ? opts.gogClientId.trim() : "";
  let userId = typeof opts.gogUserId === "string" ? opts.gogUserId.trim() : "";

  if (gameplayDbPath && !gameplayDir) {
    gameplayDir = path.dirname(gameplayDbPath);
  }
  if (gameplayDir && (!clientId || !userId)) {
    const parsedIdentity = parseGameplayDirIdentity(gameplayDir);
    clientId = clientId || parsedIdentity.clientId || "";
    userId = userId || parsedIdentity.userId || "";
  }
  if (gameplayDir && (!gameplayDbPath || !fs.existsSync(gameplayDbPath))) {
    const candidateGameplayDb = path.join(gameplayDir, "gameplay.db");
    if (fs.existsSync(candidateGameplayDb)) {
      gameplayDbPath = candidateGameplayDb;
    }
  }

  let resolvedEntry = null;
  if (!gameplayDbPath || !fs.existsSync(gameplayDbPath)) {
    resolvedEntry = resolveGogOfficialGameplayEntryForProduct(productId, {
      sourceContext: opts.sourceContext,
      applicationsRoot: opts.applicationsRoot,
      storageDbPath: opts.storageDbPath,
      clientId,
      userId,
    });
  }
  if (resolvedEntry) {
    gameplayDir = resolvedEntry.gameplayDir || gameplayDir;
    gameplayDbPath = resolvedEntry.gameplayDbPath || gameplayDbPath;
    clientId = resolvedEntry.clientId || clientId;
    userId = resolvedEntry.userId || userId;
  }

  if (!gameplayDbPath || !fs.existsSync(gameplayDbPath)) {
    autoConfigLogger.warn("gog-official:gameplay-db-missing", {
      appid: productId,
      clientId: clientId || null,
      userId: userId || null,
    });
    throw new Error("GOG Galaxy gameplay.db was not found for this product.");
  }
  gameplayDir = gameplayDir || path.dirname(gameplayDbPath);

  const existingVariant =
    resolveExistingVariant(configVariantIndex, productId, "gog-official") ||
    null;
  const resolvedBase =
    String(opts.preferredName || "").trim() ||
    String(product?.title || "").trim() ||
    `GOG ${productId}`;
  const defaultCfgName = `${resolvedBase} (GOG Official)`;
  const desiredFileBase = sanitizeFilename(defaultCfgName);
  const sourceTarget = require("./source-config-target").sourceConfigTarget({ outputDir, name: desiredFileBase, appid: productId,
    platform: "gog-official", savePath: gameplayDir, context: opts.sourceContext });
  const targetInfo = sourceTarget || (existingVariant
    ? {
        filePath: existingVariant.filePath,
        name: existingVariant.name || defaultCfgName,
        reused: true,
      }
    : {
        filePath: path.join(outputDir, `${desiredFileBase}.json`),
        name: defaultCfgName,
        reused: false,
      });

  const schemaBase = path.join(outputDir, "schema");
  const destSchemaDir = path.join(schemaBase, "gog-official", productId);
  fs.mkdirSync(destSchemaDir, { recursive: true });

  const stability = await waitForStableGogGameplayDb(gameplayDbPath, {
    maxWaitMs: 20000,
    pollMs: 1000,
    stableReadsRequired: 2,
  });
  if (!stability?.stable || !stability?.ready) {
    autoConfigLogger.info("gog-official:schema-pending", {
      appid: productId,
      clientId: clientId || null,
      userId: userId || null,
      gameplayDbPath,
      schemaDir: destSchemaDir,
      schemaCount: Number(stability?.count || 0),
      stable: stability?.stable === true,
      attempts: Number(stability?.attempts || 0),
      elapsedMs: Number(stability?.elapsedMs || 0),
    });
    return {
      appid: productId,
      platform: "gog-official",
      skipped: true,
      pendingSchema: true,
      save_path: gameplayDir,
      config_path: destSchemaDir,
      gog_client_id: clientId || "",
      gog_user_id: userId || "",
      gog_gameplay_db: gameplayDbPath,
      snapshot:
        stability?.gameplay && Array.isArray(stability.gameplay.achievements)
          ? buildGogOfficialSnapshot(stability.gameplay.achievements)
          : {},
    };
  }

  const previousSchema = readJsonSafe(path.join(destSchemaDir, "achievements.json"));
  const schemaResult = await ensureGogOfficialSchema(productId, destSchemaDir, {
    sourceContext: opts.sourceContext,
    userDataDir,
    schemaLanguages: resolveSchemaLanguagesForGenerator(opts.schemaLanguages),
    skipLocalization: opts.bootMode === true && Array.isArray(previousSchema) && previousSchema.length > 0,
    preloadedGameplay: stability.gameplay,
    gameplayDbPath,
    applicationsRoot: opts.applicationsRoot,
    storageDbPath: opts.storageDbPath,
    clientId,
    userId,
  });
  const schemaCount = Number(schemaResult?.count || 0);
  if (!Number.isFinite(schemaCount) || schemaCount <= 0) {
    autoConfigLogger.info("gog-official:schema-pending", {
      appid: productId,
      clientId: clientId || null,
      userId: userId || null,
      gameplayDbPath,
      schemaDir: destSchemaDir,
      schemaCount,
      stable: true,
      attempts: Number(stability?.attempts || 0),
      elapsedMs: Number(stability?.elapsedMs || 0),
    });
    return {
      appid: productId,
      platform: "gog-official",
      skipped: true,
      pendingSchema: true,
      save_path: gameplayDir,
      config_path: destSchemaDir,
      gog_client_id: clientId || "",
      gog_user_id: userId || "",
      gog_gameplay_db: gameplayDbPath,
      snapshot: schemaResult?.snapshot || {},
    };
  }

  const existingConfig = readJsonSafe(targetInfo.filePath) || {};
  const nextConfig = {
    ...existingConfig,
    name: targetInfo.name,
    displayName: defaultCfgName,
    appid: productId,
    platform: "gog-official",
    config_path: destSchemaDir,
    save_path: gameplayDir,
    gog_client_id: clientId || existingConfig.gog_client_id || undefined,
    gog_user_id: userId || existingConfig.gog_user_id || undefined,
    gog_gameplay_db: gameplayDbPath,
    ...(opts.sourceContext ? { wine_prefix: opts.sourceContext.root } : {}),
    executable:
      typeof existingConfig.executable === "string"
        ? existingConfig.executable
        : "",
    arguments:
      typeof existingConfig.arguments === "string"
        ? existingConfig.arguments
        : "",
    process_name: normalizeProcessNameValue(existingConfig.process_name),
  };
  applyExecutableLaunchMetadataToConfig(nextConfig, gogLaunchMetadata);
  if (nextConfig.steamAppId) delete nextConfig.steamAppId;

  if (!fs.existsSync(targetInfo.filePath)) generatedConfigEnrichment.reserve(targetInfo.filePath, opts.generationId);
  const previousSerialized = fs.existsSync(targetInfo.filePath)
    ? fs.readFileSync(targetInfo.filePath, "utf8")
    : null;
  const nextSerialized = JSON.stringify(nextConfig, null, 2);
  const created = !fs.existsSync(targetInfo.filePath);
  const updated = created || previousSerialized !== nextSerialized;
  if (updated) {
    fs.writeFileSync(targetInfo.filePath, nextSerialized);
  }

  registerConfigVariant(configVariantIndex, productId, "gog-official", {
    filePath: targetInfo.filePath,
    name: targetInfo.name,
  });

  if (
    typeof opts.onSeedCache === "function" &&
    schemaResult?.snapshot &&
    Object.keys(schemaResult.snapshot).length
  ) {
    try {
      opts.onSeedCache({
        appid: productId,
        configName: targetInfo.name,
        platform: "gog-official",
        savePath: gameplayDir,
        snapshot: schemaResult.snapshot,
      });
    } catch (err) {
      autoConfigLogger.warn("gog-official:seed-cache-failed", {
        appid: productId,
        configName: targetInfo.name,
        error: err?.message || String(err),
      });
    }
  }

  autoConfigLogger.info("gog-official:config-ready", {
    appid: productId,
    filePath: targetInfo.filePath,
    created,
    updated,
    clientId: clientId || null,
    userId: userId || null,
    gameplayDbPath,
    hasProcessName: hasProcessNameValue(nextConfig.process_name),
  });
  notifyGeneratedConfigEnrichment(targetInfo.filePath, { created, launchMetadata: gogLaunchMetadata,
    platinum: created || !!(nextConfig.platinum_achievement && !require("./platinum-enrichment").readMetadata(nextConfig)),
    regenerated: opts.force === true || JSON.stringify(previousSchema) !== JSON.stringify(readJsonSafe(path.join(destSchemaDir, "achievements.json"))),
    bootMode: opts.bootMode, generationId: opts.generationId }, opts);

  return {
    appid: productId,
    name: targetInfo.name,
    filePath: targetInfo.filePath,
    platform: "gog-official",
    save_path: gameplayDir,
    config_path: destSchemaDir,
    gog_client_id: clientId || "",
    gog_user_id: userId || "",
    gog_gameplay_db: gameplayDbPath,
    created,
    updated,
    snapshot: schemaResult?.snapshot || {},
  };
}

async function generateUbisoftOfficialConfigForProduct(
  appid,
  outputDir,
  opts = {},
) {
  opts = require("./platform-source-paths").ubisoftSourceOptions(opts, opts.savePathOverride || opts.ubisoftSpoolFile);
  const productId = String(appid || "").trim();
  if (!/^\d+$/.test(productId)) {
    autoConfigLogger.error("ubisoft-official:invalid-product-id", {
      appid: productId,
    });
    throw new Error(`Invalid Ubisoft Product ID: ${productId}`);
  }

  const configVariantIndex = loadConfigVariantIndex(outputDir);
  let spoolDir =
    typeof opts.savePathOverride === "string"
      ? opts.savePathOverride.trim()
      : "";
  let spoolFilePath =
    typeof opts.ubisoftSpoolFile === "string"
      ? opts.ubisoftSpoolFile.trim()
      : typeof opts.ubisoft_spool_file === "string"
        ? opts.ubisoft_spool_file.trim()
        : "";
  let userId =
    typeof opts.ubisoftUserId === "string"
      ? opts.ubisoftUserId.trim()
      : typeof opts.ubisoft_user_id === "string"
        ? opts.ubisoft_user_id.trim()
        : "";

  if (spoolFilePath && !spoolDir) {
    spoolDir = path.dirname(spoolFilePath);
  }
  if (spoolDir && !userId) {
    userId = path.basename(spoolDir);
  }

  const resolvedSpool =
    resolveUbisoftOfficialSpoolEntryForAppId(productId, {
      sourceContext: opts.sourceContext,
      userId,
      spoolFilePath,
      spoolRoot: spoolDir || opts.spoolRoot,
    }) || null;
  if (resolvedSpool) {
    spoolDir = resolvedSpool.spoolDir || spoolDir;
    spoolFilePath = resolvedSpool.spoolFilePath || spoolFilePath;
    userId = resolvedSpool.userId || userId;
  }

  if (!spoolFilePath || !fs.existsSync(spoolFilePath)) {
    autoConfigLogger.warn("ubisoft-official:spool-missing", {
      appid: productId,
      userId: userId || null,
    });
    throw new Error(
      "Ubisoft Connect spool file was not found for this product.",
    );
  }
  spoolDir = spoolDir || path.dirname(spoolFilePath);
  userId = userId || path.basename(spoolDir);

  let archiveInfo = null;
  try {
    archiveInfo = resolveUbisoftAchievementsArchiveForAppId(productId, {
      sourceContext: opts.sourceContext,
      achievementsRoot: opts.achievementsRoot,
      configurationsPath: opts.configurationsPath,
    });
  } catch (err) {
    autoConfigLogger.info("ubisoft-official:schema-pending", {
      appid: productId,
      userId: userId || null,
      spoolFilePath,
      error: err?.message || String(err),
    });
    return {
      appid: productId,
      platform: "ubisoft-official",
      skipped: true,
      pendingSchema: true,
      save_path: spoolDir,
      ubisoft_user_id: userId || "",
      ubisoft_spool_file: spoolFilePath,
      snapshot:
        buildUbisoftOfficialSnapshot(
          readUbisoftSpoolFileSafe(spoolFilePath)?.records || [],
        ) || {},
    };
  }

  const schemaBase = path.join(outputDir, "schema");
  const destSchemaDir = path.join(schemaBase, "ubisoft-official", productId);
  fs.mkdirSync(destSchemaDir, { recursive: true });

  const steamAppId = String(
    opts.steamAppId || resolveUbisoftSteamAppId(productId) || "",
  ).trim();
  const previousSchema = readJsonSafe(path.join(destSchemaDir, "achievements.json"));
  const schemaResult = await ensureUbisoftOfficialSchema(
    productId,
    destSchemaDir,
    {
      archivePath: archiveInfo.archivePath,
      achievementsSpec: archiveInfo.achievementsSpec,
      title: archiveInfo.title,
      gameIdentifier: archiveInfo.gameIdentifier,
      displayName: archiveInfo.displayName,
      rootName: archiveInfo.rootName,
      gameCode: archiveInfo.gameCode,
      achievementsSyncId: archiveInfo.achievementsSyncId,
      spaceId: archiveInfo.spaceId,
      configurationsPath: opts.configurationsPath,
      achievementsRoot: opts.achievementsRoot,
      steamAppId,
    },
  );
  const schemaCount = Number(schemaResult?.count || 0);
  if (!Number.isFinite(schemaCount) || schemaCount <= 0) {
    autoConfigLogger.info("ubisoft-official:schema-pending", {
      appid: productId,
      userId: userId || null,
      spoolFilePath,
      archivePath: archiveInfo.archivePath,
      schemaCount,
    });
    return {
      appid: productId,
      platform: "ubisoft-official",
      skipped: true,
      pendingSchema: true,
      save_path: spoolDir,
      config_path: destSchemaDir,
      ubisoft_user_id: userId || "",
      ubisoft_spool_file: spoolFilePath,
      snapshot:
        buildUbisoftOfficialSnapshot(
          readUbisoftSpoolFileSafe(spoolFilePath)?.records || [],
        ) || {},
    };
  }

  const existingVariant =
    resolveExistingVariant(configVariantIndex, productId, "ubisoft-official") ||
    null;
  const resolvedBase =
    String(opts.preferredName || "").trim() ||
    String(archiveInfo?.title || "").trim() ||
    `Ubisoft ${productId}`;
  const defaultCfgName = `${resolvedBase} (Ubisoft Official)`;
  const desiredFileBase = sanitizeFilename(defaultCfgName);
  const targetInfo = require("./source-config-target").sourceConfigTarget({ outputDir, name: desiredFileBase, appid: productId,
    platform: "ubisoft-official", savePath: spoolDir, context: opts.sourceContext }) || (existingVariant
    ? {
        filePath: existingVariant.filePath,
        name: existingVariant.name || defaultCfgName,
        reused: true,
      }
    : {
        filePath: path.join(outputDir, `${desiredFileBase}.json`),
        name: defaultCfgName,
        reused: false,
      });

  const existingConfig = readJsonSafe(targetInfo.filePath) || {};
  const nextConfig = {
    ...existingConfig,
    name: path.basename(targetInfo.filePath, ".json"),
    displayName: defaultCfgName,
    appid: productId,
    platform: "ubisoft-official",
    config_path: destSchemaDir,
    save_path: spoolDir,
    ...(opts.sourceContext ? { wine_prefix: opts.sourceContext.root } : {}),
    ubisoft_user_id: userId || existingConfig.ubisoft_user_id || undefined,
    ubisoft_spool_file: spoolFilePath,
    ubisoft_achievements_archive:
      archiveInfo.archivePath ||
      existingConfig.ubisoft_achievements_archive ||
      undefined,
    steamAppId: steamAppId || existingConfig.steamAppId || undefined,
    executable:
      typeof existingConfig.executable === "string"
        ? existingConfig.executable
        : "",
    arguments:
      typeof existingConfig.arguments === "string"
        ? existingConfig.arguments
        : "",
    process_name: normalizeProcessNameValue(existingConfig.process_name),
  };
  applyLaunchMetadataToConfig(nextConfig, {
    process_name: archiveInfo.processName || "",
  });
  if (steamAppId) {
    applyLaunchMetadataToConfig(
      nextConfig,
      await fetchSteamDbLaunchMetadata(steamAppId),
    );
  }

  if (!fs.existsSync(targetInfo.filePath)) generatedConfigEnrichment.reserve(targetInfo.filePath, opts.generationId);
  const previousSerialized = fs.existsSync(targetInfo.filePath)
    ? fs.readFileSync(targetInfo.filePath, "utf8")
    : null;
  const nextSerialized = JSON.stringify(nextConfig, null, 2);
  const created = !fs.existsSync(targetInfo.filePath);
  const updated = created || previousSerialized !== nextSerialized;
  if (updated) {
    fs.writeFileSync(targetInfo.filePath, nextSerialized);
  }

  registerConfigVariant(configVariantIndex, productId, "ubisoft-official", {
    filePath: targetInfo.filePath,
    name: path.basename(targetInfo.filePath, ".json"),
  });

  const spoolSnapshot = buildUbisoftOfficialSnapshot(
    readUbisoftSpoolFileSafe(spoolFilePath)?.records || [],
  );
  if (
    typeof opts.onSeedCache === "function" &&
    spoolSnapshot &&
    Object.keys(spoolSnapshot).length
  ) {
    try {
      opts.onSeedCache({
        appid: productId,
        configName: path.basename(targetInfo.filePath, ".json"),
        platform: "ubisoft-official",
        savePath: spoolDir,
        snapshot: spoolSnapshot,
      });
    } catch (err) {
      autoConfigLogger.warn("ubisoft-official:seed-cache-failed", {
        appid: productId,
        error: err?.message || String(err),
      });
    }
  }

  autoConfigLogger.info("ubisoft-official:config-ready", {
    appid: productId,
    filePath: targetInfo.filePath,
    created,
    updated,
    userId: userId || null,
    spoolFilePath,
    archivePath: archiveInfo.archivePath,
  });
  notifyGeneratedConfigEnrichment(targetInfo.filePath, { created,
    platinum: created || !!(nextConfig.platinum_achievement && !require("./platinum-enrichment").readMetadata(nextConfig)),
    regenerated: opts.force === true || JSON.stringify(previousSchema) !== JSON.stringify(readJsonSafe(path.join(destSchemaDir, "achievements.json"))),
    bootMode: opts.bootMode, generationId: opts.generationId }, opts);

  return {
    appid: productId,
    name: path.basename(targetInfo.filePath, ".json"),
    filePath: targetInfo.filePath,
    platform: "ubisoft-official",
    save_path: spoolDir,
    config_path: destSchemaDir,
    ubisoft_user_id: userId || "",
    ubisoft_spool_file: spoolFilePath,
    ubisoft_achievements_archive: archiveInfo.archivePath || "",
    steamAppId,
    created,
    updated,
    snapshot: spoolSnapshot,
  };
}

function readUbisoftSpoolFileSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return readUbisoftSpoolFile(filePath);
  } catch {
    return null;
  }
}

async function generateEaOfficialConfigForProduct(appid, outputDir, opts = {}) {
  opts = { ...opts, sourceContext: require("./platform-source-paths").sourceContextForPath(opts.savePathOverride || opts.eaLogFile, opts) };
  const productId = String(appid || "").trim();
  if (!/^\d+$/.test(productId)) {
    autoConfigLogger.error("ea-official:invalid-product-id", {
      appid: productId,
    });
    throw new Error(`Invalid EA Content ID: ${productId}`);
  }

  const configVariantIndex = loadConfigVariantIndex(outputDir);
  const logsDir =
    typeof opts.savePathOverride === "string"
      ? opts.savePathOverride.trim()
      : "";
  const explicitLogFile = String(
    opts.eaLogFile || opts.ea_log_file || "",
  ).trim();
  const achievementSet = String(
    opts.eaAchievementSet || opts.ea_achievement_set || "",
  ).trim();
  const logFilePath = resolveEaOfficialVerboseLogPath(
    {
      save_path: logsDir,
      ea_log_file: explicitLogFile,
    },
    {
      savePath: logsDir,
      logFilePath: explicitLogFile,
      sourceContext: opts.sourceContext,
    },
  );
  if (!logFilePath || !fs.existsSync(logFilePath)) {
    autoConfigLogger.warn("ea-official:log-missing", {
      appid: productId,
      savePath: logsDir || null,
      eaLogFile: explicitLogFile || null,
    });
    throw new Error("EA Desktop verbose log was not found for this product.");
  }

  const entry = resolveEaOfficialAchievementSetForAppId(productId, {
    sourceContext: opts.sourceContext,
    achievementSet,
    savePath: logsDir,
    logFilePath,
  });
  if (
    !entry ||
    !Array.isArray(entry.achievements) ||
    !entry.achievements.length
  ) {
    autoConfigLogger.info("ea-official:schema-pending", {
      appid: productId,
      achievementSet: achievementSet || null,
      logFilePath,
    });
    return {
      appid: productId,
      platform: "ea-official",
      skipped: true,
      pendingSchema: true,
      save_path: path.dirname(logFilePath),
      ea_log_file: logFilePath,
      ea_achievement_set: achievementSet || "",
      snapshot: {},
    };
  }

  const schemaBase = path.join(outputDir, "schema");
  const destSchemaDir = path.join(schemaBase, "ea-official", productId);
  fs.mkdirSync(destSchemaDir, { recursive: true });

  const previousSchema = readJsonSafe(path.join(destSchemaDir, "achievements.json"));
  const schemaResult = await ensureEaOfficialSchema(productId, destSchemaDir, {
    entry,
    logFilePath,
    savePath: logsDir || path.dirname(logFilePath),
  });
  const schemaCount = Number(schemaResult?.count || 0);
  if (!Number.isFinite(schemaCount) || schemaCount <= 0) {
    autoConfigLogger.info("ea-official:schema-pending", {
      appid: productId,
      achievementSet: entry.achievementSet || null,
      logFilePath,
      schemaCount,
    });
    return {
      appid: productId,
      platform: "ea-official",
      skipped: true,
      pendingSchema: true,
      save_path: path.dirname(logFilePath),
      config_path: destSchemaDir,
      ea_log_file: logFilePath,
      ea_achievement_set: entry.achievementSet || "",
      snapshot: buildEaOfficialSnapshot(entry, null),
    };
  }

  const existingVariant =
    resolveExistingVariant(configVariantIndex, productId, "ea-official") ||
    null;
  const resolvedBase =
    String(opts.preferredName || "").trim() ||
    String(entry.gameName || schemaResult?.title || "").trim() ||
    `EA ${productId}`;
  const defaultCfgName = `${resolvedBase} (EA Official)`;
  const desiredFileBase = sanitizeFilename(defaultCfgName);
  const targetInfo = require("./source-config-target").sourceConfigTarget({ outputDir, name: desiredFileBase, appid: productId,
    platform: "ea-official", savePath: path.dirname(logFilePath), context: opts.sourceContext }) || (existingVariant
    ? {
        filePath: existingVariant.filePath,
        name: existingVariant.name || defaultCfgName,
        reused: true,
      }
    : {
        filePath: path.join(outputDir, `${desiredFileBase}.json`),
        name: defaultCfgName,
        reused: false,
      });

  const existingConfig = readJsonSafe(targetInfo.filePath) || {};
  const nextConfig = {
    ...existingConfig,
    name: path.basename(targetInfo.filePath, ".json"),
    displayName: defaultCfgName,
    appid: productId,
    platform: "ea-official",
    config_path: destSchemaDir,
    save_path: path.dirname(logFilePath),
    ...(opts.sourceContext ? { wine_prefix: opts.sourceContext.root } : {}),
    ea_log_file: logFilePath,
    ea_achievement_set:
      entry.achievementSet || existingConfig.ea_achievement_set || undefined,
    ea_offer_id: entry.offerId || existingConfig.ea_offer_id || undefined,
    ea_install_path:
      entry.installPath || existingConfig.ea_install_path || undefined,
    executable:
      entry.exePath ||
      (typeof existingConfig.executable === "string"
        ? existingConfig.executable
        : ""),
    arguments:
      typeof existingConfig.arguments === "string"
        ? existingConfig.arguments
        : "",
    process_name:
      entry.processName ||
      (hasProcessNameValue(existingConfig.process_name)
        ? normalizeProcessNameValue(existingConfig.process_name)
        : entry.exePath
          ? path.basename(entry.exePath)
          : ""),
  };
  if (nextConfig.steamAppId) delete nextConfig.steamAppId;

  if (!fs.existsSync(targetInfo.filePath)) generatedConfigEnrichment.reserve(targetInfo.filePath, opts.generationId);
  const previousSerialized = fs.existsSync(targetInfo.filePath)
    ? fs.readFileSync(targetInfo.filePath, "utf8")
    : null;
  const nextSerialized = JSON.stringify(nextConfig, null, 2);
  const created = !fs.existsSync(targetInfo.filePath);
  const updated = created || previousSerialized !== nextSerialized;
  if (updated) {
    fs.writeFileSync(targetInfo.filePath, nextSerialized);
  }

  registerConfigVariant(configVariantIndex, productId, "ea-official", {
    filePath: targetInfo.filePath,
    name: path.basename(targetInfo.filePath, ".json"),
  });

  if (
    typeof opts.onSeedCache === "function" &&
    schemaResult?.snapshot &&
    Object.keys(schemaResult.snapshot).length
  ) {
    try {
      opts.onSeedCache({
        appid: productId,
        configName: path.basename(targetInfo.filePath, ".json"),
        platform: "ea-official",
        savePath: path.dirname(logFilePath),
        snapshot: schemaResult.snapshot,
      });
    } catch (err) {
      autoConfigLogger.warn("ea-official:seed-cache-failed", {
        appid: productId,
        error: err?.message || String(err),
      });
    }
  }

  autoConfigLogger.info("ea-official:config-ready", {
    appid: productId,
    filePath: targetInfo.filePath,
    created,
    updated,
    achievementSet: entry.achievementSet || null,
    offerId: entry.offerId || null,
    logFilePath,
  });
  notifyGeneratedConfigEnrichment(targetInfo.filePath, { created,
    platinum: created || !!(nextConfig.platinum_achievement && !require("./platinum-enrichment").readMetadata(nextConfig)),
    regenerated: opts.force === true || JSON.stringify(previousSchema) !== JSON.stringify(readJsonSafe(path.join(destSchemaDir, "achievements.json"))),
    bootMode: opts.bootMode, generationId: opts.generationId }, opts);

  return {
    appid: productId,
    name: path.basename(targetInfo.filePath, ".json"),
    filePath: targetInfo.filePath,
    platform: "ea-official",
    save_path: path.dirname(logFilePath),
    config_path: destSchemaDir,
    ea_log_file: logFilePath,
    ea_achievement_set: entry.achievementSet || "",
    ea_offer_id: entry.offerId || "",
    created,
    updated,
    snapshot: schemaResult?.snapshot || {},
  };
}
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121 Safari/537.36";
function decodeHtml(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
async function getGameNameFromSteamCommunity(appid) {
  try {
    const url = `https://steamcommunity.com/achievements/${appid}?l=english`;
    const res = await axios.get(url, {
      headers: { "User-Agent": UA, Accept: "text/html" },
      timeout: 15000,
      validateStatus: (s) => s >= 200 && s < 500,
    });
    if (res.status >= 400) return null;
    const name = parseSteamCommunityTitle(res.data, appid);
    if (!name) {
      autoConfigLogger.warn("steamcommunity:name-missing", { appid });
    }
    return name || null;
  } catch (e) {
    autoConfigLogger.warn("steamcommunity:request-failed", {
      appid,
      error: e?.message || String(e),
    });
    return null;
  }
}

function firstLocalizedText(value) {
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "object") {
    if (typeof value["*"] === "string" && value["*"].trim()) {
      return value["*"].trim();
    }
    if (typeof value.value === "string" && value.value.trim()) {
      return value.value.trim();
    }
    for (const candidate of Object.values(value)) {
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate.trim();
      }
    }
  }
  return "";
}

function extractGogTitle(payload) {
  if (!payload) return "";
  if (typeof payload === "string") return payload.trim();
  if (Array.isArray(payload)) {
    for (const entry of payload) {
      const title = extractGogTitle(entry);
      if (title) return title;
    }
    return "";
  }
  if (typeof payload !== "object") return "";

  const candidates = [
    payload.title,
    payload.name,
    payload.productTitle,
    payload.game?.title,
    payload.game?.name,
    payload.product?.title,
    payload.product?.name,
    payload.products?.[0]?.name,
  ];

  for (const candidate of candidates) {
    const title = firstLocalizedText(candidate);
    if (title) return title;
  }
  return "";
}

async function getGameNameFromGogDb(appid) {
  const normalizedAppId = String(appid || "").trim();
  const attempts = [
    {
      source: "gamesdb.external_releases",
      url: `https://gamesdb.gog.com/platforms/gog/external_releases/${normalizedAppId}`,
    },
    {
      source: "api.gog.com/products",
      url: `https://api.gog.com/products/${normalizedAppId}?locale=en_US`,
    },
    {
      source: "api.gog.com/v2/games",
      url: `https://api.gog.com/v2/games/${normalizedAppId}?locale=en-US`,
    },
  ];
  const failures = [];

  for (const attempt of attempts) {
    try {
      const res = await axios.get(attempt.url, { timeout: 15000 });
      require("./game-presentation-metadata").store({ userDataDir, platform: "gog", appid: normalizedAppId, kind: "gog", payload: res.data });
      const title = extractGogTitle(res.data);
      if (title) {
        gogNameFallbackAppIds.add(normalizedAppId);
        autoConfigLogger.info("gog:name-resolved", {
          appid: normalizedAppId,
          title,
          source: attempt.source,
        });
        return title;
      }
      failures.push({
        source: attempt.source,
        reason: "title-missing",
      });
    } catch (err) {
      failures.push({
        source: attempt.source,
        status: err?.response?.status || null,
        error: err?.message || String(err),
      });
    }
  }

  autoConfigLogger.warn("gog:name-lookup-failed", {
    appid: normalizedAppId,
    attempts: failures,
  });
  return null;
}

// Epic name resolution helpers
let epicProductMap = null;
const epicEgdataTitleCache = new Map();
const loggedEpicArtifactIdentities = new Set();
async function loadEpicProductMap() {
  if (epicProductMap) return epicProductMap;
  try {
    const url =
      "https://store-content.ak.epicgames.com/api/content/productmapping/";
    const res = await axios.get(url, { timeout: 20000 });
    if (res.data && typeof res.data === "object") {
      epicProductMap = res.data;
      return epicProductMap;
    }
  } catch (err) {
    autoConfigLogger.warn("epic-productmap:fetch-failed", {
      error: err?.message || String(err),
    });
  }
  epicProductMap = {};
  return epicProductMap;
}

async function getEpicSlug(appid) {
  const map = await loadEpicProductMap();
  const key = String(appid || "");
  return map?.[key] || map?.[key.toLowerCase()] || null;
}

async function getEpicTitle(appid) {
  const slug = await getEpicSlug(appid);
  if (!slug) return null;
  try {
    const url = `https://store-content.ak.epicgames.com/api/en-US/content/products/${slug}`;
    const res = await axios.get(url, { timeout: 15000 });
    const data = res.data || {};
    require("./game-presentation-metadata").store({ userDataDir, platform: "epic", appid, kind: "epic", payload: data });
    const candidates = [];
    if (typeof data.productName === "string") candidates.push(data.productName);
    else if (data.productName && typeof data.productName.value === "string")
      candidates.push(data.productName.value);
    // cache cover assets for epic
    const hero =
      data.hero ||
      (Array.isArray(data.pages)
        ? data.pages
            .map((p) => p?.data?.hero || p?.hero)
            .find(
              (h) =>
                h &&
                (h.portraitBackgroundImageUrl ||
                  h.backgroundImageUrl ||
                  h.title),
            )
        : null);
    if (hero) {
      if (typeof hero.title === "string") candidates.push(hero.title);
      try {
        const imagesRoot = path.join(
          userDataDir,
          "images",
          "epic",
          String(appid),
        );
        fs.mkdirSync(imagesRoot, { recursive: true });
        const downloadIf = async (url, fileName) => {
          if (!url) return;
          try {
            await require("./game-artwork-storage").importUrl(url, path.join(imagesRoot, fileName), { source: "epic-store", timeoutMs: 20000 });
          } catch (e) {
            autoConfigLogger.warn("epic:cover-download-failed", {
              appid,
              url,
              error: e?.message || String(e),
            });
          }
        };
        await downloadIf(hero.portraitBackgroundImageUrl, `${appid}.jpg`);
        await downloadIf(hero.backgroundImageUrl, "header.jpg");
      } catch (e) {
        autoConfigLogger.warn("epic:cover-save-failed", {
          appid,
          error: e?.message || String(e),
        });
      }
    }
    const title = candidates.find((t) => t && t.trim()) || "";
    if (title) {
      autoConfigLogger.info("epic:name-resolved", { appid, slug, title });
      return title.trim();
    }
  } catch (err) {
    autoConfigLogger.warn("epic:name-fetch-failed", {
      appid,
      slug,
      error: err?.message || String(err),
    });
  }
  return null;
}

async function cacheEpicEmulatorImages(appid, identity) {
  if (!identity) return;
  const imageDir = path.join(userDataDir, "images", "epic", String(appid));
  const targets = [
    {
      urls: identity.portraitUrls || [identity.portraitUrl],
      path: path.join(imageDir, `${appid}.jpg`),
    },
    {
      urls: identity.headerUrls || [identity.headerUrl],
      path: path.join(imageDir, "header.jpg"),
    },
  ];
  for (const target of targets) {
    try {
      if (fs.existsSync(target.path) && fs.statSync(target.path).size > 0) {
        continue;
      }
    } catch {}
    for (const url of target.urls) {
      if (!url) continue;
      try {
        await require("./game-artwork-storage").importUrl(url, target.path, { source: "epic-catalog", timeoutMs: 20000 });
        break;
      } catch (error) {
        autoConfigLogger.warn("epic:cover-download-failed", {
          appid,
          url,
          error: error?.message || String(error),
        });
      }
    }
  }
}

async function getEpicArtifactIdentity(appid) {
  const id = String(appid || "").trim();
  if (!id) return null;
  try {
    const identity = await resolveEpicArtifactIdentity(id);
    if (
      identity &&
      !identity.displayName &&
      identity.namespace &&
      identity.catalogItemId
    ) {
      try {
        const result = await fetchEpicCatalogItem(
          identity.namespace,
          identity.catalogItemId,
          { locale: "en-US", country: "US", timeoutMs: 15000 },
        );
        const catalogItem = result?.item || null;
        const displayName = String(
          catalogItem?.title ||
            catalogItem?.displayName ||
            catalogItem?.name ||
            "",
        ).trim();
        if (displayName) {
          identity.displayName = displayName;
        }
      } catch {}
    }
    const logKey = id.toLowerCase();
    if (identity && !loggedEpicArtifactIdentities.has(logKey)) {
      if (loggedEpicArtifactIdentities.size >= 512) {
        loggedEpicArtifactIdentities.clear();
      }
      loggedEpicArtifactIdentities.add(logKey);
      autoConfigLogger.info("epic:artifact-identity-resolved", {
        appid: id,
        artifactId: identity.artifactId || null,
        catalogItemId: identity.catalogItemId || null,
        namespace: identity.namespace || null,
        displayName: identity.displayName || null,
      });
    }
    return identity;
  } catch (err) {
    autoConfigLogger.warn("epic:artifact-identity-failed", {
      appid: id,
      error: err?.message || String(err),
    });
    return null;
  }
}

function applyEpicIdentityToConfig(config, identity) {
  if (!config || typeof config !== "object" || !identity) return false;
  const fields = {
    epic_product_id: identity.productId || "",
    epic_app_name: identity.appName || identity.artifactId || "",
    epic_catalog_item_id: identity.catalogItemId || "",
    epic_namespace: identity.namespace || "",
    epic_store_slug: identity.storeSlug || "",
  };
  let changed = false;
  for (const [key, rawValue] of Object.entries(fields)) {
    const value = String(rawValue || "").trim();
    if (!value || config[key] === value) continue;
    config[key] = value;
    changed = true;
  }
  return changed;
}

function cleanEpicPageTitle(rawTitle) {
  const title = decodeHtml(String(rawTitle || ""))
    .replace(/\s*-\s*Achievements\s*\|\s*Sandbox\s*$/i, "")
    .replace(/\s*\|\s*EGDATA(?:\.APP)?\s*$/i, "")
    .replace(/\s*-\s*EGDATA(?:\.APP)?\s*$/i, "")
    .trim();
  if (/^(?:sandbox|page|record)\s+not\s+found$/i.test(title)) return "";
  return title;
}

function extractMetaContentByKey(html, key) {
  const tags = String(html || "").match(/<meta\b[^>]*>/gi) || [];
  const wanted = String(key || "")
    .trim()
    .toLowerCase();
  for (const tag of tags) {
    const attrs = {};
    const re = /([:@\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let m;
    while ((m = re.exec(tag))) {
      const attrKey = String(m[1] || "").toLowerCase();
      attrs[attrKey] = m[2] ?? m[3] ?? m[4] ?? "";
    }
    const lookup = String(attrs.name || attrs.property || "")
      .trim()
      .toLowerCase();
    if (lookup === wanted && attrs.content) {
      return cleanEpicPageTitle(attrs.content);
    }
  }
  return null;
}

function extractEpicTitleFromHtml(html) {
  const source = String(html || "");
  const headMatch = source.match(
    /<head[\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/i,
  );
  if (headMatch && headMatch[1]) {
    const headTitle = cleanEpicPageTitle(
      String(headMatch[1]).replace(/<[^>]*>/g, ""),
    );
    if (headTitle) return headTitle;
  }
  const ogTitle = extractMetaContentByKey(source, "og:title");
  if (ogTitle) return ogTitle;
  const twitterTitle = extractMetaContentByKey(source, "twitter:title");
  if (twitterTitle) return twitterTitle;
  return null;
}

async function getEpicTitleFromEgdata(appid) {
  const id = String(appid || "").trim();
  if (!id) return null;
  if (epicEgdataTitleCache.has(id)) {
    return epicEgdataTitleCache.get(id);
  }
  const pageUrl = `https://egdata.app/sandboxes/${id}/achievements`;
  try {
    const res = await axios.get(pageUrl, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,*/*",
        "Accept-Language": "en-US,en;q=0.9",
      },
      timeout: 15000,
      validateStatus: (s) => s >= 200 && s < 500,
    });
    if (res.status >= 400 || typeof res.data !== "string") {
      autoConfigLogger.warn("epic:name-egdata-http-failed", {
        appid: id,
        status: res.status,
      });
      epicEgdataTitleCache.set(id, null);
      return null;
    }
    const title = extractEpicTitleFromHtml(res.data);
    if (title) {
      autoConfigLogger.info("epic:name-resolved-egdata", {
        appid: id,
        title,
      });
      epicEgdataTitleCache.set(id, title);
      return title;
    }
    autoConfigLogger.warn("epic:name-egdata-missing", { appid: id });
  } catch (err) {
    autoConfigLogger.warn("epic:name-egdata-fetch-failed", {
      appid: id,
      error: err?.message || String(err),
    });
  }
  epicEgdataTitleCache.set(id, null);
  return null;
}

async function getGameName(appid, opts = {}, retries = 2) {
  const platformHint = normalizePlatform(opts?.platform);
  const preferredName = (opts?.preferredName || "").trim();
  if (
    preferredName &&
    (platformHint === "gog" || platformHint === "gog-official")
  ) {
    return preferredName;
  }
  const hasHex = /[a-f]/i.test(String(appid || ""));
  if (hasHex || platformHint === "epic") {
    const epicName = await getEpicTitle(appid);
    if (epicName) return epicName;
    const artifactIdentity = await getEpicArtifactIdentity(appid);
    if (artifactIdentity?.displayName) return artifactIdentity.displayName;
    const egdataTitle = await getEpicTitleFromEgdata(appid);
    if (egdataTitle) return egdataTitle;
    // For Epic IDs, do not fall back to Steam/GOG
    return null;
  }
  if (platformHint === "gog" || platformHint === "gog-official") {
    const gogName = await getGameNameFromGogDb(appid);
    if (gogName) return gogName;
    return preferredName || null;
  }

  const localSteamDbName = lookupSteamDbName(appid, { userDataDir });
  if (localSteamDbName) {
    autoConfigLogger.info("local-name:steamdb-hit", {
      appid,
      platform: platformHint || "steam",
      name: localSteamDbName,
    });
    return localSteamDbName;
  }

  let nameFromStore = null;
  try {
    const url = `https://store.steampowered.com/api/appdetails?appids=${appid}`;
    const res = await axios.get(url, { timeout: 15000 });
    const entry = res.data?.[String(appid)];
    require("./game-presentation-metadata").store({ userDataDir, platform: "steam", appid, kind: "steam", payload: res.data });
    if (entry?.success && entry?.data?.name) {
      nameFromStore = entry.data.name;
    } else {
      autoConfigLogger.warn("store-api:name-missing", {
        appid,
        success: entry?.success ?? null,
      });
    }
  } catch (err) {
    if (err.response && err.response.status === 429 && retries > 0) {
      autoConfigLogger.warn("store-api:rate-limit", { appid, retries });
      await new Promise((r) => setTimeout(r, 2000));
      return getGameName(appid, opts, retries - 1);
    }
    autoConfigLogger.error("store-api:request-failed", {
      appid,
      error: err?.message || String(err),
    });
  }
  if (nameFromStore) return nameFromStore;
  // Fallback SteamCommunity
  autoConfigLogger.info("fallback:steamcommunity", { appid });
  const communityName = await getGameNameFromSteamCommunity(appid);
  if (communityName) return communityName;
  autoConfigLogger.warn("fallback:steamcommunity-failed", { appid });
  const schemaParseOutputName = resolveSchemaParseOutputDisplayName(
    resolveSchemaParseRuntimeDir(userDataDir),
    appid,
  );
  if (schemaParseOutputName) {
    autoConfigLogger.info("fallback:schema-parse-name", {
      appid,
      name: schemaParseOutputName,
    });
    return schemaParseOutputName;
  }
  autoConfigLogger.info("fallback:gog-name", { appid });
  const gogName = await getGameNameFromGogDb(appid);
  if (gogName) return gogName;
  autoConfigLogger.warn("fallback:gog-name-failed", { appid });
  return null;
}

function resolveLocalUplayName(appid, mapping = null) {
  const id = String(appid || "").trim();
  if (!id) return null;
  const entry =
    mapping && String(mapping?.uplay_id || "").trim() === id
      ? mapping
      : lookupUplayMappingEntry(id, { userDataDir });
  const steamName = String(entry?.steam_name || "").trim();
  if (steamName) return steamName;
  const uplayName = String(entry?.uplay_name || "").trim();
  if (uplayName) return uplayName;
  return null;
}

function clampGenerationProgressPercent(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  if (n <= 0) return 0;
  if (n >= 100) return 100;
  return Math.round(n);
}

function emitGenerationProgress(callback, payload = {}) {
  if (typeof callback !== "function") return;
  try {
    callback({
      ...payload,
      current:
        Number.isFinite(Number(payload.current)) && Number(payload.current) >= 0
          ? Number(payload.current)
          : 0,
      total:
        Number.isFinite(Number(payload.total)) && Number(payload.total) >= 0
          ? Number(payload.total)
          : 0,
      percent: clampGenerationProgressPercent(payload.percent, 0),
    });
  } catch {}
}

function resolveSchemaParseOutputDisplayName(runtimeDir, appid) {
  const normalizedAppId = String(appid || "").trim();
  if (!normalizedAppId || !runtimeDir) return "";
  return readSchemaParseGeneratedDisplayName(
    resolveSchemaParseAppOutputDir(runtimeDir, normalizedAppId),
    normalizedAppId,
  );
}

function formatGenerationCounter(current, total, label = "") {
  const cur =
    Number.isFinite(Number(current)) && Number(current) > 0
      ? Number(current)
      : 0;
  const max =
    Number.isFinite(Number(total)) && Number(total) > 0 ? Number(total) : 0;
  if (!cur || !max) return label || "";
  return label ? `${label} (${cur}/${max})` : `${cur}/${max}`;
}
// run generate_achievements_schema.js
function runAchievementsGenerator(
  appid,
  schemaBaseDir,
  userDataDir,
  opts = {},
) {
  return new Promise((resolve, reject) => {
    const script = path.join(__dirname, "generate_achievements_schema.js");
    const isElectron = !!process.versions.electron;
    const nodeBin = isElectron
      ? process.platform === "win32"
        ? "node.exe"
        : "node"
      : process.execPath;
    const platform =
      typeof opts.platform === "string" && opts.platform.length
        ? opts.platform.toLowerCase()
        : null;
    const preflight = getGeneratorBlacklistDecision(appid, platform, {
      explicitPlatform: opts.platformIsExplicit === true ? platform : null,
    });
    if (preflight.skip) {
      autoConfigLogger.info("achgen:skip-blacklisted", preflight.result);
      emitGenerationProgress(opts.onProgress, { appid: String(appid), phase: "skipped", status: "blacklisted",
        percent: 100, detail: generationDetail(preflight.result) });
      resolve({ generationResult: preflight.result, displayName: "", launchMetadata: null });
      return;
    }
    const schemaLangs = normalizeSchemaLanguageList(opts.langs);
    const args = [
      String(appid),
      "--apps-concurrency=1",
      `--out=${schemaBaseDir}`,
      `--user-data-dir=${userDataDir}`,
    ];
    if (platform) args.push(`--platform=${platform}`);
    if (opts.platformIsExplicit === true) args.push("--platform-explicit");
    if (platform === "epic" && opts.epicNamespace) {
      args.push(`--epic-namespace=${opts.epicNamespace}`);
    }
    if (isEmulatorGeneration(platform)) args.push("--emulator-cascade");
    if (schemaLangs.length) args.push(`--langs=${schemaLangs.join(",")}`);
    const logDir = path.join(app.getPath("userData"), "logs");
    try {
      fs.mkdirSync(logDir, { recursive: true });
    } catch {}
    autoConfigLogger.info("achgen:spawn", {
      appid,
      args,
      script,
    });
    let launchMetadata = null;
    let displayName = "";
    let generationResult = null;
    let completedByMessage = false;
    let settled = false;
    const cp = fork(script, args, {
      stdio: ["pipe", "pipe", "pipe", "ipc"],
      env: {
        ...process.env,
        [SCHEMA_PARSE_IPC_ENV]: "1",
        ACHIEVEMENTS_SCHEMA_PARSE_OPERATION: opts.generationId || `generator-${process.pid}-${Date.now()}`,
        LOGGER_DIR: logDir,
        LOGGER_SUPPRESS_CLEAR: "1",
      },
      windowsHide: true,
    });
    const deadline = watchGenerationProcess(cp, 15 * 60 * 1000);
    attachSchemaParseCoordinator(cp, { userDataDir, schemaRoot: schemaBaseDir, deadline });
    const receiveDownloadWarning = createSchemaDownloadWarningReceiver();
    // IPC messages
    cp.on("message", (msg) => {
      if (!msg) return;
      if (receiveDownloadWarning(msg)) return;
      if (msg.type === "achgen:complete") {
        completedByMessage = true;
        finishGeneration(msg.ok ? 0 : 1);
        return;
      }
      if (msg.type === "achgen:result") {
        if (String(msg.result?.appid) === String(appid)) {
          generationResult = msg.result;
          autoConfigLogger.info("generation:result", msg.result);
          if (msg.result.displayName) displayName = msg.result.displayName;
        }
        return;
      }
      if (msg.type === "achgen:progress") {
        emitGenerationProgress(opts.onProgress, {
          appid: String(msg.appid || appid),
          phase: String(msg.phase || ""),
          detail: String(msg.detail || ""),
          current:
            Number.isFinite(Number(msg.current)) && Number(msg.current) >= 0
              ? Number(msg.current)
              : 0,
          total:
            Number.isFinite(Number(msg.total)) && Number(msg.total) >= 0
              ? Number(msg.total)
              : 0,
          percent: clampGenerationProgressPercent(msg.percent, 0),
        });
        return;
      }
      if (msg.type === "achgen:log") {
        const suppressUi = shouldSuppressAchgenMessageInUi(msg.message);
        if (global.mainWindow && !suppressUi) {
          global.mainWindow.webContents.send("achgen:log", msg);
        }
        const level =
          msg.level === "error"
            ? "error"
            : msg.level === "warn"
              ? "warn"
              : "info";
        const payload = {
          appid,
          message: msg.message,
        };
        try {
          autoConfigLogger[level]?.("achgen:child-log", payload);
        } catch {
          autoConfigLogger.info("achgen:child-log", payload);
        }
        if (msg.message === "schema-parse:used") {
          const nextDisplayName = String(
            msg.itemName || msg.displayName || "",
          ).trim();
          if (nextDisplayName) {
            displayName = nextDisplayName;
          }
        }
      } else if (msg && msg.type === "achgen:launch-metadata") {
        const nextLaunchMetadata = {
          process_name: normalizeProcessNameValue(msg.process_name),
          arguments: String(msg.arguments || ""),
          relative_executable: String(msg.relative_executable || ""),
          relative_working_directory: String(msg.relative_working_directory || ""),
        };
        const nextDisplayName = String(msg.displayName || "").trim();
        if (nextDisplayName) {
          displayName = nextDisplayName;
        }
        if (
          hasProcessNameValue(nextLaunchMetadata.process_name) ||
          !!nextLaunchMetadata.relative_executable ||
          String(nextLaunchMetadata.arguments || "").trim()
        ) {
          launchMetadata = nextLaunchMetadata;
        }
        autoConfigLogger.info("achgen:launch-metadata", {
          appid,
          process_name: nextLaunchMetadata.process_name || null,
          hasArguments: !!nextLaunchMetadata.arguments,
          displayName: displayName || null,
        });
      }
    });
    cp.stdout.on("data", (buf) => {
      const line = buf.toString();
      if (global.mainWindow)
        global.mainWindow.webContents.send("achgen:stdout", line);
      process.stdout.write(line);
    });
    cp.stderr.on("data", (buf) => {
      const line = buf.toString();
      if (global.mainWindow)
        global.mainWindow.webContents.send("achgen:stderr", line);
      process.stderr.write(line);
    });
    cp.on("error", (err) => {
      if (settled) return;
      settled = true;
      deadline.clear();
      autoConfigLogger.error("achgen:process-error", {
        appid,
        error: err?.message || String(err),
      });
      reject(err);
    });
    const finishGeneration = (code) => {
      if (settled) return;
      settled = true;
      deadline.clear();
      if (completedByMessage && isEmulatorGeneration(platform) && !generationResult) {
        generationResult = { appid: String(appid), platform, status: "technical-error",
          error: "Generator completed without an application result" };
      }
      if (generationResult) {
        autoConfigLogger.info(completedByMessage ? "achgen:process-complete" : "achgen:process-exit", { appid, code,
          status: generationResult.status, timedOut: !!deadline.error });
        resolve({ launchMetadata, displayName, generationResult });
        return;
      }
      if (deadline.error) { reject(deadline.error); return; }
      if (code === 0) {
        autoConfigLogger.info(completedByMessage ? "achgen:process-complete" : "achgen:process-exit", { appid, code });
        resolve({ launchMetadata, displayName, generationResult });
      } else {
        autoConfigLogger.error(completedByMessage ? "achgen:process-complete" : "achgen:process-exit", { appid, code });
        reject(new Error(`Code: ${code}`));
      }
    };
    cp.on("close", finishGeneration);
  });
}

function getUniqueSiblingPath(basePath) {
  if (!fs.existsSync(basePath)) return basePath;
  let suffix = 1;
  let candidate = `${basePath}_${suffix}`;
  while (fs.existsSync(candidate)) {
    suffix += 1;
    candidate = `${basePath}_${suffix}`;
  }
  return candidate;
}

function copyFolderOverwrite(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      if (fs.existsSync(destPath) && !fs.statSync(destPath).isDirectory()) {
        fs.unlinkSync(destPath);
      }
      copyFolderOverwrite(srcPath, destPath);
    } else {
      if (fs.existsSync(destPath) && fs.statSync(destPath).isDirectory()) {
        fs.rmSync(destPath, { recursive: true, force: true });
      }
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function createSafeSchemaTempRoot(prefix, platform, appid = "") {
  const safePrefix = String(prefix || "schema").replace(/[^\w.-]+/g, "_");
  const safePlatform = String(platform || "steam").replace(/[^\w.-]+/g, "_");
  const safeAppId = String(appid || "batch").replace(/[^\w.-]+/g, "_");
  return path.join(
    os.tmpdir(),
    `ach_${safePrefix}_${safePlatform}_${safeAppId}_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)}`,
  );
}

function validateGeneratedSchemaDir(schemaDir) {
  const achievementsPath = path.join(schemaDir, "achievements.json");
  if (!fs.existsSync(achievementsPath)) {
    return { ok: false, message: "Generated achievements.json is missing" };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(achievementsPath, "utf8"));
    if (!Array.isArray(parsed)) {
      return {
        ok: false,
        message: "Generated achievements.json is not a valid list",
      };
    }
    if (parsed.length === 0) {
      return { ok: false, message: "Generated achievements.json is empty" };
    }
    return { ok: true, count: parsed.length };
  } catch (err) {
    return {
      ok: false,
      message: `Generated achievements.json is invalid: ${err?.message || err}`,
    };
  }
}

function replaceSchemaDirWithBackup(sourceDir, destDir) {
  require("./game-presentation-metadata").inherit(sourceDir, destDir);
  if (!fs.existsSync(sourceDir)) {
    throw new Error("Generated schema directory is missing");
  }
  const parent = path.dirname(destDir);
  const backupDir = getUniqueSiblingPath(
    path.join(parent, `${path.basename(destDir)}.__backup_${Date.now()}`),
  );
  const hadExisting = fs.existsSync(destDir);
  fs.mkdirSync(parent, { recursive: true });
  try {
    if (hadExisting) {
      fs.renameSync(destDir, backupDir);
      copyFolderOverwrite(backupDir, destDir);
    }
    copyFolderOverwrite(sourceDir, destDir);
    if (hadExisting) fs.rmSync(backupDir, { recursive: true, force: true });
  } catch (err) {
    try {
      if (fs.existsSync(destDir)) {
        fs.rmSync(destDir, { recursive: true, force: true });
      }
    } catch {}
    try {
      if (hadExisting && fs.existsSync(backupDir)) {
        fs.renameSync(backupDir, destDir);
      }
    } catch (restoreErr) {
      autoConfigLogger.error("safe-schema:restore-failed", {
        destDir,
        backupDir,
        error: restoreErr?.message || String(restoreErr),
      });
    }
    throw err;
  }
}

async function runAchievementsGeneratorSafe(
  appid,
  schemaBaseDir,
  userDataDir,
  opts = {},
) {
  const platform = normalizePlatform(opts.platform) || "steam";
  const storagePlatform = getSchemaStoragePlatform(platform);
  const tempRoot = createSafeSchemaTempRoot("schema", platform, appid);
  const tempSchemaDir = path.join(tempRoot, storagePlatform, String(appid));
  const destSchemaDir =
    opts.destSchemaDir || path.join(schemaBaseDir, storagePlatform, String(appid));
  try {
    const result = await runAchievementsGenerator(appid, tempRoot, userDataDir, {
      ...opts,
      platform: opts.platform,
    });
    const outcome = result.generationResult;
    await persistGenerationBlacklist(outcome);
    if (outcome && outcome.status !== "achievements-found") return result;
    const generatedPlatform = outcome?.platform || platform;
    const generatedSchemaDir = path.join(tempRoot, getSchemaStoragePlatform(generatedPlatform), String(appid));
    const finalDestSchemaDir = outcome?.platform && generatedPlatform !== platform
      ? path.join(schemaBaseDir, getSchemaStoragePlatform(generatedPlatform), String(appid)) : destSchemaDir;
    const validation = validateGeneratedSchemaDir(generatedSchemaDir);
    if (!validation.ok) {
      autoConfigLogger.warn("safe-schema:invalid-output-kept-existing", {
        appid,
        platform,
        tempSchemaDir,
        reason: validation.message,
      });
      throw new Error(`${validation.message}. Existing schema was kept unchanged.`);
    }
    replaceSchemaDirWithBackup(generatedSchemaDir, finalDestSchemaDir);
    return result;
  } finally {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch (err) {
      autoConfigLogger.warn("safe-schema:tmp-clean-failed", {
        tempRoot,
        error: err?.message || String(err),
      });
    }
  }
}

async function runAchievementsGeneratorBatch(
  appids,
  schemaBaseDir,
  userDataDir,
  opts = {},
) {
  if (isEmulatorGeneration(opts.platform)) {
    const ids = Array.from(new Set((Array.isArray(appids) ? appids : [])
      .map((id) => String(id || "").trim()).filter((id) => /^[0-9a-fA-F]+$/.test(id))));
    const launchMetadataByAppId = new Map();
    const displayNameByAppId = new Map();
    const generationResults = new Map();
    // Give each game its own process deadline. Killing one stalled process
    // must not discard or prevent the other games in the batch.
    for (let index = 0; index < ids.length; index += 1) {
      const appid = ids[index];
      try {
        const generated = await runAchievementsGenerator(appid, schemaBaseDir, userDataDir, {
          ...opts,
          platformIsExplicit: opts.platformIsExplicit === true ||
            (Array.isArray(opts.explicitPlatformAppIds) && opts.explicitPlatformAppIds.includes(appid)),
          onProgress: (progress) => emitGenerationProgress(opts.onProgress, {
            ...progress, appid, current: index + 1, total: ids.length,
          }),
        });
        const outcome = generated.generationResult || {
          appid, status: "technical-error", error: "Generator completed without an explicit result",
        };
        await persistGenerationBlacklist(outcome);
        generationResults.set(appid, outcome);
        if (generated.displayName) displayNameByAppId.set(appid, generated.displayName);
        if (generated.launchMetadata) launchMetadataByAppId.set(appid, generated.launchMetadata);
      } catch (error) {
        if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(error?.code)) throw error;
        const outcome = { appid, platform: opts.platform || null,
          status: "technical-error", error: String(error.message || error) };
        generationResults.set(appid, outcome);
        autoConfigLogger.error("generation:result", outcome);
        emitGenerationProgress(opts.onProgress, { appid, phase: "failed",
          current: index + 1, total: ids.length, percent: 100, detail: generationDetail(outcome) });
      }
    }
    return { launchMetadataByAppId, displayNameByAppId, generationResults };
  }
  return new Promise((resolve, reject) => {
    const normalizedAppIds = Array.from(
      new Set(
        (Array.isArray(appids) ? appids : [])
          .map((appid) => String(appid || "").trim())
          .filter((appid) => /^[0-9a-fA-F]+$/.test(appid)),
      ),
    );
    if (!normalizedAppIds.length) {
      resolve({
        launchMetadataByAppId: new Map(),
        displayNameByAppId: new Map(),
      });
      return;
    }
    const script = path.join(__dirname, "generate_achievements_schema.js");
    const platform =
      typeof opts.platform === "string" && opts.platform.length
        ? opts.platform.toLowerCase()
        : null;
    const schemaParseProgressIds = Array.from(
      new Set(
        (
          Array.isArray(opts.schemaParseProgressIds)
            ? opts.schemaParseProgressIds
            : []
        )
          .map((appid) => String(appid || "").trim())
          .filter((appid) => /^[0-9a-fA-F]+$/.test(appid)),
      ),
    );
    const schemaLangs = normalizeSchemaLanguageList(opts.langs);
    const args = [
      ...normalizedAppIds,
      "--apps-concurrency=1",
      `--out=${schemaBaseDir}`,
      `--user-data-dir=${userDataDir}`,
    ];
    if (platform) args.push(`--platform=${platform}`);
    if (isEmulatorGeneration(platform)) args.push("--emulator-cascade");
    if (schemaLangs.length) args.push(`--langs=${schemaLangs.join(",")}`);
    const logDir = path.join(app.getPath("userData"), "logs");
    try {
      fs.mkdirSync(logDir, { recursive: true });
    } catch {}
    autoConfigLogger.info("achgen:batch-spawn", {
      count: normalizedAppIds.length,
      platform: platform || null,
      hasLangs: schemaLangs.length > 0,
      script,
    });
    const launchMetadataByAppId = new Map();
    const displayNameByAppId = new Map();
    const generationResults = new Map();
    const isSchemaParseSteamBatch =
      !args.includes("--emulator-cascade") &&
      (platform === "steam" || platform === "uplay") &&
      normalizedAppIds.length > 1;
    let schemaParseProgressTimer = null;
    let schemaParseProgressCount = 0;
    let schemaParseBatchFailed = false;
    const schemaParseNameCache = new Map();
    const schemaParseCompletedAppIds = new Set();
    const schemaParseOrderedIds =
      schemaParseProgressIds.length === normalizedAppIds.length
        ? schemaParseProgressIds
        : normalizedAppIds;
    const schemaParseIndexByAppId = new Map(
      schemaParseOrderedIds.map((appid, index) => [appid, index]),
    );
    const schemaParseLookupIndexByAppId = new Map(
      schemaParseOrderedIds.map((appid, index) => [appid, index + 1]),
    );
    const clearSchemaParseProgressTimer = () => {
      if (schemaParseProgressTimer) {
        clearInterval(schemaParseProgressTimer);
        schemaParseProgressTimer = null;
      }
    };
    if (isSchemaParseSteamBatch) {
      const runtimeDir = resolveSchemaParseRuntimeDir(userDataDir);
      schemaParseProgressTimer = setInterval(() => {
        let completed = 0;
        for (const appid of schemaParseOrderedIds) {
          const outputDir = resolveSchemaParseAppOutputDir(runtimeDir, appid);
          const resolvedName = resolveSchemaParseOutputDisplayName(
            runtimeDir,
            appid,
          );
          if (resolvedName) {
            schemaParseNameCache.set(appid, resolvedName);
          }
          const hasOutput = hasSchemaParseOutputArtifacts(outputDir);
          if (!hasOutput) continue;
          completed += 1;
        }
        if (completed <= schemaParseProgressCount) return;
        schemaParseProgressCount = completed;
        const fallbackIndex =
          schemaParseOrderedIds.length > 0
            ? Math.min(
                Math.max(completed - 1, 0),
                Math.max(schemaParseOrderedIds.length - 1, 0),
              )
            : 0;
        const fallbackAppId = schemaParseOrderedIds[fallbackIndex] || "";
        const currentAppId = fallbackAppId || "";
        const itemName =
          schemaParseNameCache.get(currentAppId) ||
          schemaParseNameCache.get(fallbackAppId) ||
          currentAppId;
        const progressPayload = {
          appid: currentAppId,
          phase: "schemaParse",
          detail: "Generating local Steam schema",
          current: completed,
          total: schemaParseOrderedIds.length,
          itemName,
          percent: clampGenerationProgressPercent(
            schemaParseOrderedIds.length > 0
              ? Math.round((completed / schemaParseOrderedIds.length) * 78)
              : 0,
            0,
          ),
        };
        emitGenerationProgress(opts.onProgress, progressPayload);
      }, 1000);
    }
    let completedByMessage = false;
    let settled = false;
    const cp = fork(script, args, {
      stdio: ["pipe", "pipe", "pipe", "ipc"],
      env: {
        ...process.env,
        [SCHEMA_PARSE_IPC_ENV]: "1",
        ACHIEVEMENTS_SCHEMA_PARSE_OPERATION: opts.generationId || `generator-${process.pid}-${Date.now()}`,
        LOGGER_DIR: logDir,
        LOGGER_SUPPRESS_CLEAR: "1",
      },
      windowsHide: true,
    });
    const deadline = watchGenerationProcess(cp, 15 * 60 * 1000);
    attachSchemaParseCoordinator(cp, { userDataDir, schemaRoot: schemaBaseDir, deadline });
    const receiveDownloadWarning = createSchemaDownloadWarningReceiver();
    cp.on("message", (msg) => {
      if (!msg) return;
      if (receiveDownloadWarning(msg)) return;
      if (msg.type === "achgen:result") {
        const id = String(msg.result?.appid || "");
        if (normalizedAppIds.includes(id)) {
          generationResults.set(id, msg.result);
          autoConfigLogger.info("generation:result", msg.result);
          if (msg.result.displayName) displayNameByAppId.set(id, msg.result.displayName);
          deadline.touch();
        }
        return;
      }
      if (msg.type === "achgen:complete") {
        completedByMessage = true;
        finishGeneration(msg.ok ? 0 : 1);
        return;
      }
      if (msg.type === "achgen:progress") {
        const progressPayload = {
          appid: String(msg.appid || ""),
          itemName: String(msg.itemName || msg.displayName || ""),
          phase: String(msg.phase || ""),
          detail: String(msg.detail || ""),
          current:
            Number.isFinite(Number(msg.current)) && Number(msg.current) >= 0
              ? Number(msg.current)
              : 0,
          total:
            Number.isFinite(Number(msg.total)) && Number(msg.total) >= 0
              ? Number(msg.total)
              : 0,
          percent: clampGenerationProgressPercent(msg.percent, 0),
        };
        if (isSchemaParseSteamBatch && !schemaParseBatchFailed) {
          const appid = String(progressPayload.appid || "").trim();
          const hasConcreteProgress =
            (Number.isFinite(Number(progressPayload.current)) &&
              Number(progressPayload.current) > 0) ||
            !!appid;
          if (hasConcreteProgress) {
            clearSchemaParseProgressTimer();
          }
          const nextDisplayName = String(progressPayload.itemName || "").trim();
          if (appid && nextDisplayName) {
            schemaParseNameCache.set(appid, nextDisplayName);
          }
          if (
            appid &&
            !schemaParseLookupIndexByAppId.has(appid) &&
            Number.isFinite(Number(progressPayload.current)) &&
            Number(progressPayload.current) > 0
          ) {
            schemaParseLookupIndexByAppId.set(
              appid,
              Number(progressPayload.current),
            );
          }
          if (
            Number.isFinite(Number(progressPayload.current)) &&
            Number(progressPayload.current) > schemaParseProgressCount
          ) {
            schemaParseProgressCount = Number(progressPayload.current);
          }
        }
        emitGenerationProgress(opts.onProgress, progressPayload);
        return;
      }
      if (msg.type === "achgen:log") {
        const suppressUi = shouldSuppressAchgenMessageInUi(msg.message);
        if (global.mainWindow && !suppressUi) {
          global.mainWindow.webContents.send("achgen:log", msg);
        }
        const level =
          msg.level === "error"
            ? "error"
            : msg.level === "warn"
              ? "warn"
              : "info";
        const payload = {
          appids: normalizedAppIds,
          message: msg.message,
          ...Object.fromEntries(
            Object.entries(msg).filter(
              ([key]) => !["type", "level", "message"].includes(key),
            ),
          ),
        };
        if (
          isSchemaParseSteamBatch &&
          msg.message === "schema-parse:batch-failed"
        ) {
          schemaParseBatchFailed = true;
          clearSchemaParseProgressTimer();
          const failedCurrent = Math.max(
            0,
            Math.min(schemaParseProgressCount, schemaParseOrderedIds.length),
          );
          const currentIndex =
            failedCurrent > 0
              ? Math.min(
                  failedCurrent - 1,
                  Math.max(schemaParseOrderedIds.length - 1, 0),
                )
              : 0;
          const currentAppId =
            schemaParseOrderedIds[currentIndex] ||
            schemaParseOrderedIds[0] ||
            "";
          emitGenerationProgress(opts.onProgress, {
            appid: currentAppId,
            itemName:
              schemaParseNameCache.get(currentAppId) || currentAppId || "",
            phase: "generatingSchema",
            detail: "Local Steam batch failed, continuing per game",
            current: failedCurrent,
            total: schemaParseOrderedIds.length,
            percent: clampGenerationProgressPercent(
              schemaParseOrderedIds.length > 0
                ? Math.round((failedCurrent / schemaParseOrderedIds.length) * 78)
                : 0,
              0,
            ),
          });
        }
        try {
          autoConfigLogger[level]?.("achgen:batch-child-log", payload);
        } catch {
          autoConfigLogger.info("achgen:batch-child-log", payload);
        }
        if (isSchemaParseSteamBatch && !schemaParseBatchFailed) {
          const appid = String(msg.appid || "").trim();
          const nextDisplayName = String(
            msg.itemName || msg.displayName || "",
          ).trim();
          if (appid && nextDisplayName) {
            schemaParseNameCache.set(appid, nextDisplayName);
          }
          if (appid && !schemaParseLookupIndexByAppId.has(appid)) {
            schemaParseLookupIndexByAppId.set(
              appid,
              Math.max(schemaParseCompletedAppIds.size + 1, 1),
            );
          }
          if (msg.message === "schema-parse:used" && appid) {
            schemaParseCompletedAppIds.add(appid);
            const completedCount = schemaParseCompletedAppIds.size;
            if (completedCount > schemaParseProgressCount) {
              schemaParseProgressCount = completedCount;
            }
          }
        }
        if (
          normalizedAppIds.length > 1 &&
          (msg.message === "schema-parse:start" ||
            msg.message === "schema-parse:used")
        ) {
          const progressAppId = String(msg.appid || "").trim();
          const indexedPosition = schemaParseIndexByAppId.has(progressAppId)
            ? Number(schemaParseIndexByAppId.get(progressAppId)) + 1
            : schemaParseLookupIndexByAppId.get(progressAppId) || 0;
          const nextDisplayName = String(
            msg.itemName || msg.displayName || "",
          ).trim();
          emitGenerationProgress(opts.onProgress, {
            appid: progressAppId,
            itemName: nextDisplayName,
            phase: "schemaParse",
            detail: "Generating local Steam schema",
            current: indexedPosition,
            total: schemaParseOrderedIds.length,
            percent: clampGenerationProgressPercent(
              schemaParseOrderedIds.length > 0 && indexedPosition > 0
                ? Math.round((indexedPosition / schemaParseOrderedIds.length) * 78)
                : 0,
              0,
            ),
          });
        }
        if (msg.message === "schema-parse:used") {
          const appid = String(msg.appid || "").trim();
          const nextDisplayName = String(
            msg.itemName || msg.displayName || "",
          ).trim();
          if (appid && nextDisplayName) {
            displayNameByAppId.set(appid, nextDisplayName);
          }
        }
      } else if (msg.type === "achgen:launch-metadata") {
        const appid = String(msg.appid || "").trim();
        if (!appid) return;
        const nextLaunchMetadata = {
          process_name: normalizeProcessNameValue(msg.process_name),
          arguments: String(msg.arguments || ""),
          relative_executable: String(msg.relative_executable || ""),
          relative_working_directory: String(msg.relative_working_directory || ""),
        };
        if (
          hasProcessNameValue(nextLaunchMetadata.process_name) ||
          !!nextLaunchMetadata.relative_executable ||
          String(nextLaunchMetadata.arguments || "").trim()
        ) {
          launchMetadataByAppId.set(appid, nextLaunchMetadata);
        }
        const nextDisplayName = String(msg.displayName || "").trim();
        if (nextDisplayName) {
          displayNameByAppId.set(appid, nextDisplayName);
        }
        autoConfigLogger.info("achgen:batch-launch-metadata", {
          appid,
          process_name: nextLaunchMetadata.process_name || null,
          hasArguments: !!nextLaunchMetadata.arguments,
          displayName: displayNameByAppId.get(appid) || null,
        });
      }
    });
    cp.stdout.on("data", (buf) => {
      const line = buf.toString();
      if (global.mainWindow)
        global.mainWindow.webContents.send("achgen:stdout", line);
      process.stdout.write(line);
    });
    cp.stderr.on("data", (buf) => {
      const line = buf.toString();
      if (global.mainWindow)
        global.mainWindow.webContents.send("achgen:stderr", line);
      process.stderr.write(line);
    });
    cp.on("error", (err) => {
      clearSchemaParseProgressTimer();
      if (settled) return;
      settled = true;
      deadline.clear();
      autoConfigLogger.error("achgen:batch-process-error", {
        appids: normalizedAppIds,
        error: err?.message || String(err),
      });
      reject(err);
    });
    const finishGeneration = (code) => {
      if (settled) return;
      settled = true;
      deadline.clear();
      clearSchemaParseProgressTimer();
      if (code !== 0 || deadline.error || completedByMessage && generationResults.size < normalizedAppIds.length) {
        if (isEmulatorGeneration(platform)) {
          for (const id of normalizedAppIds) {
            if (!generationResults.has(id)) generationResults.set(id, {
              appid: id, status: "technical-error", error: deadline.error?.message ||
                (completedByMessage ? "Generator completed without an application result" : `Generator exited with code ${code}`),
            });
          }
          resolve({ launchMetadataByAppId, displayNameByAppId, generationResults });
          return;
        }
      }
      if (code === 0) {
        autoConfigLogger.info(completedByMessage ? "achgen:batch-process-complete" : "achgen:batch-process-exit", {
          appids: normalizedAppIds,
          code,
        });
        resolve({ launchMetadataByAppId, displayNameByAppId, generationResults });
      } else {
        autoConfigLogger.error(completedByMessage ? "achgen:batch-process-complete" : "achgen:batch-process-exit", {
          appids: normalizedAppIds,
          code,
        });
        reject(new Error(`Code: ${code}`));
      }
    };
    cp.on("close", finishGeneration);
  });
}
async function generateGameConfigs(folderPath, outputDir, opts = {}) {
  opts = { ...opts, generationId: opts.generationId || `operation-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}` };
  const groupGenerationFiles = [];
  const notifyGroupsForGeneration = (file, details) => {
    if (!details.created && !details.regenerated) return;
    groupGenerationFiles.push(file);
    notifyGeneratedConfigEnrichment(file, { ...details, platinum: true }, opts);
  };
  const onSeedCache = opts.onSeedCache || null;
  const onGenerationProgress =
    typeof opts.onGenerationProgress === "function"
      ? opts.onGenerationProgress
      : null;
  const forcedPlatform = normalizePlatform(opts.forcePlatform) || null;
  const schemaLanguages = resolveSchemaLanguagesForGenerator(
    opts.schemaLanguages,
  );
  if (forcedPlatform) {
    autoConfigLogger.info("generate:forced-platform", {
      targetPlatform: forcedPlatform,
      folderPath,
    });
  }
  const configVariantIndex = loadConfigVariantIndex(outputDir);
  if (!folderPath || !fs.existsSync(folderPath)) {
    throw new Error("Folder is not valid.");
  }
  autoConfigLogger.info("scan:start", {
    inputDir: folderPath,
    outputDir,
  });
  const dirents = fs.readdirSync(folderPath, { withFileTypes: true });
  const folders = dirents.filter((d) => d.isDirectory()).map((d) => d.name);
  const appidFolders = folders.filter((f) => /^[0-9a-fA-F]+$/.test(f));
  if ((!forcedPlatform || forcedPlatform === "uplay") && appidFolders.some((appid) => {
    const task = opts.taskOverrides instanceof Map ? opts.taskOverrides.get(appid) : null;
    return !getGeneratorBlacklistDecision(appid, normalizePlatform(task?.forcePlatform) || forcedPlatform).skip;
  })) await waitForUplayMappingReady("generate-game-configs");
  // nothing found
  if (appidFolders.length === 0) {
    autoConfigLogger.warn("scan:no-appids", { folderPath });
    return {
      processed: 0,
      created: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
      outputDir,
    };
  }
  // <outputDir>/schema/<platform>/<appid>
  const schemaBase = path.join(outputDir, "schema");
  if (!fs.existsSync(schemaBase)) fs.mkdirSync(schemaBase, { recursive: true });
  let processed = 0,
    created = 0,
    updated = 0,
    skipped = 0,
    failed = 0;
  const generationResults = new Map();
  const totalItems = appidFolders.length;
  const emitBatchProgress = (itemIndex, itemPercent, payload = {}) => {
    if (!totalItems) return;
    const normalizedItemPercent = clampGenerationProgressPercent(
      itemPercent,
      0,
    );
    const overallPercent =
      ((itemIndex + normalizedItemPercent / 100) / totalItems) * 100;
    emitGenerationProgress(onGenerationProgress, {
      kind: "config-generate",
      scope: totalItems > 1 ? "batch" : "single",
      current: Math.min(itemIndex + 1, totalItems),
      total: totalItems,
      percent: overallPercent,
      ...payload,
    });
  };
  for (let itemIndex = 0; itemIndex < appidFolders.length; itemIndex += 1) {
    const appid = appidFolders[itemIndex];
    const taskOverride =
      opts.taskOverrides instanceof Map ? opts.taskOverrides.get(appid) : null;
    let itemForcedPlatform =
      normalizePlatform(taskOverride?.forcePlatform) || forcedPlatform;
    const itemSchemaLanguages = resolveSchemaLanguagesForGenerator(
      taskOverride?.schemaLanguages || opts.schemaLanguages,
    );
    const itemSavePathOverride =
      typeof taskOverride?.savePathOverride === "string" &&
      taskOverride.savePathOverride.trim()
        ? taskOverride.savePathOverride.trim()
        : typeof opts.savePathOverride === "string" &&
            opts.savePathOverride.trim()
          ? opts.savePathOverride.trim()
          : "";
    let itemPreferredName = String(
      taskOverride?.preferredName || opts.preferredName || "",
    ).trim();
    const itemEmu = taskOverride?.emu || opts.emu || null;
    let itemLaunchMetadata =
      taskOverride?.launchMetadata || opts.launchMetadata || null;
    let schemaGenerated = taskOverride?.schemaGenerated === true;
    processed++;
    emitBatchProgress(itemIndex, 2, {
      appid,
      itemName: appid,
      phase: "preparing",
      detail: "Preparing config generation",
    });
    const itemBlacklist = getGeneratorBlacklistDecision(appid, itemForcedPlatform, {
      aliases: getEpicIdentityAliases(taskOverride?.epicIdentity || opts.epicIdentity || {}),
    });
    if (itemBlacklist.skip) {
      autoConfigLogger.info("scan:skip-blacklisted", {
        appid,
        platform: itemForcedPlatform || null,
      });
      const outcome = taskOverride?.generationResult?.blacklistPersisted === true
        ? taskOverride.generationResult : itemBlacklist.result;
      generationResults.set(appid, outcome);
      skipped++;
      emitBatchProgress(itemIndex, 100, {
        appid,
        itemName: appid,
        phase: "skipped",
        detail: generationDetail(outcome),
      });
      continue;
    }
    const uplayId = String(appid);
    let mapping = uplayToSteam.get(uplayId);
    const isHexId = /[a-f]/i.test(uplayId);
    let epicIdentity = taskOverride?.epicIdentity || opts.epicIdentity || null;
    if (
      !epicIdentity &&
      (itemForcedPlatform === "epic" ||
        (!itemForcedPlatform && /^[0-9a-fA-F]{32}$/.test(uplayId)))
    ) {
      epicIdentity = await resolveEpicGameIdentity(uplayId);
    }
    let mappingForRun =
      !itemForcedPlatform || itemForcedPlatform === "uplay" ? mapping : null;
    const nameSourceId = isHexId
      ? appid
      : mappingForRun?.steam_appid && mappingForRun.steam_appid !== uplayId
        ? String(mapping.steam_appid)
        : appid;
    let gameSaveDir = itemSavePathOverride || path.join(folderPath);
    const maybeRemote = path.join(folderPath, "remote", appid);
    if (
      folderPath.toLowerCase().includes("empress") &&
      fs.existsSync(maybeRemote)
    ) {
      gameSaveDir = maybeRemote;
    }
    const itemSourceContext = require("./platform-source-paths").sourceContextForPath(gameSaveDir, {
      sourceContext: taskOverride?.sourceContext || opts.sourceContext,
      sourceContexts: opts.sourceContexts,
      winePrefix: taskOverride?.winePrefix || opts.winePrefix || opts.wine_prefix,
    });
    const existingByPath = findExistingConfigBySavePath(
      configVariantIndex,
      uplayId,
      gameSaveDir,
    );
    const initialPlatformMeta = resolvePlatformMetadata({
      appid: uplayId,
      mapping: mappingForRun,
      forcePlatform: itemForcedPlatform,
    });
    const blacklistPlatform =
      itemForcedPlatform ||
      normalizePlatform(existingByPath?.config?.platform) ||
      null;
    const existingBlacklist = getGeneratorBlacklistDecision(appid, blacklistPlatform);
    if (existingBlacklist.skip) {
      autoConfigLogger.info("scan:skip-blacklisted", {
        appid,
        platform: blacklistPlatform,
      });
      const outcome = taskOverride?.generationResult?.blacklistPersisted === true
        ? taskOverride.generationResult : existingBlacklist.result;
      generationResults.set(appid, outcome);
      skipped++;
      emitBatchProgress(itemIndex, 100, {
        appid,
        itemName: appid,
        phase: "skipped",
        detail: generationDetail(outcome),
      });
      continue;
    }
    // Resolve missing emulator schemas once, before requiring a display name.
    // Existing valid schemas keep their original generation/update path.
    if (isEmulatorGeneration(itemForcedPlatform)) {
      const schemaPlatform = initialPlatformMeta.platform || itemForcedPlatform || "steam";
      const existingVariant = resolveExistingVariant(configVariantIndex, appid, schemaPlatform);
      const existingConfig = existingByPath?.config ||
        (existingVariant?.filePath ? readJsonSafe(existingVariant.filePath) : null);
      const existingSchema = resolveExistingConfigSchemaInfo(existingConfig, appid);
      const defaultSchemaDir = path.join(schemaBase, getSchemaStoragePlatform(schemaPlatform), appid);
      if (!existingSchema && !validateGeneratedSchemaDir(defaultSchemaDir).ok) {
        let outcome = taskOverride?.generationResult || null;
        try {
          if (!outcome) {
            const generated = await runAchievementsGeneratorSafe(appid, schemaBase, app.getPath("userData"), {
              generationId: opts.generationId,
              platform: itemForcedPlatform || (mappingForRun?.steam_appid ? "uplay" : "auto"),
              platformIsExplicit: !!itemForcedPlatform,
              epicNamespace: epicIdentity?.namespace,
              langs: itemSchemaLanguages,
              onProgress: (progress) => emitBatchProgress(itemIndex, progress.percent || 0, progress),
            });
            outcome = generated.generationResult;
            schemaGenerated = true;
            itemLaunchMetadata = generated.launchMetadata || itemLaunchMetadata;
            itemPreferredName = generated.displayName || itemPreferredName;
          }
          if (outcome) {
            generationResults.set(appid, outcome);
            await persistGenerationBlacklist(outcome);
            if (outcome.status !== "achievements-found") {
              if (["technical-error", "ambiguous"].includes(outcome.status)) failed++;
              else skipped++;
              emitBatchProgress(itemIndex, 100, { appid, phase: ["technical-error", "ambiguous"].includes(outcome.status) ? "failed" : "skipped", detail: generationDetail(outcome),
                reason: outcome.status, platform: outcome.platform || null });
              continue;
            }
            itemForcedPlatform = outcome.platform;
            initialPlatformMeta.platform = outcome.platform;
            if (outcome.platform !== "uplay") {
              mappingForRun = null;
              mapping = null;
              initialPlatformMeta.steamAppId = "";
            }
            itemPreferredName = outcome.displayName || itemPreferredName;
            epicIdentity = outcome.epicIdentity || epicIdentity;
          }
        } catch (error) {
          if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(error?.code)) throw error;
          const result = { appid, status: "technical-error", error: String(error.message || error) };
          generationResults.set(appid, result);
          failed++;
          autoConfigLogger.error("generation:failed", result);
          emitBatchProgress(itemIndex, 100, { appid, phase: "failed", detail: generationDetail(result) });
          continue;
        }
      }
    }
    let name = existingByPath?.name || null;
    autoConfigLogger.info("scan:processing-appid", {
      appid,
      nameAppId: nameSourceId,
    });
    emitBatchProgress(itemIndex, 12, {
      appid: uplayId,
      itemName: uplayId,
      phase: "resolvingName",
      detail: "Resolving game name",
    });
    if (name) {
      autoConfigLogger.info("scan:skip-name-lookup", {
        appid: uplayId,
        savePath: gameSaveDir,
        configName: name,
      });
    } else {
      if (initialPlatformMeta.platform === "uplay") {
        const localUplayName = resolveLocalUplayName(uplayId, mappingForRun);
        if (localUplayName) {
          name = localUplayName;
          autoConfigLogger.info("local-name:uplay-map-hit", {
            appid: uplayId,
            name: localUplayName,
          });
        }
      }
    }
    if (!name && (epicIdentity?.title || itemPreferredName)) {
      name = epicIdentity?.title || itemPreferredName;
      autoConfigLogger.info("local-name:preferred-hit", {
        appid: uplayId,
        name,
        platform: itemForcedPlatform || initialPlatformMeta.platform || "steam",
      });
    }
    if (!name) {
      name = await getGameName(nameSourceId, {
        platform: itemForcedPlatform || initialPlatformMeta.platform,
        preferredName: itemPreferredName,
      });
    }
    const effectiveSteamId =
      mappingForRun?.steam_appid && mappingForRun.steam_appid !== uplayId
        ? String(mapping.steam_appid)
        : null;
    if (!name) {
      autoConfigLogger.warn("scan:missing-game-name", { effectiveSteamId });
      skipped++;
      emitBatchProgress(itemIndex, 100, {
        appid: uplayId,
        itemName: uplayId,
        phase: "skipped",
        detail: "Game name not found",
      });
      continue;
    }
    let safeName = sanitizeFilename(name);
    const platformMeta = {
      platform: initialPlatformMeta.platform,
      steamAppId: initialPlatformMeta.steamAppId,
    };
    const existingPlatform = normalizePlatform(
      existingByPath?.config?.platform,
    );
    if (existingPlatform && !itemForcedPlatform) {
      platformMeta.platform = existingPlatform;
      if (existingByPath?.config?.steamAppId && !platformMeta.steamAppId) {
        platformMeta.steamAppId = String(existingByPath.config.steamAppId);
      }
    }
    if ((isHexId || epicIdentity) && !itemForcedPlatform) {
      platformMeta.platform = "epic";
      platformMeta.steamAppId = "";
    } else {
      const preferGogPlatform =
        gogNameFallbackAppIds.has(String(nameSourceId)) ||
        gogNameFallbackAppIds.has(uplayId);
      if (preferGogPlatform && !itemForcedPlatform) {
        platformMeta.platform = "gog";
        platformMeta.steamAppId = "";
      }
    }
    autoConfigLogger.info("generate:platform-selected", {
      appid: uplayId,
      platform: platformMeta.platform,
      steamAppId: platformMeta.steamAppId || null,
      forced: !!itemForcedPlatform,
    });
    if (platformMeta.platform === "epic") {
      epicIdentity = epicIdentity || await resolveEpicGameIdentity(uplayId);
      if (epicIdentity) await cacheEpicEmulatorImages(uplayId, epicIdentity);
    }
    const targetInfo = require("./source-config-target").sourceConfigTarget({ outputDir, name: safeName, appid: uplayId,
      platform: platformMeta.platform, savePath: gameSaveDir, context: itemSourceContext }) || resolveConfigTarget({
      outputDir,
      baseName: safeName,
      appid: uplayId,
      platform: platformMeta.platform,
      index: configVariantIndex,
    });
    safeName = targetInfo.name;
    const filePath = targetInfo.filePath;
    const storagePlatform =
      platformMeta.platform === "uplay"
        ? "uplay"
        : platformMeta.platform === "gog"
          ? "gog"
          : platformMeta.platform === "epic"
            ? "epic"
            : "steam";
    const destSchemaDir = path.join(schemaBase, storagePlatform, String(appid));
    const destAchievementsJson = path.join(destSchemaDir, "achievements.json");
    const existingConfigForSchema =
      existingByPath?.config ||
      (fs.existsSync(filePath) ? readJsonSafe(filePath) : null);
    const existingSchemaInfo = resolveExistingConfigSchemaInfo(
      existingConfigForSchema,
      appid,
    );
    const effectiveSchemaDir = existingSchemaInfo?.configPath || destSchemaDir;
    const effectiveAchievementsJson =
      existingSchemaInfo?.schemaPath || destAchievementsJson;
    const ensureSchema = async () => {
      let schemaLaunchMetadata = itemLaunchMetadata || null;
      try {
        if (!fs.existsSync(effectiveAchievementsJson)) {
          if (!fs.existsSync(destSchemaDir))
            fs.mkdirSync(destSchemaDir, { recursive: true });
          emitBatchProgress(itemIndex, 28, {
            appid: uplayId,
            itemName: safeName || name || uplayId,
            phase: "generatingSchema",
            detail: "Starting schema generation",
          });
          const userDataDir = app.getPath("userData");
          const attemptPlatforms = (() => {
            if (platformMeta.platform === "steam") return ["steam"];
            if (platformMeta.platform === "uplay") return ["uplay"];
            if (platformMeta.platform === "gog") return ["gog"];
            if (platformMeta.platform === "epic") return ["epic"];
            return mappingForRun?.steam_appid &&
              mappingForRun.steam_appid !== uplayId
              ? ["uplay"]
              : ["uplay", "auto"];
          })();
          let generated = false;
          let lastError = null;
          for (const platformMode of attemptPlatforms) {
            try {
              const generatorResult = await runAchievementsGeneratorSafe(
                uplayId,
                schemaBase,
                userDataDir,
                {
                  generationId: opts.generationId,
                  platform: platformMode,
                  epicNamespace: epicIdentity?.namespace,
                  langs: itemSchemaLanguages,
                  destSchemaDir,
                  onProgress: (progress) => {
                    const childPercent = clampGenerationProgressPercent(
                      progress?.percent,
                      0,
                    );
                    emitBatchProgress(itemIndex, 30 + childPercent * 0.55, {
                      appid: uplayId,
                      itemName: safeName || name || uplayId,
                      phase: progress?.phase || "generatingSchema",
                      detail:
                        progress?.detail ||
                        formatGenerationCounter(
                          progress?.current,
                          progress?.total,
                          "Generating schema",
                        ),
                    });
                  },
                },
              );
              if (generatorResult?.launchMetadata) {
                schemaLaunchMetadata = generatorResult.launchMetadata;
              }
              if (!name && String(generatorResult?.displayName || "").trim()) {
                name = String(generatorResult.displayName).trim();
                safeName = sanitizeFilename(name);
              }
              if (
                platformMode === "uplay" &&
                (!mappingForRun || !mappingForRun.steam_appid)
              ) {
                if (reloadUplayMappingFromDisk()) {
                  mapping = uplayToSteam.get(uplayId) || mapping;
                  mappingForRun =
                    !itemForcedPlatform || itemForcedPlatform === "uplay"
                      ? mapping
                      : null;
                }
              }
              generated = true;
              schemaGenerated = true;
              break;
            } catch (err) {
              if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(err?.code)) throw err;
              lastError = err;
              autoConfigLogger.warn("achgen:attempt-failed", {
                appid: uplayId,
                platform: platformMode,
                error: err?.message || String(err),
              });
            }
          }
          if (!generated) {
            throw lastError || new Error("achievements-generator failed");
          }
        } else {
          emitBatchProgress(itemIndex, 82, {
            appid: uplayId,
            itemName: safeName || name || uplayId,
            phase: "generatingSchema",
            detail: "Schema already exists",
          });
          const displayId = effectiveSteamId || appid;
          const txt = `⏭ [${displayId}] Achievements schema exists. Skip generating!`;
          if (global.mainWindow) {
            global.mainWindow.webContents.send("achgen:log", {
              type: "achgen:log",
              level: "info",
              message: txt,
            });
            global.mainWindow.webContents.send(
              "achgen:stdout",
              `[achgen] ${txt}\n`,
            );
          }
          autoConfigLogger.info("achgen:schema-exists", {
            appid,
            path: effectiveAchievementsJson,
            source: existingSchemaInfo ? "existing-config-path" : "default",
          });
        }
        if (mapping?.steam_appid) {
          try {
            const fileRaw = fs.readFileSync(effectiveAchievementsJson, "utf8");
            const parsed = JSON.parse(fileRaw);
            const entries = Array.isArray(parsed)
              ? parsed
              : Array.isArray(parsed?.achievements)
                ? parsed.achievements
                : null;
            if (entries) {
              const normalized = normalizeUplaySchema(entries);
              if (Array.isArray(parsed)) {
                fs.writeFileSync(
                  effectiveAchievementsJson,
                  JSON.stringify(normalized, null, 2),
                );
              } else {
                parsed.achievements = normalized;
                fs.writeFileSync(
                  effectiveAchievementsJson,
                  JSON.stringify(parsed, null, 2),
                );
              }
            }
          } catch (err) {
            autoConfigLogger.warn("schema:strip-prefix-failed", {
              appid: uplayId,
              error: err?.message || String(err),
            });
          }
        }
      } catch (e) {
        if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(e?.code)) throw e;
        autoConfigLogger.error("achgen:schema-failed", {
          appid,
          error: e?.message || String(e),
        });
        failed++;
        emitBatchProgress(itemIndex, 88, {
          appid: uplayId,
          itemName: safeName || name || uplayId,
          phase: "failed",
          detail: e?.message || "Schema generation failed",
        });
        // continue
      }
      return schemaLaunchMetadata;
    };
    if (fs.existsSync(filePath)) {
      // if config exist, complete only
      emitBatchProgress(itemIndex, 84, {
        appid: uplayId,
        itemName: safeName || name || uplayId,
        phase: "writingConfig",
        detail: "Updating existing config",
      });
      const schemaLaunchMetadata = await ensureSchema();
      if (!fs.existsSync(effectiveAchievementsJson)) {
        autoConfigLogger.warn("config:update-skip-schema-missing", {
          appid,
          path: effectiveAchievementsJson,
        });
        continue;
      }
      try {
        const curr = JSON.parse(fs.readFileSync(filePath, "utf8"));
        let changed = false;
        if (itemSourceContext && curr.wine_prefix !== itemSourceContext.root) { curr.wine_prefix = itemSourceContext.root; changed = true; }
        const currSchemaInfo =
          resolveExistingConfigSchemaInfo(curr, appid) || existingSchemaInfo;
        if (curr.platform !== platformMeta.platform) {
          curr.platform = platformMeta.platform;
          changed = true;
        }
        const nextSteamId = platformMeta.steamAppId || "";
        if (nextSteamId) {
          if (curr.steamAppId !== nextSteamId) {
            curr.steamAppId = nextSteamId;
            changed = true;
          }
        } else if (curr.steamAppId) {
          delete curr.steamAppId;
          changed = true;
        }
        if (currSchemaInfo) {
          if (curr.config_path !== currSchemaInfo.configPath) {
            curr.config_path = currSchemaInfo.configPath;
            changed = true;
          }
        } else if (curr.config_path !== destSchemaDir) {
          curr.config_path = destSchemaDir;
          changed = true;
        }
        if (itemSavePathOverride) {
          if (curr.save_path !== itemSavePathOverride) {
            curr.save_path = itemSavePathOverride;
            changed = true;
          }
        } else if (!curr.save_path) {
          curr.save_path = gameSaveDir;
          changed = true;
        }
        if (itemEmu && curr.emu !== itemEmu) {
          curr.emu = itemEmu;
          changed = true;
        }
        if (
          platformMeta.platform === "epic" &&
          applyEpicIdentityToConfig(curr, epicIdentity)
        ) {
          changed = true;
        }
        if (
          platformMeta.platform === "steam" ||
          (platformMeta.platform === "uplay" && nextSteamId)
        ) {
          const launchMetadataAppId =
            platformMeta.platform === "uplay" && nextSteamId
              ? nextSteamId
              : appid;
          const launchMetadata =
            schemaLaunchMetadata ||
            itemLaunchMetadata ||
            (hasProcessNameValue(curr.process_name) &&
            String(curr.arguments || "").trim()
              ? null
              : await fetchSteamDbLaunchMetadata(launchMetadataAppId));
          if (applyLaunchMetadataToConfig(curr, launchMetadata)) {
            changed = true;
          }
        } else if (platformMeta.platform === "gog") {
          if (applyExecutableLaunchMetadataToConfig(curr, itemLaunchMetadata)) {
            changed = true;
          }
        }
        if (changed) {
          fs.writeFileSync(filePath, JSON.stringify(curr, null, 2));
          autoConfigLogger.info("config:updated", {
            filePath,
            appid,
            name: safeName,
          });
          updated++;
          emitBatchProgress(itemIndex, 100, {
            appid: uplayId,
            itemName: curr.name || safeName || uplayId,
            phase: "completed",
            detail: "Config updated",
          });
        } else {
          skipped++;
          emitBatchProgress(itemIndex, 100, {
            appid: uplayId,
            itemName: curr.name || safeName || uplayId,
            phase: "skipped",
            detail: "Config already up to date",
          });
        }
        registerConfigVariant(
          configVariantIndex,
          uplayId,
          platformMeta.platform,
          {
            filePath,
            name: curr.name || safeName,
          },
        );
        await maybeSeedAchCache({
          appid,
          configName: safeName,
          save_path: curr.save_path || gameSaveDir,
          config_path: curr.config_path || effectiveSchemaDir,
          platform: curr.platform || platformMeta.platform,
          onSeedCache,
        });
        notifyGroupsForGeneration(filePath, { regenerated: schemaGenerated });
      } catch (e) {
        autoConfigLogger.error("config:update-failed", {
          appid,
          error: e?.message || String(e),
        });
        failed++;
        emitBatchProgress(itemIndex, 100, {
          appid: uplayId,
          itemName: safeName || name || uplayId,
          phase: "failed",
          detail: e?.message || "Failed to update config",
        });
      }
      continue;
    }
    // generate schema if missing
    const schemaLaunchMetadata = await ensureSchema();
    if (!fs.existsSync(effectiveAchievementsJson)) {
      autoConfigLogger.warn("config:create-skip-schema-missing", {
        appid,
        path: effectiveAchievementsJson,
      });
      continue;
    }
    const gameData = {
      name: safeName,
      ...(itemSourceContext ? { wine_prefix: itemSourceContext.root } : {}),
      appid,
      platform: platformMeta.platform,
      steamAppId: platformMeta.steamAppId || undefined,
      // IMPORTANT: set path, if achievements.json missing
      config_path: effectiveSchemaDir,
      save_path: gameSaveDir,
      executable: "",
      arguments: "",
      process_name: "",
    };
    if (!platformMeta.steamAppId) delete gameData.steamAppId;
    if (itemSavePathOverride) {
      gameData.save_path = itemSavePathOverride;
    }
    if (itemEmu) {
      gameData.emu = itemEmu;
    }
    if (platformMeta.platform === "epic") {
      applyEpicIdentityToConfig(gameData, epicIdentity);
    }
    if (
      platformMeta.platform === "steam" ||
      (platformMeta.platform === "uplay" && platformMeta.steamAppId)
    ) {
      const launchMetadataAppId =
        platformMeta.platform === "uplay" && platformMeta.steamAppId
          ? platformMeta.steamAppId
          : appid;
      const launchMetadata =
        schemaLaunchMetadata ||
        itemLaunchMetadata ||
        (await fetchSteamDbLaunchMetadata(launchMetadataAppId));
      applyLaunchMetadataToConfig(gameData, launchMetadata);
    } else if (platformMeta.platform === "gog") {
      applyExecutableLaunchMetadataToConfig(
        gameData,
        itemLaunchMetadata,
      );
    }
    emitBatchProgress(itemIndex, 92, {
      appid: uplayId,
      itemName: safeName || name || uplayId,
      phase: "writingConfig",
      detail: "Writing config",
    });
    generatedConfigEnrichment.reserve(filePath, opts.generationId);
    fs.writeFileSync(filePath, JSON.stringify(gameData, null, 2));
    registerConfigVariant(configVariantIndex, uplayId, platformMeta.platform, {
      filePath,
      name: safeName,
    });
    autoConfigLogger.info("config:saved", {
      filePath,
      appid,
      name: safeName,
    });
    created++;
    emitBatchProgress(itemIndex, 100, {
      appid: uplayId,
      itemName: safeName || name || uplayId,
      phase: "completed",
      detail: "Config created",
    });
    await maybeSeedAchCache({
      appid,
      configName: safeName,
      save_path: gameSaveDir,
      config_path: effectiveSchemaDir,
      platform: platformMeta.platform,
      onSeedCache,
    });
    notifyGroupsForGeneration(filePath, { created: true, launchMetadata: schemaLaunchMetadata || itemLaunchMetadata || {} });
  }
  if (processed > 0) {
    autoConfigLogger.info("scan:complete", {
      processed,
      created,
      updated,
      skipped,
      failed,
      outputDir,
    });
  } else {
    autoConfigLogger.warn("scan:no-configs-generated", { outputDir });
  }
  return { processed, created, updated, skipped, failed, outputDir, generationResults, groupGenerationFiles };
}
function readGeneratedConfigEntries(outputDir) {
  const entries = [];
  if (!outputDir || !fs.existsSync(outputDir)) return entries;
  for (const file of fs.readdirSync(outputDir)) {
    if (!String(file).toLowerCase().endsWith(".json")) continue;
    const full = path.join(outputDir, file);
    try {
      const data = JSON.parse(fs.readFileSync(full, "utf8"));
      const appid = String(
        data?.appid || data?.appId || data?.steamAppId || "",
      ).trim();
      if (!appid) continue;
      entries.push({
        appid,
        name: path.basename(full, ".json"),
        filePath: full,
        platform: normalizePlatform(data?.platform) || "steam",
        save_path: data?.save_path || "",
        config_path: data?.config_path || "",
      });
    } catch (err) {
      autoConfigLogger.warn("generate-batch:result-parse-failed", {
        file: full,
        error: err?.message || String(err),
      });
    }
  }
  return entries;
}
function getSchemaStoragePlatform(platform) {
  return platform === "uplay"
    ? "uplay"
    : platform === "gog"
      ? "gog"
      : platform === "epic"
        ? "epic"
        : "steam";
}
function resolvePlannedSchemaBatchInfo({
  appid,
  folderPath,
  opts = {},
  configVariantIndex,
  taskOverride = null,
  schemaBase,
}) {
  const uplayId = String(appid || "").trim();
  if (!uplayId) return null;
  const itemForcedPlatform =
    normalizePlatform(taskOverride?.forcePlatform) ||
    normalizePlatform(opts.forcePlatform) ||
    null;
  const itemSchemaLanguages = resolveSchemaLanguagesForGenerator(
    taskOverride?.schemaLanguages || opts.schemaLanguages,
  );
  const itemSavePathOverride =
    typeof taskOverride?.savePathOverride === "string" &&
    taskOverride.savePathOverride.trim()
      ? taskOverride.savePathOverride.trim()
      : typeof opts.savePathOverride === "string" &&
          opts.savePathOverride.trim()
        ? opts.savePathOverride.trim()
        : null;
  let mapping = uplayToSteam.get(uplayId);
  let mappingForRun =
    !itemForcedPlatform || itemForcedPlatform === "uplay" ? mapping : null;
  let gameSaveDir = itemSavePathOverride ? itemSavePathOverride : folderPath;
  const maybeRemote = path.join(folderPath, "remote", uplayId);
  if (
    String(folderPath || "")
      .toLowerCase()
      .includes("empress") &&
    fs.existsSync(maybeRemote)
  ) {
    gameSaveDir = maybeRemote;
  }
  const existingByPath = findExistingConfigBySavePath(
    configVariantIndex,
    uplayId,
    gameSaveDir,
  );
  const initialPlatformMeta = resolvePlatformMetadata({
    appid: uplayId,
    mapping: mappingForRun,
    forcePlatform: itemForcedPlatform,
  });
  const platformMeta = {
    platform: initialPlatformMeta.platform,
    steamAppId: initialPlatformMeta.steamAppId,
  };
  const existingPlatform = normalizePlatform(existingByPath?.config?.platform);
  if (existingPlatform && !itemForcedPlatform) {
    platformMeta.platform = existingPlatform;
    if (existingByPath?.config?.steamAppId && !platformMeta.steamAppId) {
      platformMeta.steamAppId = String(existingByPath.config.steamAppId);
    }
  }
  const isHexId = /[a-f]/i.test(uplayId);
  const nameSourceId = isHexId
    ? appid
    : mappingForRun?.steam_appid && mappingForRun.steam_appid !== uplayId
      ? String(mapping.steam_appid)
      : appid;
  if (isHexId && !itemForcedPlatform) {
    platformMeta.platform = "epic";
    platformMeta.steamAppId = "";
  } else {
    const preferGogPlatform =
      gogNameFallbackAppIds.has(String(nameSourceId)) ||
      gogNameFallbackAppIds.has(uplayId);
    if (preferGogPlatform && !itemForcedPlatform) {
      platformMeta.platform = "gog";
      platformMeta.steamAppId = "";
    }
  }
  const storagePlatform = getSchemaStoragePlatform(platformMeta.platform);
  const existingVariant = resolveExistingVariant(
    configVariantIndex,
    uplayId,
    platformMeta.platform,
  );
  const existingConfigForSchema =
    existingByPath?.config ||
    (existingVariant?.filePath ? readJsonSafe(existingVariant.filePath) : null);
  const existingSchemaInfo = resolveExistingConfigSchemaInfo(
    existingConfigForSchema,
    appid,
  );
  const defaultSchemaPath = path.join(
    schemaBase,
    storagePlatform,
    String(appid),
    "achievements.json",
  );
  return {
    appid: uplayId,
    platform: normalizePlatform(platformMeta.platform) || "steam",
    langs: itemSchemaLanguages,
    schemaExists:
      !!existingSchemaInfo?.schemaPath || fs.existsSync(defaultSchemaPath),
  };
}
function resolveBatchTaskPlatform(task, configVariantIndex) {
  const appid = String(task?.appid || "").trim();
  const forcedPlatform = normalizePlatform(task?.forcePlatform) || null;
  const mapping = uplayToSteam.get(appid);
  const isHexId = /[a-f]/i.test(appid) || /^[0-9a-fA-F]{32}$/.test(appid);
  const expectedSavePath = task?.savePathOverride || task?.appDir || "";
  const existingByPath = expectedSavePath
    ? findExistingConfigBySavePath(configVariantIndex, appid, expectedSavePath)
    : null;
  let mappingForRun =
    !forcedPlatform || forcedPlatform === "uplay" ? mapping : null;
  const initialPlatformMeta = resolvePlatformMetadata({
    appid,
    mapping: mappingForRun,
    forcePlatform: forcedPlatform,
  });
  let platform = initialPlatformMeta.platform;
  const existingPlatform = normalizePlatform(existingByPath?.config?.platform);
  if (existingPlatform && !forcedPlatform) {
    platform = existingPlatform;
  }
  if (isHexId && !forcedPlatform) {
    platform = "epic";
  } else {
    const nameSourceId =
      mappingForRun?.steam_appid && mappingForRun.steam_appid !== appid
        ? String(mapping.steam_appid)
        : appid;
    const preferGogPlatform =
      gogNameFallbackAppIds.has(String(nameSourceId)) ||
      gogNameFallbackAppIds.has(appid);
    if (preferGogPlatform && !forcedPlatform) {
      platform = "gog";
    }
  }
  return normalizePlatform(platform) || "steam";
}

function resolveTaskLaunchMetadataLookupIds(task, configVariantIndex) {
  const appid = String(task?.appid || "").trim();
  if (!appid) return [];
  const out = [appid];
  const forcedPlatform = normalizePlatform(task?.forcePlatform) || null;
  const expectedSavePath = task?.savePathOverride || task?.appDir || "";
  const existingByPath = expectedSavePath
    ? findExistingConfigBySavePath(configVariantIndex, appid, expectedSavePath)
    : null;
  const existingSteamAppId = String(existingByPath?.config?.steamAppId || "").trim();
  const mappedSteamAppId = String(uplayToSteam.get(appid)?.steam_appid || "").trim();
  const existingPlatform = normalizePlatform(existingByPath?.config?.platform);
  const shouldUseSteamMappedId =
    forcedPlatform === "uplay" ||
    (!forcedPlatform && existingPlatform === "uplay") ||
    (!!mappedSteamAppId && forcedPlatform !== "steam");
  const steamAppId = existingSteamAppId || mappedSteamAppId;
  if (shouldUseSteamMappedId && steamAppId) {
    out.push(steamAppId);
  }
  return Array.from(new Set(out.filter(Boolean)));
}

async function resolveBatchTaskDisplayName(task, configVariantIndex) {
  const appid = String(task?.appid || "").trim();
  if (!appid) return "";
  const explicitPreferred = String(task?.preferredName || "").trim();
  if (explicitPreferred) return explicitPreferred;
  const expectedSavePath = task?.savePathOverride || task?.appDir || "";
  const existingByPath = expectedSavePath
    ? findExistingConfigBySavePath(configVariantIndex, appid, expectedSavePath)
    : null;
  const existingName = String(
    existingByPath?.name || existingByPath?.config?.name || "",
  ).trim();
  if (existingName) return existingName;

  const forcedPlatform = normalizePlatform(task?.forcePlatform) || null;
  const mapping =
    !forcedPlatform || forcedPlatform === "uplay"
      ? uplayToSteam.get(appid)
      : null;
  const initialPlatformMeta = resolvePlatformMetadata({
    appid,
    mapping,
    forcePlatform: forcedPlatform,
  });

  if (initialPlatformMeta.platform === "uplay") {
    const localUplayName = resolveLocalUplayName(appid, mapping);
    if (localUplayName) return localUplayName;
  }

  const localProvidedName = String(
    task?.__gogName || task?.__eaGameName || "",
  ).trim();
  if (localProvidedName) return localProvidedName;

  const nameSourceId =
    mapping?.steam_appid && mapping.steam_appid !== appid
      ? String(mapping.steam_appid)
      : appid;
  const resolvedName = await getGameName(nameSourceId, {
    platform: forcedPlatform || initialPlatformMeta.platform,
    preferredName: localProvidedName || explicitPreferred,
  });
  return String(resolvedName || "").trim();
}

function pickGeneratedConfigForTask(entries, task = {}) {
  const appid = String(task?.appid || "").trim();
  if (!appid) return null;
  const desiredPlatform = normalizePlatform(task?.forcePlatform) || null;
  const expectedSavePath = normalizeSavePath(
    task?.savePathOverride || task?.appDir || "",
  );
  let candidates = entries.filter((entry) => entry.appid === appid);
  if (desiredPlatform) {
    const platformCandidates = candidates.filter(
      (entry) => normalizePlatform(entry.platform) === desiredPlatform,
    );
    if (!platformCandidates.length) return null;
    candidates = platformCandidates;
  }
  if (!candidates.length) return null;
  if (expectedSavePath) {
    const savePathMatch = candidates.find(
      (entry) => normalizeSavePath(entry.save_path) === expectedSavePath,
    );
    if (savePathMatch) return savePathMatch;
  }
  return candidates[0] || null;
}
async function generateConfigsForAppIds(tasks, outputDir, opts = {}) {
  opts = { ...opts, generationId: opts.generationId || `operation-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}` };
  const onSeedCache = opts.onSeedCache || null;
  const onTaskProgress =
    typeof opts.onTaskProgress === "function" ? opts.onTaskProgress : null;
  const onTaskSettled =
    typeof opts.onTaskSettled === "function" ? opts.onTaskSettled : null;
  const schemaLanguages = opts.schemaLanguages;
  const normalizedTasks = (Array.isArray(tasks) ? tasks : [])
    .map((task, index) => ({
      ...task,
      appid: String(task?.appid || "").trim(),
      __taskIndex:
        Number.isInteger(task?.__taskIndex) && task.__taskIndex >= 0
          ? task.__taskIndex
          : index,
    }))
    .filter((task) => /^[0-9a-fA-F]+$/.test(task.appid));
  if (!normalizedTasks.length) {
    return { generated: new Set(), results: [] };
  }
  const needsUplayMapping = normalizedTasks.some((task) => {
    const platform = normalizePlatform(task?.forcePlatform) || null;
    return (!platform || platform === "uplay") && !getGeneratorBlacklistDecision(task.appid, platform).skip;
  });
  if (needsUplayMapping) {
    await waitForUplayMappingReady("generate-configs-batch");
  }

  const tmpRoot = path.join(
    os.tmpdir(),
    `ach_batch_root_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  );
  const taskOverrides = new Map();
  const taskByAppId = new Map();
  autoConfigLogger.info("generate-batch:start", {
    count: normalizedTasks.length,
    outputDir,
    appids: normalizedTasks.map((task) => task.appid),
  });
  try {
    const configVariantIndex = loadConfigVariantIndex(outputDir);
    for (const task of normalizedTasks) {
      const platform = resolveBatchTaskPlatform(task, configVariantIndex);
      // The default discovery order is not evidence of the source platform.
      const preflight = getGeneratorBlacklistDecision(task.appid, normalizePlatform(task.forcePlatform));
      if (preflight.skip) {
        task.generationResult = preflight.result;
        autoConfigLogger.info("generate-batch:skip-blacklisted", preflight.result);
        continue;
      }
      // Emulator discovery returns the title and winning platform together.
      // A separate name fallback must not reroute a Steam candidate to GOG
      // before its achievement methods have been checked.
      if (isEmulatorGeneration(platform)) continue;
      try {
        const displayName = await resolveBatchTaskDisplayName(
          task,
          configVariantIndex,
        );
        if (displayName) {
          task.preferredName = displayName;
        }
      } catch (err) {
        autoConfigLogger.warn("generate-batch:name-prefetch-failed", {
          appid: task.appid,
          error: err?.message || String(err),
        });
      }
    }
    for (const task of normalizedTasks) {
      fs.mkdirSync(path.join(tmpRoot, task.appid), { recursive: true });
      taskByAppId.set(task.appid, task);
      taskOverrides.set(task.appid, {
        forcePlatform: task.forcePlatform || null,
        savePathOverride: task.savePathOverride || task.appDir || null,
        sourceContext: task.sourceContext || task.__sourceContext || opts.sourceContext || null,
        winePrefix: task.winePrefix || task.wine_prefix || opts.winePrefix || opts.wine_prefix || null,
        preferredName: task.preferredName || null,
        launchMetadata:
          task.__gogLaunchMetadata || task.launchMetadata || null,
        emu: task.emu || null,
        schemaLanguages: task.schemaLanguages || schemaLanguages,
        epicIdentity: task.epicIdentity || null,
        generationResult: task.generationResult || null,
      });
    }
    const schemaBase = path.join(outputDir, "schema");
    if (!fs.existsSync(schemaBase))
      fs.mkdirSync(schemaBase, { recursive: true });
    const taskByProgressId = new Map();
    for (const task of normalizedTasks) {
      for (const lookupId of resolveTaskLaunchMetadataLookupIds(
        task,
        configVariantIndex,
      )) {
        taskByProgressId.set(String(lookupId || "").trim(), task);
      }
      taskByProgressId.set(String(task.appid || "").trim(), task);
    }
    const pendingGeneratorBatches = new Map();
    for (const task of normalizedTasks) {
      const platform = resolveBatchTaskPlatform(task, configVariantIndex);
      if (task.generationResult) continue;
      // Epic needs the namespace resolved for each source ID. The ordinary
      // batch prepass only passes raw folder IDs to the schema subprocess.
      if (platform === "epic") continue;
      const storagePlatform = getSchemaStoragePlatform(platform);
      const expectedSavePath = task.savePathOverride || task.appDir || "";
      const existingByPath = expectedSavePath
        ? findExistingConfigBySavePath(
            configVariantIndex,
            task.appid,
            expectedSavePath,
          )
        : null;
      const existingVariant = resolveExistingVariant(
        configVariantIndex,
        task.appid,
        platform,
      );
      const existingConfigForSchema =
        existingByPath?.config ||
        (existingVariant?.filePath
          ? readJsonSafe(existingVariant.filePath)
          : null);
      const existingSchemaInfo = resolveExistingConfigSchemaInfo(
        existingConfigForSchema,
        task.appid,
      );
      const defaultSchemaPath = path.join(
        schemaBase,
        storagePlatform,
        task.appid,
        "achievements.json",
      );
      if (existingSchemaInfo?.schemaPath || fs.existsSync(defaultSchemaPath)) {
        continue;
      }
      if (!pendingGeneratorBatches.has(platform)) {
        pendingGeneratorBatches.set(platform, []);
      }
      pendingGeneratorBatches.get(platform).push(task.appid);
    }
    for (const [platform, appids] of pendingGeneratorBatches.entries()) {
      const batchPositionByLookupId = new Map();
      const schemaParseProgressIds = [];
      appids.forEach((appid, index) => {
        const task =
          normalizedTasks.find((entry) => String(entry.appid) === String(appid)) ||
          null;
        if (!task) return;
        const lookupIds = Array.from(
          new Set([
          String(task.appid || "").trim(),
          ...resolveTaskLaunchMetadataLookupIds(task, configVariantIndex),
          ]),
        );
        for (const lookupId of lookupIds) {
          if (!lookupId) continue;
          batchPositionByLookupId.set(String(lookupId), index + 1);
        }
        const schemaParseProgressId =
          platform === "uplay"
            ? lookupIds.find((lookupId) => String(lookupId) !== String(task.appid))
            : String(task.appid || "").trim();
        schemaParseProgressIds.push(
          String(schemaParseProgressId || task.appid || "").trim(),
        );
      });
      let batchResult = null;
      const batchTempRoot = createSafeSchemaTempRoot("batch-schema", platform);
      try {
        batchResult = await runAchievementsGeneratorBatch(
          appids,
          batchTempRoot,
          app.getPath("userData"),
          {
            platform,
            explicitPlatformAppIds: appids.filter((appid) =>
              !!normalizePlatform(normalizedTasks.find((task) => task.appid === appid)?.forcePlatform)),
            langs: schemaLanguages,
            schemaParseProgressIds,
            generationId: opts.generationId,
            onProgress: (progress = {}) => {
            const progressAppId = String(progress?.appid || "").trim();
            const fallbackBatchIndex =
              Number.isFinite(Number(progress?.current)) &&
              Number(progress.current) > 0
                ? Math.min(
                    Math.max(Number(progress.current) - 1, 0),
                    Math.max(appids.length - 1, 0),
                  )
                : -1;
            const fallbackBatchAppId =
              fallbackBatchIndex >= 0 ? String(appids[fallbackBatchIndex] || "") : "";
            const task =
              taskByProgressId.get(progressAppId) ||
              taskByProgressId.get(fallbackBatchAppId) ||
              normalizedTasks.find(
                (entry) => String(entry.appid || "") === fallbackBatchAppId,
              ) ||
              null;
            if (!task) return;
            const rawItemName = String(
              progress?.itemName || progress?.name || "",
            ).trim();
            const normalizedTaskName = String(
              task.preferredName ||
                task.__gogName ||
                task.__eaGameName ||
                "",
            ).trim();
            const resolvedItemName =
              !rawItemName ||
              rawItemName === String(progress?.appid || "").trim() ||
              rawItemName === String(task.appid || "").trim()
                ? normalizedTaskName || rawItemName || task.appid
                : rawItemName;
            if (
              resolvedItemName &&
              resolvedItemName !== String(progress?.appid || "").trim() &&
              resolvedItemName !== String(task.appid || "").trim()
            ) {
              task.preferredName = resolvedItemName;
              const currentOverride = taskOverrides.get(task.appid) || {};
              currentOverride.preferredName = resolvedItemName;
              taskOverrides.set(task.appid, currentOverride);
            }
            const progressCurrent =
              Number.isFinite(Number(progress?.current)) &&
              Number(progress.current) > 0
                ? Number(progress.current)
                : batchPositionByLookupId.get(progressAppId) ||
                  batchPositionByLookupId.get(fallbackBatchAppId) ||
                  batchPositionByLookupId.get(String(task.appid || "").trim()) ||
                  0;
            const progressTotal =
              Number.isFinite(Number(progress?.total)) &&
              Number(progress.total) > 0
                ? Number(progress.total)
                : appids.length;
            if (!onTaskProgress) return;
            onTaskProgress(task, task.__taskIndex, {
              ...progress,
              appid: task.appid,
              itemName: resolvedItemName,
              current: progressCurrent,
              total: progressTotal,
            });
          },
          },
        );
        for (const appid of appids) {
          const outcome = batchResult?.generationResults?.get(appid);
          const current = taskOverrides.get(appid) || {};
          if (outcome) {
            current.generationResult = outcome;
            taskOverrides.set(appid, current);
            if (outcome.status !== "achievements-found") continue;
            current.forcePlatform = outcome.platform;
            current.epicIdentity = outcome.epicIdentity || current.epicIdentity;
            const task = normalizedTasks.find((entry) => entry.appid === appid);
            if (task) task.forcePlatform = outcome.platform;
          }
          const generatedStorage = getSchemaStoragePlatform(outcome?.platform || platform);
          const sourceDir = path.join(batchTempRoot, generatedStorage, appid);
          const destDir = path.join(schemaBase, generatedStorage, appid);
          const validation = validateGeneratedSchemaDir(sourceDir);
          if (!validation.ok) {
            if (outcome) {
              current.generationResult = { ...outcome, status: "technical-error", error: validation.message };
            }
            autoConfigLogger.warn("safe-schema:batch-invalid-output", {
              appid,
              platform,
              sourceDir,
              reason: validation.message,
            });
            continue;
          }
          try {
            replaceSchemaDirWithBackup(sourceDir, destDir);
            current.schemaGenerated = true;
            taskOverrides.set(appid, current);
          } catch (error) {
            if (!isEmulatorGeneration(platform)) throw error;
            current.generationResult = { appid, platform: outcome?.platform || platform,
              status: "technical-error", error: String(error.message || error) };
            taskOverrides.set(appid, current);
            autoConfigLogger.error("safe-schema:batch-copy-failed", current.generationResult);
          }
        }
      } finally {
        try {
          fs.rmSync(batchTempRoot, { recursive: true, force: true });
        } catch (err) {
          autoConfigLogger.warn("safe-schema:batch-tmp-clean-failed", {
            batchTempRoot,
            error: err?.message || String(err),
          });
        }
      }
      for (const appid of appids) {
        const current = taskOverrides.get(appid) || {};
        const task = normalizedTasks.find((entry) => entry.appid === appid) || null;
        const launchMetadataLookupIds = resolveTaskLaunchMetadataLookupIds(
          task,
          configVariantIndex,
        );
        const launchMetadata = launchMetadataLookupIds
          .map((id) => batchResult?.launchMetadataByAppId?.get(id))
          .find(Boolean);
        const displayName = launchMetadataLookupIds
          .map((id) => batchResult?.displayNameByAppId?.get(id))
          .find(Boolean);
        if (launchMetadata) {
          current.launchMetadata = launchMetadata;
        }
        if (displayName) {
          current.preferredName = displayName;
          if (task) {
            task.preferredName = displayName;
          }
        }
        taskOverrides.set(appid, current);
      }
    }
    const scanResult = await generateGameConfigs(tmpRoot, outputDir, {
      generationId: opts.generationId,
      bootMode: opts.bootMode,
      sourceContext: opts.sourceContext,
      sourceContexts: opts.sourceContexts,
      winePrefix: opts.winePrefix || opts.wine_prefix,
      onSeedCache,
      schemaLanguages,
      taskOverrides,
      onGenerationProgress: (progress = {}) => {
        const progressAppId = String(progress?.appid || "").trim();
        const task = taskByAppId.get(progressAppId);
        if (!task || !onTaskProgress) return;
        onTaskProgress(task, task.__taskIndex, progress);
      },
    });
    const entries = readGeneratedConfigEntries(outputDir);
    const generated = new Set();
    const results = [];
    for (const task of normalizedTasks) {
      const match = pickGeneratedConfigForTask(entries, task);
      const outcome = scanResult.generationResults?.get(task.appid) || taskOverrides.get(task.appid)?.generationResult;
      const result = outcome && outcome.status !== "achievements-found" ? skippedGenerationResult(outcome) : match
        ? {
            ...match,
            created: true,
            updated: true,
            skipped: false,
          }
        : {
            appid: task.appid,
            platform: normalizePlatform(task.forcePlatform) || "steam",
            created: false,
            updated: false,
            skipped: true,
          };
      if (result.created === true) generated.add(task.appid);
      results.push(result);
      try {
        if (onTaskSettled) {
          onTaskSettled(task, task.__taskIndex, result);
        }
      } catch {}
    }
    autoConfigLogger.info("generate-batch:finish", {
      count: normalizedTasks.length,
      generated: generated.size,
      outputDir,
    });
    return { generated, results };
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (err) {
      autoConfigLogger.warn("generate-batch:tmp-clean-failed", {
        tmpRoot,
        error: err?.message || String(err),
      });
    }
  }
}
async function generateConfigForAppId(appid, outputDir, opts = {}) {
  opts = { ...opts, generationId: opts.generationId || `operation-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}` };
  if (process.platform !== "win32" || opts.sourceContext) opts.sourceContext = require("./platform-source-paths").sourceContextForPath(opts.savePathOverride || opts.appDir, opts);
  const onSeedCache = opts.onSeedCache || null;
  const onGenerationProgress =
    typeof opts.onGenerationProgress === "function"
      ? opts.onGenerationProgress
      : null;
  appid = String(appid);
  if (!/^[0-9a-fA-F]+$/.test(appid)) {
    autoConfigLogger.error("generate-single:invalid-appid", { appid });
    throw new Error(`Invalid appid: ${appid}`);
  }
  autoConfigLogger.info("generate-single:start", { appid, outputDir });
  const desiredPlatform = normalizePlatform(opts.forcePlatform) || null;
  const preflight = getGeneratorBlacklistDecision(appid, desiredPlatform);
  if (preflight.skip) {
    autoConfigLogger.info("generate-single:skip-blacklisted", preflight.result);
    return skippedGenerationResult(preflight.result);
  }
  if (!desiredPlatform || desiredPlatform === "uplay") {
    await waitForUplayMappingReady("generate-config-single");
  }
  if (desiredPlatform === "gog-official") {
    return generateGogOfficialConfigForProduct(appid, outputDir, {
      ...opts,
      onSeedCache,
    });
  }
  if (desiredPlatform === "ubisoft-official") {
    return generateUbisoftOfficialConfigForProduct(appid, outputDir, {
      ...opts,
      onSeedCache,
    });
  }
  if (desiredPlatform === "ea-official") {
    return generateEaOfficialConfigForProduct(appid, outputDir, {
      ...opts,
      onSeedCache,
    });
  }
  const appDir = opts?.appDir || null;
  let preferredName = String(opts.preferredName || "").trim();
  let prefetchedLaunchMetadata = opts.launchMetadata || null;
  const epicIdentity =
    desiredPlatform === "epic" ||
    (!desiredPlatform && /^[0-9a-fA-F]{32}$/.test(appid))
      ? await resolveEpicGameIdentity(appid)
      : null;
  if (epicIdentity) {
    const aliasDecision = getGeneratorBlacklistDecision(appid, desiredPlatform || "epic", {
      explicitPlatform: desiredPlatform, aliases: getEpicIdentityAliases(epicIdentity),
    });
    if (aliasDecision.skip) {
      autoConfigLogger.info("generate-single:skip-blacklisted-alias", aliasDecision.result);
      return skippedGenerationResult(aliasDecision.result);
    }
  }
  let effectivePlatform = desiredPlatform || (epicIdentity ? "epic" : null);
  if (epicIdentity?.title) preferredName = epicIdentity.title;
  if (!preferredName && !isEmulatorGeneration(effectivePlatform)) {
    try {
      preferredName = String(
        (await getGameName(appid, {
          platform: effectivePlatform,
          preferredName: "",
        })) || "",
      ).trim();
    } catch {}
  }
  // Missing names are resolved by the same per-game generation operation;
  // do not launch a second schema process solely to look up the title.
  const tmpRoot = path.join(
    os.tmpdir(),
    `ach_single_root_${appid}_${Date.now()}`,
  );
  const tmpAppDir = path.join(tmpRoot, appid);
  fs.mkdirSync(tmpAppDir, { recursive: true });
  autoConfigLogger.debug("generate-single:tmp-created", {
    appid,
    tmpRoot,
  });
  const deferredConfigEnrichment = new Map();
  const scanResult = await generateGameConfigs(tmpRoot, outputDir, {
    generationId: opts.generationId,
    bootMode: opts.bootMode,
    deferAchievementGroups: true,
    deferredConfigEnrichment,
    sourceContext: opts.sourceContext,
    onSeedCache,
    onGenerationProgress,
    forcePlatform: effectivePlatform,
    epicIdentity,
    emu: opts.emu || null,
    savePathOverride: opts.savePathOverride || null,
    preferredName: preferredName || null,
    launchMetadata: prefetchedLaunchMetadata,
    schemaLanguages: opts.schemaLanguages,
  });
  const outcome = scanResult.generationResults?.get(appid);
  if (outcome?.status === "achievements-found") effectivePlatform = outcome.platform;
  if (outcome && outcome.status !== "achievements-found") {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    return skippedGenerationResult(outcome);
  }
  autoConfigLogger.debug("generate-single:batch-generated", {
    appid,
    tmpRoot,
    outputDir,
  });
  const files = fs
    .readdirSync(outputDir)
    .filter((f) => f.toLowerCase().endsWith(".json"));
  let targetFile = null;
  for (const f of files) {
    try {
      const full = path.join(outputDir, f);
      const data = JSON.parse(fs.readFileSync(full, "utf8"));
      const id = String(
        data?.appid || data?.appId || data?.steamAppId || "",
      ).trim();
      if (id === appid) {
        if (opts.sourceContext && (normalizeSavePath(data.save_path) !== normalizeSavePath(opts.savePathOverride || appDir) ||
          data.wine_prefix !== opts.sourceContext.root)) continue;
        const platform = normalizePlatform(data?.platform) || "steam";
        if (effectivePlatform && platform !== effectivePlatform) {
          continue;
        }
        targetFile = full;
        break;
      }
    } catch (err) {
      autoConfigLogger.warn("generate-single:list-parse-failed", {
        appid,
        file: path.join(outputDir, f),
        error: err?.message || String(err),
      });
    }
  }
  if ((opts.savePathOverride || opts.emu) && targetFile) {
    try {
      const data = JSON.parse(fs.readFileSync(targetFile, "utf8"));
      const before = JSON.stringify(data, null, 2);
      if (opts.savePathOverride) data.save_path = opts.savePathOverride;
      if (opts.emu) data.emu = opts.emu;
      const after = JSON.stringify(data, null, 2);
      if (after !== before) fs.writeFileSync(targetFile, after);
      autoConfigLogger.info("generate-single:override-config", {
        appid,
        targetFile,
        save_path: opts.savePathOverride || data.save_path || null,
        emu: data.emu || null,
      });
    } catch (err) {
      autoConfigLogger.warn("generate-single:override-config-failed", {
        appid,
        targetFile,
        error: err?.message || String(err),
      });
    }
  }
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    autoConfigLogger.debug("generate-single:tmp-cleaned", { appid, tmpRoot });
  } catch (err) {
    autoConfigLogger.warn("generate-single:tmp-clean-failed", {
      appid,
      tmpRoot,
      error: err?.message || String(err),
    });
  }
  if (!targetFile) {
    autoConfigLogger.warn("generate-single:target-missing", {
      appid,
      platform: effectivePlatform || null,
    });
    return {
      appid,
      platform: effectivePlatform || "steam",
      skipped: true,
      pendingSchema: false,
    };
  }
  if (appDir) {
    try {
      const cfg = JSON.parse(fs.readFileSync(targetFile, "utf8"));
      const before = JSON.stringify(cfg, null, 2);
      const fixPath = (p) => {
        if (!p || typeof p !== "string") return p;
        if (p.startsWith(tmpRoot)) {
          const rel = path.relative(tmpRoot, p);
          return path.join(appDir, rel.replace(/^(\d+[\\/])?/, ""));
        }
        return p;
      };
      if (cfg.config_path) cfg.config_path = fixPath(cfg.config_path);
      if (cfg.save_path) cfg.save_path = fixPath(cfg.save_path);
      if (cfg.executable) cfg.executable = fixPath(cfg.executable);
      const after = JSON.stringify(cfg, null, 2);
      if (after !== before) fs.writeFileSync(targetFile, after);
      await maybeSeedAchCache({
        appid,
        configName: cfg.name || path.basename(targetFile, ".json"),
        save_path: cfg.save_path,
        config_path: cfg.config_path,
        platform: cfg.platform,
        onSeedCache,
      });
      autoConfigLogger.info("generate-single:completed", {
        appid,
        targetFile,
        appDir,
      });
    } catch (err) {
      autoConfigLogger.error("generate-single:repath-failed", {
        appid,
        error: err?.message || String(err),
      });
    }
  }
  if (!appDir) {
    try {
      const cfg = JSON.parse(fs.readFileSync(targetFile, "utf8"));
      await maybeSeedAchCache({
        appid,
        configName: cfg.name || path.basename(targetFile, ".json"),
        save_path: cfg.save_path,
        config_path: cfg.config_path,
        platform: cfg.platform,
        onSeedCache,
      });
      autoConfigLogger.info("generate-single:seeded", {
        appid,
        targetFile,
      });
    } catch (err) {
      autoConfigLogger.warn("generate-single:seed-failed", {
        appid,
        error: err?.message || String(err),
      });
    }
  }
  autoConfigLogger.info("generate-single:finish", {
    appid,
    targetFile,
    appDir: appDir || null,
  });
  notifyGeneratedConfigEnrichment(targetFile, {
    ...deferredConfigEnrichment.get(path.resolve(targetFile)),
    created: scanResult.created > 0, regenerated: scanResult.groupGenerationFiles?.length > 0,
    platinum: scanResult.created > 0 || scanResult.groupGenerationFiles?.length > 0,
    bootMode: opts.bootMode, generationId: opts.generationId,
  }, opts);
  try {
    const cfg = JSON.parse(fs.readFileSync(targetFile, "utf8"));
    return {
      appid: String(cfg?.appid || appid),
      name: path.basename(targetFile, ".json"),
      filePath: targetFile,
      platform: normalizePlatform(cfg?.platform) || "steam",
      save_path: cfg?.save_path || "",
      config_path: cfg?.config_path || "",
      created: true,
      updated: true,
      skipped: false,
    };
  } catch (err) {
    autoConfigLogger.warn("generate-single:return-parse-failed", {
      appid,
      targetFile,
      error: err?.message || String(err),
    });
    return {
      appid,
      name: path.basename(targetFile, ".json"),
      filePath: targetFile,
      platform: desiredPlatform || "steam",
      created: true,
      updated: true,
      skipped: false,
    };
  }
}
module.exports = {
  configureGeneratedConfigPlatinum,
  configureGeneratedConfigExecutable,
  isGeneratedConfigEnrichmentPending,
  configureAutoGenerationBlacklist,
  generateGameConfigs,
  generateConfigsForAppIds,
  generateConfigForAppId,
};
