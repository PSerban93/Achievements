const { groupPlatform, integrationPlatform } = require("./config-platform-groups");
// utils/watched-folders.js
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const chokidar = require("chokidar");
const platformSources = require("./platform-source-contexts");
const nemirtingasEpicStats = require("./nemirtingas-epic-stats");
const quiverLauncher = require("./quiver-launcher");
const { createWatchedFileChangeGuard } = require("./watched-file-change-guard");
const achievementLockRuntime = require("./achievement-lock-runtime");
const { createLogger } = require("./logger");
const { generationDetail, getGenerationBlacklistDecision } = require("./emulator-generation-result");
const uplayMappingStore = require("./uplay-mapping-store");
const {
  readJsonWithBackupSync,
  writeJsonAtomic,
  writeJsonAtomicSync,
} = require("./atomic-json-store");
const {
  buildAchievementCacheMetaKey,
  createAchievementCacheMetaStore,
} = require("./achievement-cache-meta-store");
const { normalizePlatform } = require("./config-platform-migrator");
const {
  buildBlacklistConfigKey,
  normalizeAppIdValue,
  normalizeBlacklistConfigKey,
  createBlacklistState,
  getBlacklistMatch,
} = require("./blacklist-identity");
const { parseGpdFile, buildSnapshotFromGpd } = require("./xenia-gpd");
const {
  generateConfigFromGpd,
  updateSchemaFromGpd,
} = require("./xenia-config-generator");
const {
  parseTrophySetDir,
  buildSnapshotFromTrophy,
} = require("./rpcs3-trophy");
const {
  generateConfigFromTrophyDir,
  updateSchemaFromTrophy,
} = require("./rpcs3-config-generator");
const {
  generateConfigFromPs4Dir,
  updateSchemaFromPs4,
  buildSnapshotFromPs4,
  buildSnapshotFromPs4ProgressFile,
} = require("./shadps4-config-generator");
const { generateConfigFromAppcacheBin } = require("./steam-appcache-generator");
const {
  parseKVBinary: parseSteamKv,
  extractUserStats,
  buildSnapshotFromAppcache,
  normalizeAppcacheSchemaEntries,
  enrichSchemaEntriesFromAppcacheSchemaFile,
  pickPreferredUserBin,
  parseUserBinName,
} = require("./steam-appcache");
const SteamOfficialNotifications = require("./steam-official-notifications");
const { steamId64ToAccountId } = require("./steam-local-users");
const { parsePs4TrophySetDir } = require("./shadps4-trophy");
const x360Recomp = require("./x360-recomp-state");
const ps4Recomp = require("./ps4-recomp");
const ps4RecompWatch = require("./ps4-recomp-watch");
const pcPorts = require("./pc-ports");
const fh2Achievements = require("./fh2-achievements");
const ps3Recomp = require("./ps3-recomp");
const ps3RecompWatch = require("./ps3-recomp-watch");
const pcPortsWatch = require("./pc-ports-watch");
const { refreshPcPortSchemaRarity } = require("./pc-ports-rarity");
const recompDiscovery = require("./x360-recomp-discovery");
const recompWatch = require("./x360-recomp-watch");
const { generateConfig: generateRecompConfig, updateProgressConfig: updateRecompProgressConfig, bindProgressConfig: bindRecompProgressConfig } = require("./x360-recomp-config-generator");
const { createProgressDiscovery } = require("./x360-recomp-progress-discovery");
const kytyTrophy = require("./kytyps5-trophy");
const kytyDiscovery = require("./kytyps5-discovery");
const kytyGameSource = require("./kytyps5-game-source");
const { generateConfigFromKytyGame, canReuseGeneratedConfig: canReuseKytyConfig, samePath: sameKytyPath, findGameConfigs: findKytyGameConfigs } = require("./kytyps5-config-generator");
const { refreshKytySchemaRarity } = require("./kytyps5-rarity");
const { sanitizeConfigName } = require("./config-name");
const { resolveAchievementLanguage } = require("./achievement-language");
const {
  normalizeDashboardRefreshRequest,
} = require("./dashboard-refresh");
const {
  schemaHasNativePlatinum,
  shouldSuppressPlatinumNotification,
} = require("./platinum-summary");
const {
  clearLumaPlayReadCache,
  readLumaPlayAchievementsSnapshot,
  scanLumaPlayRegistryEntries,
  startLumaPlayRegistryEventWatcher,
} = require("./lumaplay-registry");
const {
  GAMEPLAY_DB_NAME,
  listGogOfficialGameplayEntries,
  resolveGogGalaxyProductByClientId,
  resolveGogOfficialGameplayDbForConfig,
} = require("./gog-galaxy-local");
const { normalizeProcessNameValue } = require("./process-name-utils");
const {
  RUNE_UPLAY_ACHIEVEMENTS_FILE,
  RUNE_UPLAY_EMU,
  getSafeLocalizedText,
  isRuneUplayConfig,
  loadAchievementsFromSaveFile,
  looksLikeSaveJson,
  resolveSaveFilePath,
  inspectLocalAchievementSource,
  alignUplaySnapshotToConfig,
  getNameIndexFromConfigPath,
  mergeEarnedTimeFromCached,
  readRuneUplayAchievementsCfg,
} = require("./achievement-data");
const {
  buildUbisoftOfficialSnapshot,
  listUbisoftOfficialSpoolEntries,
  readUbisoftSpoolFile,
  resolveUbisoftOfficialSpoolFileForConfig,
  resolveUbisoftSpoolRoots,
} = require("./ubisoft-connect-local");
const {
  EA_VERBOSE_LOG_NAME,
  listEaOfficialAchievementSets,
  resolveEaOfficialLogsRoots,
  resolveEaOfficialVerboseLogForConfig,
} = require("./ea-desktop-local");
const { createConfigDeletionGuard } = require("./config-deletion-guard");
const {
  findMostSpecificContainingRoot,
  normalizeAbsolutePath,
  validateAppIdDirectoryTarget,
} = require("./config-deletion-paths");
const {
  MARKERPATCH_APP_ID,
  MARKERPATCH_CONFIG_NAME,
  detectMarkerPatchRoot,
  ensureMarkerPatchConfig,
  getMarkerPatchGamePath,
  getMarkerPatchStateFile,
  isMarkerPatchConfig,
  normalizePathForComparison: normalizeMarkerPatchPath,
  readMarkerPatchSnapshot,
} = require("./markerpatch");
const {
  MADNESSPATCH_APP_ID,
  MADNESSPATCH_CONFIG_NAME,
  detectMadnessPatchRoot,
  ensureMadnessPatchConfig,
  getMadnessPatchCandidateRoots,
  getMadnessPatchCheckpointRoot,
  getMadnessPatchGamePath,
  isMadnessPatchConfig,
  listMadnessPatchStateFiles,
  normalizePathForComparison: normalizeMadnessPatchPath,
  readMadnessPatchSnapshot,
} = require("./madnesspatch");
const {
  XLIVELESSNESS_PLATFORM,
  detectXLiveLessNessKnownExecutablesAsync,
  detectXLiveLessNessRootAsync,
  ensureXLiveLessNessConfig,
  findXLiveLessNessStorageRoot,
  isXLiveLessNessConfig,
  normalizePathForComparison: normalizeXLiveLessNessPath,
} = require("./xlivelessness");
const {
  FF7_ACHIEVEMENT_APP_ID,
  FF7_ACHIEVEMENT_CONFIG_NAME,
  buildEmptyFf7AchievementSnapshot,
  detectFf7AchievementDatRoot,
  ensureFf7AchievementDatConfig,
  getFf7AchievementGamePath,
  getFf7AchievementStateFile,
  isFf7AchievementDatConfig,
  normalizePathForComparison: normalizeFf7AchievementPath,
  readFf7AchievementSnapshot,
} = require("./ff7-achievement-dat");
const { createAdaptivePathWatcher } = require("./adaptive-path-watcher");
const {
  createTrophyDiscoveryWatchPolicy,
} = require("./trophy-discovery-watch-policy");
const GAMEPLAY_DB_WAL_NAME = `${GAMEPLAY_DB_NAME}-wal`;
const GAMEPLAY_DB_SHM_NAME = `${GAMEPLAY_DB_NAME}-shm`;

const xliveSteamworks = require("./xlive-steamworks");
const localGfwl = require("./local-gfwl-achievements");

const watcherLogger = createLogger("watcher");
const kytySchemaLogger = createLogger("achschema");
function getInvalidAutoAppIdReason(name) {
  const value = String(name || "").trim();
  if (!value) return "empty";
  if (!/^[0-9a-fA-F]+$/.test(value)) return "";
  if (value.length === 1) return "single-character-id";
  if (/^0+$/.test(value)) return "zero-only-id";
  if (/^0{4,}/.test(value)) return "leading-zero-padding";
  return "";
}

function isIgnoredAutoAppId(name) {
  return !!getInvalidAutoAppIdReason(name);
}

function isAppIdName(name) {
  const value = String(name || "").trim();
  return /^[0-9a-fA-F]+$/.test(value) && !isIgnoredAutoAppId(value);
}
const STRICT_ROOT_PROFILES = [
  {
    key: "steam-codex",
    suffix: ["steam", "codex"],
  },
  {
    key: "steam-rld",
    suffix: ["steam", "rld!"],
  },
  {
    key: "steam-rune",
    suffix: ["steam", "rune"],
  },
  {
    key: "onlinefix",
    suffix: ["onlinefix"],
  },
  {
    key: "smart-steam-emu",
    suffix: ["smartsteamemu"],
  },
  {
    key: "skidrow",
    suffix: ["skidrow"],
  },
  {
    key: "empress",
    suffix: ["empress"],
  },
  {
    key: "goldberg-steam",
    suffix: ["goldberg steamemu saves"],
  },
  {
    key: "gse",
    suffix: ["gse saves"],
  },
  {
    key: "universelan",
    suffix: ["universelan"],
    platform: "gog",
    // <root>/<ProductID>/UniverseLANData/Achievements.ini
  },
  {
    key: "goldberg-uplay",
    suffix: ["goldberg uplayemu saves"],
    platform: "uplay",
  },
  {
    key: "r1-uplay",
    suffix: ["r1 uplayemu saves"],
    platform: "uplay",
  },
  {
    key: "anadius-lsx",
    suffix: ["anadius", "lsx emu", "achievement_watcher"],
  },
];
// These roots have dedicated discovery/event handlers. They are strict in the
// sense that their layout identifies one provider, but they must never enter
// the generic strict-root rule where the first child folder is treated as an
// AppID.
const SPECIALIZED_STRICT_ROOT_PROFILES = [
  {
    key: "rune-uplay",
    suffix: ["rune", "ubisoft connect"],
    platform: "uplay",
    // <root>/achievements/<user>/<appid>/achievements.cfg
    watchDepth: 4,
  },
  {
    key: "rune-uplay-achievements",
    suffix: ["rune", "ubisoft connect", "achievements"],
    platform: "uplay",
    // <root>/<user>/<appid>/achievements.cfg
    watchDepth: 3,
  },
  {
    key: "steam-official",
    suffix: ["steam", "appcache", "stats"],
    platform: "steam-official",
    // UserGameStatsSchema/UserGameStats files are stored directly in stats.
    watchDepth: 0,
  },
  {
    key: "nemirtingas-epic",
    suffix: ["nemirtingasepicemu"],
    platform: "epic",
    // <root>/<user>/<appid>; save-file monitoring is attached separately.
    watchDepth: 2,
  },
  {
    key: "nemirtingas-galaxy",
    suffix: ["nemirtingasgalaxyemu"],
    platform: "gog",
    // <root>/<user>/<appid>; save-file monitoring is attached separately.
    watchDepth: 2,
  },
  {
    key: "gog-official",
    suffix: ["gog.com", "galaxy", "applications"],
    platform: "gog-official",
    // <clientId>/Gameplay/<userId>/galaxy-2.0.db
    watchDepth: 3,
  },
  {
    key: "ubisoft-official",
    suffix: ["ubisoft game launcher", "spool"],
    platform: "ubisoft-official",
    // <userId>/<appid>.spool
    watchDepth: 1,
  },
  {
    key: "ea-official",
    suffix: ["electronic arts", "ea desktop", "logs"],
    platform: "ea-official",
    // EADesktopVerbose.log is stored directly in the Logs root.
    watchDepth: 0,
  },
];
function splitPathLower(inputPath) {
  return String(inputPath || "")
    .replace(/[\\/]+/g, path.sep)
    .toLowerCase()
    .split(path.sep)
    .filter(Boolean);
}
function isShadPs4RuntimePath(inputPath) {
  return splitPathLower(inputPath).includes("shadps4");
}
function matchesPathSuffix(pathParts, suffixParts) {
  if (!Array.isArray(pathParts) || !Array.isArray(suffixParts)) return false;
  if (!suffixParts.length || pathParts.length < suffixParts.length)
    return false;
  const offset = pathParts.length - suffixParts.length;
  for (let i = 0; i < suffixParts.length; i += 1) {
    if (pathParts[offset + i] !== suffixParts[i]) return false;
  }
  return true;
}
function getStrictRootProfile(rootPath) {
  const parts = splitPathLower(rootPath);
  for (const profile of STRICT_ROOT_PROFILES) {
    if (matchesPathSuffix(parts, profile.suffix)) {
      return profile;
    }
  }
  return null;
}
function resolveRuneUplayRootInfo(rootPath) {
  const parts = splitPathLower(rootPath);
  const isBaseRoot = matchesPathSuffix(parts, ["rune", "ubisoft connect"]);
  const isAchievementsRoot = matchesPathSuffix(parts, [
    "rune",
    "ubisoft connect",
    "achievements",
  ]);
  if (!isBaseRoot && !isAchievementsRoot) return null;
  const normalizedRoot = path.resolve(rootPath);
  return {
    root: normalizedRoot,
    achievementsRoot: isAchievementsRoot
      ? normalizedRoot
      : path.join(normalizedRoot, "achievements"),
  };
}
async function discoverRuneUplayEntries(rootPath, shouldSkipPath = null) {
  const rootInfo = resolveRuneUplayRootInfo(rootPath);
  if (!rootInfo) return [];
  if (
    typeof shouldSkipPath === "function" &&
    shouldSkipPath(rootInfo.achievementsRoot)
  ) {
    return [];
  }
  let users = [];
  try {
    users = await fsp.readdir(rootInfo.achievementsRoot, {
      withFileTypes: true,
    });
  } catch {
    return [];
  }
  const found = [];
  for (const userEntry of users) {
    if (!userEntry.isDirectory()) continue;
    const userDir = path.join(rootInfo.achievementsRoot, userEntry.name);
    if (typeof shouldSkipPath === "function" && shouldSkipPath(userDir)) {
      continue;
    }
    let appDirs = [];
    try {
      appDirs = await fsp.readdir(userDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const appEntry of appDirs) {
      if (!appEntry.isDirectory() || !/^\d+$/.test(appEntry.name)) continue;
      const appDir = path.join(userDir, appEntry.name);
      if (typeof shouldSkipPath === "function" && shouldSkipPath(appDir)) {
        continue;
      }
      const achievementsFile = path.join(
        appDir,
        RUNE_UPLAY_ACHIEVEMENTS_FILE,
      );
      try {
        if (!fs.statSync(achievementsFile).isFile()) continue;
      } catch {
        continue;
      }
      found.push({
        appid: appEntry.name,
        appDir,
        achievementsFile,
        userId: userEntry.name,
      });
    }
  }
  return found;
}
function parseRuneUplayFileEvent(rootPath, targetPath) {
  const rootInfo = resolveRuneUplayRootInfo(rootPath);
  if (!rootInfo) return null;
  const segments = getRelativeSegmentsFromRoot(
    rootInfo.achievementsRoot,
    targetPath,
  );
  if (
    segments.length !== 3 ||
    !/^\d+$/.test(segments[1]) ||
    String(segments[2]).toLowerCase() !== RUNE_UPLAY_ACHIEVEMENTS_FILE
  ) {
    return null;
  }
  return {
    appid: segments[1],
    appDir: path.dirname(targetPath),
    achievementsFile: targetPath,
    userId: segments[0],
  };
}
function shouldIgnoreRuneUplayPath(rootPath, targetPath) {
  const rootInfo = resolveRuneUplayRootInfo(rootPath);
  if (!rootInfo || rootInfo.root === rootInfo.achievementsRoot) return false;
  // Chokidar may present the watched root with different path casing or a
  // resolved prefix, so do not depend only on `candidatePath !== root` in the
  // caller. Keep both the ancestors leading to `achievements` and the entire
  // achievements subtree; reject sibling trees such as `savegames`.
  if (isPathInsideRoot(targetPath, rootInfo.achievementsRoot)) return false;
  return !isPathInsideRoot(rootInfo.achievementsRoot, targetPath);
}
function getSpecializedStrictRootProfile(rootPath) {
  const parts = splitPathLower(rootPath);
  for (const profile of SPECIALIZED_STRICT_ROOT_PROFILES) {
    if (matchesPathSuffix(parts, profile.suffix)) {
      return profile;
    }
  }
  return null;
}
function getRelativeSegmentsFromRoot(rootPath, targetPath) {
  if (!rootPath || !targetPath) return [];
  let rel = "";
  try {
    rel = path.relative(rootPath, targetPath);
  } catch {
    return [];
  }
  if (!rel || rel === ".") return [];
  if (rel.startsWith("..") || path.isAbsolute(rel)) return [];
  return rel.split(/[\\/]+/).filter(Boolean);
}
function parseStrictRootAppId(rootPath, targetPath) {
  const segments = getRelativeSegmentsFromRoot(rootPath, targetPath);
  if (!segments.length) return null;
  const first = segments[0];
  return isAppIdName(first) ? first : null;
}
function isPathInsideRoot(rootPath, targetPath) {
  if (!rootPath || !targetPath) return false;
  let rel = "";
  try {
    rel = path.relative(rootPath, targetPath);
  } catch {
    return false;
  }
  if (!rel || rel === ".") return true;
  return (
    rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
  );
}
function shouldIgnoreDiscoveredId(id) {
  const value = String(id || "").trim();
  if (!value) return false;
  // SteamID64 (user id), not a game appid
  if (/^7656\d{13}$/.test(value)) return true;
  // Numeric IDs longer than 11 digits are unlikely to be game appids
  if (/^\d{12,}$/.test(value)) return true;
  // Short hex with letters (e.g. 0F74F) is likely noise
  if (value.length < 6 && /[a-f]/i.test(value)) return true;
  return false;
}
async function discoverImmediateAppIdsUnder(
  root,
  yieldIfNeeded,
  shouldSkipPath = null,
) {
  const out = new Map();
  if (typeof shouldSkipPath === "function" && shouldSkipPath(root)) return out;
  let entries = [];
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const candidatePath = path.join(root, ent.name);
    if (typeof shouldSkipPath === "function" && shouldSkipPath(candidatePath)) {
      continue;
    }
    if (!isAppIdName(ent.name)) continue;
    if (shouldIgnoreDiscoveredId(ent.name)) continue;
    out.set(ent.name, candidatePath);
    if (yieldIfNeeded) await yieldIfNeeded();
  }
  return out;
}
function isRpcs3TempFolderName(name) {
  const value = String(name || "").toLowerCase();
  return /(?:\$|\uFF04)temp(?:\$|\uFF04)/.test(value);
}
function coercePath(input) {
  if (!input) return "";
  if (typeof input === "string") return input;
  if (input.path && typeof input.path === "string") return input.path;
  if (input.filePath && typeof input.filePath === "string")
    return input.filePath;
  if (Array.isArray(input.filePaths) && input.filePaths[0])
    return input.filePaths[0];
  try {
    return String(input);
  } catch {
    return "";
  }
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function waitForFileExists(fp, tries = 50, delay = 60) {
  return new Promise((resolve) => {
    const tick = (n) => {
      try {
        if (fs.existsSync(fp)) return resolve(true);
      } catch {}
      if (n <= 0) return resolve(false);
      setTimeout(() => tick(n - 1), delay);
    };
    tick(tries);
  });
}

function resolveXeniaImageId(parsedGpd, achKey) {
  if (!parsedGpd?.achievements?.length) return null;
  const id = Number(achKey);
  if (!Number.isFinite(id)) return null;
  const hit = parsedGpd.achievements.find((a) => a.achievementId === id);
  return hit ? hit.imageId : null;
}

async function waitForXeniaAchievementIcon(
  meta,
  achKey,
  imageId,
  parsedGpd,
  resolveGpdPath,
) {
  if (!meta?.config_path) return false;
  if (imageId === undefined || imageId === null) return false;
  const iconPath = path.join(meta.config_path, "img", `${imageId}.png`);
  if (fs.existsSync(iconPath)) return true;

  const gpdPath =
    typeof resolveGpdPath === "function" ? resolveGpdPath(meta) : "";
  if (!gpdPath || !fs.existsSync(gpdPath)) return false;

  watcherLogger.info("xenia:notify:wait-icon", {
    appid: String(meta?.appid || ""),
    config: meta?.name || null,
    achievement: String(achKey),
    imageId: String(imageId),
    iconPath,
  });

  const maxAttempts = 120;
  const delayMs = 100;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let parsed = null;
    if (attempt === 0 && parsedGpd) {
      parsed = parsedGpd;
    } else {
      try {
        parsed = parseGpdFile(gpdPath);
      } catch {
        parsed = null;
      }
    }
    if (parsed) {
      try {
        updateSchemaFromGpd(meta.config_path, parsed);
      } catch {}
    }
    if (fs.existsSync(iconPath)) {
      watcherLogger.info("xenia:notify:icon-ready", {
        appid: String(meta?.appid || ""),
        config: meta?.name || null,
        achievement: String(achKey),
        imageId: String(imageId),
        attempt: attempt + 1,
      });
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  watcherLogger.warn("xenia:notify:icon-timeout", {
    appid: String(meta?.appid || ""),
    config: meta?.name || null,
    achievement: String(achKey),
    imageId: String(imageId),
    iconPath,
  });
  return false;
}

const WINDOWS_DEFAULT_WATCH_ROOTS = (() => {
  const spec = [
    ["PUBLIC", ["Documents", "Steam", "CODEX"]],
    ["PUBLIC", ["Documents", "Steam", "RUNE"]],
    ["PUBLIC", ["Documents", "OnlineFix"]],
    ["PUBLIC", ["Documents", "EMPRESS"]],
    ["APPDATA", ["Goldberg SteamEmu Saves"]],
    ["APPDATA", ["Goldberg UplayEmu Saves"]],
    ["APPDATA", ["R1 UplayEmu Saves"]],
    ["APPDATA", ["GSE Saves"]],
    ["APPDATA", ["EMPRESS"]],
    ["APPDATA", ["NemirtingasEpicEmu"]],
    ["LOCALAPPDATA", ["anadius", "LSX emu", "achievement_watcher"]],
    ["APPDATA", ["Steam", "CODEX"]],
    ["APPDATA", ["SmartSteamEmu"]],
    ["LOCALAPPDATA", ["SKIDROW"]],
    ["LOCALAPPDATA", ["UniverseLAN"]],
  ];

  return spec
    .map(([envKey, segments]) => {
      const base = process.env[envKey];
      if (!base) return null;
      try {
        return path.join(base, ...segments);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
})();
const DEFAULT_BLOCKED_ROOTS = (() => {
  if (process.platform !== "win32") return [];
  const systemIgnores = [
    "System Volume Information",
    "$Recycle.Bin",
    "$RECYCLE.BIN",
    "Recovery",
    "MSOCache",
  ];
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || "";
  const programFiles = process.env.ProgramFiles || "";
  const programFilesX86 = process.env["ProgramFiles(x86)"] || "";
  const systemDrive = process.env.SystemDrive || "C:";
  const systemPaths = systemIgnores.map((name) => path.join(systemDrive, name));
  return [systemRoot, programFiles, programFilesX86, ...systemPaths].filter(
    Boolean,
  );
})();
const DEFAULT_BLOCKED_SET = new Set(
  DEFAULT_BLOCKED_ROOTS.map((p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  }),
);

module.exports = function makeWatchedFolders({
  app,
  ipcMain,
  BrowserWindow,
  preferencesPath,
  updatePreferences,
  configsDir,
  generateGameConfigs,
  generateConfigForAppId = null,
  generateConfigsForAppIds = null,
  waitForGenerationPrerequisites = null,
  achievementCacheMetaStore = null,
  notifyWarn = (m) => console.warn(m),
  onEarned = null,
  onProgress = null,
  onSeedCache = null, // ( { appid, configName, snapshot } ) => void
  onAutoSelect = null, // (configName) => void
  isConfigActive = null,
  getCachedSnapshot = null,
  requestDashboardRefresh = null,
  onDashboardSummaryInvalidate = null,
  onPlatinumComplete = null,
  onPlatinumStatePersisted = null,
  migrateKytyCaches = null,
  onKytyConfigChanging = null,
  onKytyConfigChanged = null,
  onRecompConfigChanged = null,
  onPs4RecompConfigChanged = null,
  onPcPortConfigChanged = null,
  onPs3RecompConfigChanged = null,
}) {
  let DEFAULT_WATCH_ROOTS = process.platform === "win32" ? WINDOWS_DEFAULT_WATCH_ROOTS : [];
  let DEFAULT_WATCH_SET = new Set(DEFAULT_WATCH_ROOTS.map(p => { try { return fs.realpathSync(p); } catch { return p; } }));
  let quiverInstalls = new Map(), quiverTimer = null, quiverSyncing = false;
  let sourceContexts = [], sourceRefresh = null;
  let platformRootPresence = new Map();
  const sourceAbort = new AbortController();
  function manualWinePrefixes(prefs = readPrefsSafe()) {
    return (Array.isArray(prefs.winePrefixes) ? prefs.winePrefixes : []).filter(value => typeof value === "string" && path.isAbsolute(value));
  }
  async function refreshPlatformRootPresence() {
    if (process.platform === "win32") return;
    const roots = DEFAULT_WATCH_ROOTS;
    const entries = await platformSources.inspectWatchRoots(roots, { signal: sourceAbort.signal });
    if (roots === DEFAULT_WATCH_ROOTS && !sourceAbort.signal.aborted) {
      platformRootPresence = entries;
      DEFAULT_WATCH_SET = new Set(roots.map(root => entries.get(root)?.path || root));
    }
  }
  async function refreshPlatformSources() {
    if (process.platform === "win32") return;
    if (sourceRefresh) return sourceRefresh;
    sourceRefresh = (async () => {
      const prefs = readPrefsSafe(), prefixes = manualWinePrefixes(prefs);
      const legacyPrefix = typeof prefs.prefix === "string" && path.isAbsolute(prefs.prefix) ? prefs.prefix : "";
      const contexts = await platformSources.discoverSourceContexts({ prefixes: legacyPrefix ? [...prefixes, legacyPrefix] : prefixes, signal: sourceAbort.signal });
      sourceAbort.signal.throwIfAborted();
      if (legacyPrefix) {
        const canonical = await fsp.realpath(legacyPrefix).catch(() => "");
        sourceAbort.signal.throwIfAborted();
        if (contexts.some(context => context.root === canonical)) {
          persistPreferencesPatch({ winePrefixes: [...new Set([...prefixes, canonical])], prefix: "" });
          watcherLogger.info("platform:sources:legacy-prefix-migrated", { prefix: canonical });
        }
      }
      sourceContexts = contexts;
      DEFAULT_WATCH_ROOTS = platformSources.sourceWatchRoots(contexts);
      await refreshPlatformRootPresence();
      bootOnboardingDiscoveryCache = { at: 0, candidates: [] };
      watcherLogger.info("platform:sources:discovered", { platform: process.platform, contexts: contexts.length, roots: DEFAULT_WATCH_ROOTS.length });
    })().finally(() => { sourceRefresh = null; });
    return sourceRefresh;
  }
  // --- state ---
  const folderWatchers = new Map();
  const kytyScans = new Map();
  const recompScans = new Map();
  const ps3RecompScans = new Map();
  const ps3RecompRootsByFolder = new Map();
  const ps3RecompRoots = new Set();
  const pcPortScans = new Map();
  let pcPortScanQueue = Promise.resolve();
  let fh2ScanQueue = Promise.resolve();
  const fh2RootsByFolder = new Map();
  const fh2Roots = new Set();
  const pcPortFingerprints = new Map();
  const pcPortRootsByFolder = new Map();
  const pcPortRoots = new Set();
  const ps4RecompRootsByFolder = new Map();
  const ps4RecompRoots = new Set();
  const ps4RecompScans = new Map();
  let ps4RecompScanQueue = Promise.resolve();
  let recompScanQueue = Promise.resolve();
  const recompFingerprints = new Map();
  const recompSourceRoots = new Set();
  const recompSourcesByRoot = new Map();
  const recompProgressDiscovery = createProgressDiscovery({
    documentsPath: app.getPath("documents"), appDataPath: app.getPath("appData"), isBlocked: isPathBlocked,
    isActive: (config) => getWatchedFolders().some((root) => recompDiscovery.inside(root, config.x360_recomp_install_root)),
    onCandidate: bindDiscoveredRecompSource,
    onError: (error, details) => watcherLogger.warn("x360recomp:progress:discovery-error", { ...details, error }),
    onWatching: (details) => watcherLogger.info("x360recomp:progress:discovery-ready", details),
  });
  let recompBindingQueue = Promise.resolve();
  const kytyGameDiscovery = new Map();
  const folderWatcherStartPromises = new Map();
  const knownAppIds = new Set();
  const existingConfigIds = new Set();
  const activeRoots = new Set();
  const configIndex = new Map(); // appid -> Array<meta>
  const ps4NpCommIndex = new Map(); // npcommid -> Array<meta>
  const configPlatformPresence = new Map(); // appid -> Set(platform)
  const configSavePathIndex = new Map(); // appid -> Set(path)
  const pendingSavePathIndex = new Map(); // appid -> Set(path)
  const configDeletionGuard = createConfigDeletionGuard();
  const pausedDeletionRootWatchers = new Map(); // deletion token id -> roots
  const pendingObservedGenerations = new Set(); // appid+platform+normalizedSavePath keys
  const recentObservedGenerationTs = new Map(); // appid+platform+normalizedSavePath -> ts
  const recentObservedGenerationVariantTs = new Map(); // appid+platform -> ts
  const appidSaveWatchers = new Map(); // appid -> Map(configName, watcher)
  const pendingInitialNotify = new Set(); // config names needing one-shot notify after seed
  const missingRoots = new Set(); // watched folders missing on disk
  const xLiveLessNessMetadataFallbackRoots = new Set();
  const pendingSteamOfficial = new Map(); // appid -> { statsDir, firstSeen }
  let missingRootTimer = null;
  let blockedFoldersCache = null;
  const persistPreferences =
    typeof updatePreferences === "function" ? updatePreferences : null;
  const justUnblocked = new Set(); // legacy/global AppID-wide unblock suppression
  const justUnblockedConfigs = new Set(); // exact config names recently unblocked
  const platinumNotified = new Set();
  const platinumNotifiedByApp = new Set();
  const tenokeIds = new Set();
  const persistedTenoke = new Set();
  const seededInitialConfigs = new Set();
  const initialNotifyPromotedConfigs = new Set();
  const tenokeRelinkedConfigs = new Set();
  const pendingAutoSelect = new Set();
  const autoSelectTimers = new Map();
  const suppressAutoSelect = new Set(); // appids temporarily blocked from auto-select (e.g., just unblocked)
  const suppressAutoSelectByConfig = new Set(); // config names temporarily blocked
  const lastAutoSelectTs = new Map(); // config name -> ts of last emit (throttle)
  const autoSelectEmitted = new Set(); // configs that already emitted auto-select to avoid duplicate emits
  const deferredSeedQueue = []; // config names queued for deferred initial seed
  const deferredSeedByConfig = new Map(); // configName -> task
  const deferredSeedPendingConfigs = new Set(); // config names waiting for deferred seed
  const deferredSeedActiveConfigs = new Set(); // config names currently seeding
  const steamOfficialSeedOnlyLogged = new Set(); // stats dirs logged once for root-only mode
  const strictRootSeedOnlyLogged = new Set(); // strict roots logged once for root-only mode
  const RECENT_OBSERVED_GENERATION_TTL_MS = 8000;
  let deferredSeedPumpTimer = null;
  let deferredSeedPumpRunning = false;
  let deferredSeedOverlayGateDone = false;
  let deferredSeedOverlayHiddenSeenAt = 0;
  let deferredSeedOverlayWaitStartedAt = 0;
  let deferredSeedOverlayWaitWarned = false;

  function buildScopedRuntimeKey({
    appid = "",
    platform = "",
    configName = "",
    source = "",
  } = {}) {
    const normalizedAppId = normalizeAppIdValue(appid) || String(appid || "").trim().toLowerCase();
    const normalizedPlatform = normalizePlatform(platform) || "unknown";
    const rawConfigName = String(configName || "").trim();
    const normalizeCase = value => process.platform === "win32" ? value.toLowerCase() : value;
    const normalizedConfigName = rawConfigName
      ? normalizeCase(sanitizeConfigName(rawConfigName) || rawConfigName)
      : "unknown";
    const normalizedSource = source
      ? normalizeCase(normalizeObservedPath(String(source), normalizedAppId))
      : "";
    return [
      normalizedAppId || "unknown",
      normalizedPlatform,
      normalizedConfigName,
      normalizedSource,
    ].join("::");
  }

  function resetPlatinumState(options = {}) {
    const rawConfigName = String(options?.configName || "").trim();
    const configName = rawConfigName ? sanitizeConfigName(rawConfigName) : "";
    const appid = String(options?.appid || "").trim();
    const platform = normalizePlatform(options?.platform) || null;
    const identityKey = buildScopedRuntimeKey({
      appid,
      platform,
      configName,
    });
    const removedConfig = configName
      ? platinumNotified.delete(configName)
      : false;
    const removedApp = appid
      ? platinumNotifiedByApp.delete(identityKey)
      : false;
    if (
      configName &&
      typeof appidSaveWatchers !== "undefined" &&
      typeof appidSaveWatchers?.values === "function"
    ) {
      for (const bucket of appidSaveWatchers.values()) {
        if (typeof bucket?.values !== "function") continue;
        for (const watcher of bucket.values()) {
          const watcherName = String(watcher?.meta?.name || "").trim();
          if (!watcherName || sanitizeConfigName(watcherName) !== configName) {
            continue;
          }
          watcher.meta.platinum = false;
        }
      }
    }
    watcherLogger.info("platinum-state:reset", {
      config: configName || null,
      appid: appid || null,
      platform,
      identityKey: appid ? identityKey : null,
      removedConfig,
      removedApp,
    });
    return { removedConfig, removedApp };
  }

  const cacheMetaPath = (() => {
    try {
      if (app && typeof app.getPath === "function") {
        const dir = app.getPath("userData");
        if (dir) return path.join(dir, "ach_cache_meta.json");
      }
    } catch {}
    if (preferencesPath) {
      try {
        return path.join(path.dirname(preferencesPath), "ach_cache_meta.json");
      } catch {}
    }
    if (configsDir) {
      try {
        return path.join(path.dirname(configsDir), "ach_cache_meta.json");
      } catch {}
    }
    return "";
  })();
  const ownsCacheMetaStore = !achievementCacheMetaStore;
  const cacheMetaStore =
    achievementCacheMetaStore ||
    createAchievementCacheMetaStore({
      filePath: cacheMetaPath,
      saveDelayMs: 500,
    });

  function loadCacheMetaOnce() {
    cacheMetaStore.loadOnce();
  }

  function cancelAutoSelectForMeta(meta) {
    if (!meta?.name) return;
    pendingAutoSelect.delete(meta.name);
    autoSelectEmitted.delete(meta.name);
    suppressAutoSelectByConfig.add(meta.name);
    const timer = autoSelectTimers.get(meta.name);
    if (timer) {
      clearTimeout(timer);
      autoSelectTimers.delete(meta.name);
    }
  }

  function cancelAutoSelectForApp(appid, platform = null) {
    const normalizedPlatform = platform ? normalizePlatform(platform) : null;
    const metas = getConfigMetas(appid);
    for (const meta of metas) {
      if (
        normalizedPlatform &&
        groupPlatform(meta?.platform) !== groupPlatform(normalizedPlatform)
      ) {
        continue;
      }
      cancelAutoSelectForMeta(meta);
    }
  }

  function isRecentlyUnblocked(appid, meta = null) {
    return (
      justUnblocked.has(String(appid || "")) ||
      (!!meta?.name && justUnblockedConfigs.has(meta.name))
    );
  }

  function isAutoSelectSuppressedForMeta(appid, meta = null) {
    return (
      suppressAutoSelect.has(String(appid || "")) ||
      (!!meta?.name && suppressAutoSelectByConfig.has(meta.name))
    );
  }

  function releaseUnblockSuppression(appid, meta = null) {
    const appidKey = String(appid || "");
    if (appidKey) {
      suppressAutoSelect.delete(appidKey);
      justUnblocked.delete(appidKey);
    }
    if (meta?.name) {
      suppressAutoSelectByConfig.delete(meta.name);
      justUnblockedConfigs.delete(meta.name);
    }
  }

  function getConfigMetas(appid) {
    const rawKey = String(appid || "");
    const direct = configIndex.get(rawKey);
    if (Array.isArray(direct)) return direct;
    const normalizedKey = normalizeAppIdValue(rawKey);
    if (!normalizedKey) return [];
    const matches = [];
    for (const [indexedAppId, metas] of configIndex.entries()) {
      if (normalizeAppIdValue(indexedAppId) !== normalizedKey) continue;
      if (Array.isArray(metas)) matches.push(...metas);
    }
    return matches;
  }

  function getPs4ConfigMetasByNpCommId(npcommid) {
    const key = String(npcommid || "")
      .trim()
      .toLowerCase();
    if (!key) return [];
    const list = ps4NpCommIndex.get(key);
    return Array.isArray(list) ? list : [];
  }

  function getPrimaryConfigMeta(appid) {
    const metas = getConfigMetas(appid);
    return metas.length ? metas[0] : null;
  }

  function getMetaNormalizedSavePath(meta) {
    if (!meta) return "";
    return (
      String(meta?.normalizedSavePath || "") ||
      normalizeObservedPath(
        meta?.save_path || meta?.config_path || "",
        String(meta?.appid || ""),
      )
    );
  }

  function findConfigMetaForGeneration(
    appid,
    platform = null,
    normalizedSavePath = "",
  ) {
    const metas = getConfigMetas(appid);
    if (!metas.length) return null;
    const desiredPlatform = normalizePlatform(platform) || null;
    const normalizedPath = String(normalizedSavePath || "");
    let candidates = desiredPlatform
      ? metas.filter(
          (meta) =>
            (groupPlatform(meta?.platform) || "steam") === groupPlatform(desiredPlatform),
        )
      : metas.slice();
    if (!candidates.length && !desiredPlatform) candidates = metas.slice();
    if (normalizedPath) {
      const exact = candidates.find(
        (meta) => getMetaNormalizedSavePath(meta) === normalizedPath,
      );
      if (exact) return exact;
    }
    return candidates[0] || null;
  }

  function buildInitialSeedCandidatesForMeta(meta, rootDir = "") {
    const id = String(meta?.appid || "").trim();
    const normalizedRootDir = String(rootDir || "");
    return Array.from(
      new Set(
        [
          ...getSaveWatchTargets(meta),
          meta?.gog_gameplay_db ||
            path.join(meta?.save_path || "", GAMEPLAY_DB_NAME),
          normalizedRootDir
            ? path.join(normalizedRootDir, "achievements.json")
            : null,
          meta?.save_path
            ? path.join(meta.save_path, "achievements.json")
            : null,
          meta?.save_path
            ? path.join(meta.save_path, id, "achievements.json")
            : null,
          meta?.save_path
            ? path.join(
                meta.save_path,
                "steam_settings",
                id,
                "achievements.json",
              )
            : null,
          meta?.save_path
            ? path.join(meta.save_path, "remote", id, "achievements.json")
            : null,
          normalizedRootDir
            ? path.join(normalizedRootDir, "achievements.ini")
            : null,
          normalizedRootDir ? path.join(normalizedRootDir, "stats.ini") : null,
          normalizedRootDir
            ? path.join(normalizedRootDir, "Stats", "achievements.ini")
            : null,
          normalizedRootDir
            ? path.join(normalizedRootDir, "Stats", "stats.ini")
            : null,
          normalizedRootDir ? path.join(normalizedRootDir, "stats.bin") : null,
          meta?.save_path
            ? path.join(meta.save_path, "achievements.ini")
            : null,
          meta?.save_path ? path.join(meta.save_path, "stats.ini") : null,
          meta?.save_path
            ? path.join(meta.save_path, "Stats", "achievements.ini")
            : null,
          meta?.save_path
            ? path.join(meta.save_path, "Stats", "stats.ini")
            : null,
          meta?.save_path ? path.join(meta.save_path, "stats.bin") : null,
        ].filter(Boolean),
      ),
    );
  }

  function promoteInitialNotifyForMeta(appid, meta, candidates, context = {}) {
    if (!meta?.name) return false;
    if (bootMode) return false;
    const existingCandidates = (
      Array.isArray(candidates) ? candidates : []
    ).filter((candidate) => candidate && fs.existsSync(candidate));
    if (!existingCandidates.length) return false;
    if (initialNotifyPromotedConfigs.has(meta.name)) return false;
    initialNotifyPromotedConfigs.add(meta.name);
    watcherLogger.info("seed:promote-initial-notify", {
      appid: String(appid || meta?.appid || ""),
      config: meta.name,
      reason: context.reason || "post-create",
      rootPath: context.rootPath || meta?.save_path || null,
      platform: normalizePlatform(meta?.platform) || null,
    });
    runInitialSeedForMeta(
      String(appid || meta?.appid || ""),
      meta,
      existingCandidates,
      {
        suppressInitialNotify: false,
      },
    );
    return true;
  }

  function seedLumaPlaySnapshot(appid, meta, initialFlag = true, opts = {}) {
    const id = String(appid || meta?.appid || "");
    const configName = meta?.name || id;
    const bootLikeSeed = bootMode || opts.bornInBoot === true;
    const suppressInitialNotify =
      opts.suppressInitialNotify === true || bootLikeSeed;
    const snapKey = makeSnapshotKey(meta, id);

    let cached = null;
    if (typeof getCachedSnapshot === "function") {
      try {
        cached = getCachedSnapshot(configName, meta?.platform || null, {
          savePath: meta?.save_path || null,
          appid: id,
        });
      } catch {}
    }
    const cachedSnapshot =
      cached && typeof cached === "object" && !Array.isArray(cached)
        ? cached
        : null;
    const lastKnownSnapshot =
      lastSnapshot.get(snapKey) &&
      typeof lastSnapshot.get(snapKey) === "object" &&
      !Array.isArray(lastSnapshot.get(snapKey))
        ? lastSnapshot.get(snapKey)
        : null;
    const baselineSnapshot = cachedSnapshot || lastKnownSnapshot || null;
    const previousSnapshot = baselineSnapshot || {};

    const parsed = readLumaPlayAchievementsSnapshot({
      appid: String(meta?.appid || id || ""),
      configPath: meta?.config_path || "",
      preferredUser: meta?.lumaplay_user || "",
      preferredKeyPath: meta?.lumaplay_key_path || meta?.lumaplayKeyPath || "",
      previousSnapshot,
      readCache: opts.lumaPlayReadCache || null,
    });

    const parsedSnapshot =
      parsed?.snapshot &&
      typeof parsed.snapshot === "object" &&
      !Array.isArray(parsed.snapshot)
        ? parsed.snapshot
        : {};
    const baselineCount = Object.keys(baselineSnapshot || {}).length;
    const parsedCount = Object.keys(parsedSnapshot).length;
    const useBaselineSnapshot =
      baselineSnapshot &&
      (parsed?.found !== true || (parsedCount === 0 && baselineCount > 0));
    const snapshot = useBaselineSnapshot
      ? baselineSnapshot
      : parsed?.found === true
        ? parsedSnapshot
        : null;

    if (snapshot && typeof snapshot === "object") {
      lastSnapshot.set(snapKey, snapshot);
    } else if (baselineSnapshot) {
      lastSnapshot.set(snapKey, baselineSnapshot);
    }

    if (parsed?.user && parsed.user !== meta?.lumaplay_user) {
      meta.lumaplay_user = parsed.user;
    }
    if (parsed?.keyPath && parsed.keyPath !== meta?.lumaplay_key_path) {
      meta.lumaplay_key_path = parsed.keyPath;
    }

    if (initialFlag) {
      seededInitialConfigs.add(configName);
    }

    if (snapshot && typeof onSeedCache === "function") {
      try {
        const hasSnapshotEntries = Object.keys(snapshot || {}).length > 0;
        const skipBootSeed =
          useBaselineSnapshot ||
          !hasSnapshotEntries ||
          isBootSnapshotIdentical(meta, id, snapshot, {
            bootLike: bootLikeSeed,
          });
        if (!skipBootSeed) {
          onSeedCache({
            appid: id,
            configName,
            platform: meta?.platform || null,
            savePath: meta?.save_path || null,
            snapshot,
          });
        } else {
          watcherLogger.info("seed:cache-skip-identical", {
            appid: id,
            config: configName,
            file:
              parsed?.keyPath ||
              meta?.lumaplay_key_path ||
              meta?.save_path ||
              null,
            bootMode,
          });
        }
      } catch {}
    }

    if (initialFlag && !suppressInitialNotify) {
      pendingInitialNotify.add(configName);
      watcherLogger.info("seed:pending-notify-set", {
        appid: id,
        config: configName,
        file:
          parsed?.keyPath || meta?.lumaplay_key_path || meta?.save_path || null,
        bootMode,
      });
    } else if (initialFlag) {
      watcherLogger.info("seed:pending-notify-skip", {
        appid: id,
        config: configName,
        file:
          parsed?.keyPath || meta?.lumaplay_key_path || meta?.save_path || null,
        bootMode,
      });
    }

    return !!snapshot;
  }

  async function autoSelectConfig(meta) {
    if (bootMode) {
      watcherLogger.info("auto-select:skip-boot", {
        config: meta?.name,
        appid: meta?.appid || null,
      });
      return;
    }
    const name = meta?.name;
    if (!name) return;
    const appidKey =
      normalizeAppIdValue(meta?.appid) || String(meta?.appid || "");
    if (
      appidKey &&
      configDeletionGuard.isSuppressed(appidKey, {
        platform: meta?.platform,
        configName: name,
      })
    ) {
      watcherLogger.info("auto-select:skip-config-deleting", {
        config: name,
        appid: appidKey,
      });
      return;
    }
    if (appidKey && suppressAutoSelect.has(appidKey)) {
      watcherLogger.info("auto-select:skip-suppressed-app", {
        config: name,
        appid: appidKey,
      });
      return;
    }
    if (suppressAutoSelectByConfig.has(name)) {
      watcherLogger.info("auto-select:skip-suppressed-config", {
        config: name,
      });
      return;
    }
    if (autoSelectEmitted.has(name)) {
      watcherLogger.info("auto-select:skip-already-emitted", { config: name });
      return;
    }
    const now = Date.now();
    const last = lastAutoSelectTs.get(name) || 0;
    if (now - last < 1200) return; // throttle duplicate emits
    if (isConfigActive?.(name)) {
      pendingAutoSelect.delete(name);
      autoSelectEmitted.delete(name);
      watcherLogger.info("auto-select:skip-active", { config: name });
      return;
    }
    const cfgPath =
      configsDir && name ? path.join(configsDir, `${name}.json`) : null;
    if (cfgPath) await waitForFileExists(cfgPath);
    if (!cfgPath || !fs.existsSync(cfgPath)) {
      watcherLogger.warn("auto-select:config-missing", {
        config: name,
        cfgPath,
      });
      return;
    }
    watcherLogger.info("auto-select:emit", { config: name, cfgPath });
    lastAutoSelectTs.set(name, Date.now());
    pendingAutoSelect.add(name);
    autoSelectEmitted.add(name);
    try {
      broadcastAll("auto-select-config", name);
    } catch {}
    try {
      if (typeof onAutoSelect === "function") onAutoSelect(name);
    } catch {}
    // Allow re-emit later if UI did not pick it up yet
    setTimeout(() => {
      if (pendingAutoSelect.has(name) && !isConfigActive?.(name)) {
        autoSelectEmitted.delete(name);
        pendingAutoSelect.delete(name);
      }
    }, 1400);
  }

  function enqueueAutoSelect(meta) {
    if (!meta || !meta.name) return;
    const name = meta.name;
    if (autoSelectTimers.has(name)) {
      watcherLogger.info("auto-select:enqueue-skip-timer", { config: name });
      return;
    }
    const appidKey =
      normalizeAppIdValue(meta.appid) || String(meta.appid || "");
    if (
      appidKey &&
      configDeletionGuard.isSuppressed(appidKey, {
        platform: meta?.platform,
        configName: name,
      })
    ) {
      watcherLogger.info("auto-select:enqueue-skip-config-deleting", {
        config: name,
        appid: appidKey,
      });
      return;
    }
    if (appidKey && suppressAutoSelect.has(appidKey)) {
      watcherLogger.info("auto-select:enqueue-skip-suppressed-app", {
        config: name,
        appid: appidKey,
      });
      return;
    }
    if (suppressAutoSelectByConfig.has(name)) {
      watcherLogger.info("auto-select:enqueue-skip-suppressed-config", {
        config: name,
      });
      return;
    }
    if (autoSelectEmitted.has(name)) {
      watcherLogger.info("auto-select:enqueue-skip-already-emitted", {
        config: name,
      });
      return;
    }
    if (pendingAutoSelect.has(name)) {
      watcherLogger.info("auto-select:enqueue-skip-pending", { config: name });
      return;
    }
    pendingAutoSelect.add(name);

    const maxAttempts = 6;
    const delayMs = 400;
    let attempts = 0;

    const attempt = async () => {
      if (bootMode) return;
      if (isConfigActive?.(name)) {
        pendingAutoSelect.delete(name);
        autoSelectEmitted.delete(name);
        autoSelectTimers.delete(name);
        return;
      }
      const cfgPath =
        configsDir && name ? path.join(configsDir, `${name}.json`) : null;
      const schemaPath = resolveAchievementsSchemaPath(meta);
      const ready =
        cfgPath &&
        fs.existsSync(cfgPath) &&
        schemaPath &&
        fs.existsSync(schemaPath);
      watcherLogger.info("auto-select:attempt", {
        config: name,
        appid: String(meta.appid || ""),
        attempt: attempts + 1,
        ready,
        cfgPath,
        cfgExists: cfgPath ? fs.existsSync(cfgPath) : false,
        schemaPath,
        schemaExists: schemaPath ? fs.existsSync(schemaPath) : false,
      });
      if (ready) {
        await autoSelectConfig(meta);
      }
      attempts += 1;
      if (isConfigActive?.(name)) {
        pendingAutoSelect.delete(name);
        autoSelectEmitted.delete(name);
        autoSelectTimers.delete(name);
        return;
      }
      if (attempts < maxAttempts) {
        const t = setTimeout(attempt, delayMs);
        autoSelectTimers.set(name, t);
      } else {
        autoSelectTimers.delete(name);
        autoSelectEmitted.delete(name);
        pendingAutoSelect.delete(name);
        watcherLogger.info("auto-select:give-up", {
          config: name,
          appid: String(meta.appid || ""),
        });
      }
    };

    const t = setTimeout(attempt, 0);
    autoSelectTimers.set(name, t);
  }

  function normalizePathForMetaMatch(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    try {
      return process.platform === "win32" ? path.normalize(raw).toLowerCase() : path.normalize(raw);
    } catch {
      return process.platform === "win32" ? raw.toLowerCase() : raw;
    }
  }

  function scoreMetaForPath(meta, filePath) {
    const normalizedFilePath = normalizePathForMetaMatch(filePath);
    if (!meta || !normalizedFilePath) return 0;
    let bestScore = 0;

    const updateBest = (candidatePath, exactScore, parentScore) => {
      const normalizedCandidate = normalizePathForMetaMatch(candidatePath);
      if (!normalizedCandidate) return;
      if (normalizedFilePath === normalizedCandidate) {
        bestScore = Math.max(
          bestScore,
          exactScore + normalizedCandidate.length,
        );
        return;
      }
      if (normalizedFilePath.startsWith(`${normalizedCandidate}${path.sep}`)) {
        bestScore = Math.max(
          bestScore,
          parentScore + normalizedCandidate.length,
        );
      }
    };

    for (const target of getSaveWatchTargets(meta)) {
      updateBest(target, 100000, 80000);
    }
    updateBest(meta?.save_path || "", 70000, 60000);
    updateBest(meta?.config_path || "", 50000, 40000);

    return bestScore;
  }

  function pickMetaForPath(appid, filePath, platform = null) {
    const desiredPlatform = normalizePlatform(platform) || null;
    const allMetas = getConfigMetas(appid);
    const metas = desiredPlatform
      ? allMetas.filter(
          (meta) =>
            (groupPlatform(meta?.platform) || "steam") === groupPlatform(desiredPlatform),
        )
      : allMetas;
    if (!metas.length) return null;
    if (!filePath) return metas[0];

    let bestMeta = null;
    let bestScore = 0;
    for (const meta of metas) {
      const score = scoreMetaForPath(meta, filePath);
      if (score > bestScore) {
        bestScore = score;
        bestMeta = meta;
      }
    }
    return bestMeta || metas[0];
  }

  function pickExistingSeedTargetForMeta(meta, candidates) {
    const list = Array.isArray(candidates) ? candidates.filter(Boolean) : [];
    if (!list.length) return "";
    if (usesGenericJsonSave(meta) && meta?.save_path) {
      const preferred = resolveSaveFilePath(meta.save_path, meta.appid);
      if (list.some((candidate) => normalizePathForMetaMatch(candidate) === normalizePathForMetaMatch(preferred)) &&
          looksLikeSaveJson(readJsonSafe(preferred))) return preferred;
    }
    const isXenia = isXeniaMeta(meta);
    const appid = String(meta?.appid || "").trim();

    let bestTarget = "";
    let bestScore = 0;
    for (const candidate of list) {
      if (!acceptLocalProgressSource(meta, candidate, "initial-notify-target")) continue;
      let stat = null;
      try {
        stat = fs.statSync(candidate);
      } catch {
        continue;
      }
      if (!stat?.isFile?.()) continue;
      if (usesGenericJsonSave(meta) && path.basename(candidate).toLowerCase() === "achievements.json" &&
          !looksLikeSaveJson(readJsonSafe(candidate))) continue;
      if (isXenia && !isExpectedXeniaGpdFile(meta, appid, candidate)) {
        continue;
      }

      const score = scoreMetaForPath(meta, candidate);
      if (score > bestScore) {
        bestScore = score;
        bestTarget = candidate;
      }
    }

    return bestScore > 0 ? bestTarget : "";
  }

  function ensureWatcherBucket(appid) {
    const key = String(appid);
    if (!appidSaveWatchers.has(key)) {
      appidSaveWatchers.set(key, new Map());
    }
    return appidSaveWatchers.get(key);
  }

  function markPlatformVariant(appid, platform) {
    const key = String(appid);
    if (!configPlatformPresence.has(key)) {
      configPlatformPresence.set(key, new Set());
    }
    const normalized = normalizePlatform(platform) || "steam";
    configPlatformPresence.get(key).add(normalized);
  }

  function hasPlatformVariant(appid, platform) {
    const set = configPlatformPresence.get(String(appid));
    if (!set) return false;
    const normalized = normalizePlatform(platform) || "steam";
    return set.has(normalized) || [...set].some(value => groupPlatform(value) === normalized);
  }
  function hasPlatformVariantAtSource(appid, platform, sourcePath) {
    if (process.platform === "win32") return hasPlatformVariant(appid, platform);
    const normalized = normalizePlatform(platform) || "steam";
    return getConfigMetas(appid).some(meta => groupPlatform(meta.platform) === groupPlatform(normalized) &&
      normalizePathForMetaMatch(meta.save_path) === normalizePathForMetaMatch(sourcePath));
  }

  function determineAlternatePlatform(appid) {
    const id = String(appid || "").trim();
    if (!id) return null;

    // If we already have a Uplay config but we just discovered a classic
    // Steam-style save path, generate the Steam variant too.
    if (hasPlatformVariant(id, "uplay") && !hasPlatformVariant(id, "steam")) {
      return "steam";
    }

    // If we already have a Steam official config but we just discovered a new
    // (non-official) save path, generate the classic Steam variant too.
    if (
      hasPlatformVariant(id, "steam-official") &&
      !hasPlatformVariant(id, "steam")
    ) {
      return "steam";
    }

    if (
      /^[0-9a-fA-F]{32}$/.test(id) &&
      hasPlatformVariant(id, "epic-official") &&
      !hasPlatformVariant(id, "epic")
    ) {
      return "epic";
    }

    return null;
  }

  function normalizeObservedGenerationPath(dir) {
    if (!dir) return "";
    const normalized = normalizePrefPath(dir).replace(/[\\/]+/g, path.sep);
    return process.platform === "win32" ? normalized.toLowerCase() : normalized;
  }

  function buildObservedGenerationKey(appid, platform, normalizedSavePath) {
    const id = String(appid || "").trim();
    const normalizedPath = normalizeObservedGenerationPath(normalizedSavePath);
    if (!id || !normalizedPath) return "";
    const normalizedPlatform = normalizePlatform(platform) || "auto";
    return `${id}::${normalizedPlatform}::${normalizedPath}`;
  }

  function buildObservedGenerationVariantKey(appid, platform) {
    const id = String(appid || "").trim();
    if (!id) return "";
    const normalizedPlatform = normalizePlatform(platform) || "auto";
    return `${id}::${normalizedPlatform}`;
  }

  function pruneRecentObservedGeneration(now = Date.now()) {
    for (const [key, ts] of recentObservedGenerationTs.entries()) {
      if (now - Number(ts || 0) >= RECENT_OBSERVED_GENERATION_TTL_MS) {
        recentObservedGenerationTs.delete(key);
      }
    }
    for (const [key, ts] of recentObservedGenerationVariantTs.entries()) {
      if (now - Number(ts || 0) >= RECENT_OBSERVED_GENERATION_TTL_MS) {
        recentObservedGenerationVariantTs.delete(key);
      }
    }
  }

  function isObservedGenerationPending(appid, platform, normalizedSavePath) {
    const key = buildObservedGenerationKey(appid, platform, normalizedSavePath);
    return key ? pendingObservedGenerations.has(key) : false;
  }

  function wasObservedGenerationRecent(appid, platform, normalizedSavePath) {
    const key = buildObservedGenerationKey(appid, platform, normalizedSavePath);
    if (!key) return false;
    const now = Date.now();
    pruneRecentObservedGeneration(now);
    const ts = Number(recentObservedGenerationTs.get(key) || 0);
    return ts > 0 && now - ts < RECENT_OBSERVED_GENERATION_TTL_MS;
  }

  function wasObservedGenerationVariantRecent(appid, platform) {
    const key = buildObservedGenerationVariantKey(appid, platform);
    if (!key) return false;
    const now = Date.now();
    pruneRecentObservedGeneration(now);
    const ts = Number(recentObservedGenerationVariantTs.get(key) || 0);
    return ts > 0 && now - ts < RECENT_OBSERVED_GENERATION_TTL_MS;
  }

  function markObservedGenerationPending(appid, platform, normalizedSavePath) {
    const key = buildObservedGenerationKey(appid, platform, normalizedSavePath);
    if (key) pendingObservedGenerations.add(key);
  }

  function clearObservedGenerationPending(appid, platform, normalizedSavePath) {
    const key = buildObservedGenerationKey(appid, platform, normalizedSavePath);
    if (key) pendingObservedGenerations.delete(key);
  }

  function markObservedGenerationRecent(appid, platform, normalizedSavePath) {
    const key = buildObservedGenerationKey(appid, platform, normalizedSavePath);
    if (!key) return;
    recentObservedGenerationTs.set(key, Date.now());
    pruneRecentObservedGeneration();
  }

  function markObservedGenerationVariantRecent(appid, platform) {
    const key = buildObservedGenerationVariantKey(appid, platform);
    if (!key) return;
    recentObservedGenerationVariantTs.set(key, Date.now());
    pruneRecentObservedGeneration();
  }

  const rescanInProgress = { value: false };
  const normalize = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  function getStrictRootEventModeInfo(meta) {
    if (!meta?.save_path) return null;
    if (
      isSteamOfficialMeta(meta) ||
      isUbisoftOfficialMeta(meta) ||
      isXeniaMeta(meta) ||
      isRpcs3Meta(meta) ||
      isPs4Meta(meta)
    ) {
      return null;
    }
    const appid = String(meta?.appid || "")
      .trim()
      .toLowerCase();
    if (!appid) return null;
    let savePath = "";
    try {
      savePath = normalize(meta.save_path);
    } catch {
      savePath = "";
    }
    if (!savePath) return null;
    const roots = getWatchedFolders();
    let best = null;
    for (const rootPath of roots) {
      const root = normalizeRoot(coercePath(rootPath));
      const profile = getStrictRootProfile(root);
      if (!profile) continue;
      if (!isPathInsideRoot(root, savePath)) continue;
      if (!best || root.length > best.root.length) {
        best = { root, profile };
      }
    }
    if (!best) return null;
    const strictAppId = parseStrictRootAppId(best.root, savePath);
    if (strictAppId && strictAppId.toLowerCase() !== appid) {
      return null;
    }
    return best;
  }

  const BOOT_GEN_CONCURRENCY = 5;
  const BOOT_GEN_SLICE_MS = 50;
  const BOOT_SCAN_CONCURRENCY = 20;
  const BOOT_SCAN_SLICE_MS = 50;
  const BOOT_INDEX_CONCURRENCY = 20;
  const BOOT_INDEX_SLICE_MS = 15;
  const BOOT_ATTACH_BATCH = 10;
  const BOOT_ATTACH_DELAY_MS = 250;
  const BOOT_ATTACH_SLICE_MS = 5;
  const BOOT_ATTACH_ITEM_DELAY_MS = 250;
  const STRICT_ROOT_ATTACH_ITEM_DELAY_MS = 150;
  // Keep the existing watcher topology, but yield according to the actual
  // synchronous cost of each registration so a slow disk cannot starve the
  // Electron event loop during a large boot rebuild.
  const SAVE_WATCHER_ATTACH_BUDGET_MS = 8;
  const SAVE_WATCHER_ATTACH_SLOW_MS = 250;
  const SAVE_WATCHER_ATTACH_MAX_YIELD_MS = 25;
  const SAVE_WATCHER_READY_TIMEOUT_MS = Math.max(
    1000,
    Number(process.env.SAVE_WATCHER_READY_TIMEOUT_MS) || 30000,
  );
  const ROOT_WATCH_START_ITEM_DELAY_MS = 150;
  const ROOT_WATCH_START_BATCH = 2;
  const STRICT_ROOT_WATCH_DEPTH = 3;
  // A known cold mechanical-drive root can legitimately need more than one
  // minute to enumerate. Keep the safety limit above that range, but never let
  // one unavailable custom root block every subsequent root indefinitely.
  const BOOT_ROOT_WATCH_READY_TIMEOUT_MS = Math.max(
    5000,
    Number(process.env.BOOT_ROOT_WATCH_READY_TIMEOUT_MS) || 120000,
  );
  const BOOT_ROOT_WATCH_RETRY_DELAY_MS = Math.max(
    1000,
    Number(process.env.BOOT_ROOT_WATCH_RETRY_DELAY_MS) || 5000,
  );
  const ROOT_WATCH_SETTLE_DELAY_MS = 250;
  const BOOT_PHASE_SETTLE_DELAY_MS = 200;
  const RESCAN_PHASE_SETTLE_DELAY_MS = 150;
  const BOOT_WATCH_FOLDER_DELAY_MS = 250;
  const DEFERRED_SEED_ITEM_DELAY_MS = 30;
  const BOOT_DEFERRED_SEED_AFTER_OVERLAY_HIDE_DELAY_MS = 1500;
  const BOOT_DEFERRED_SEED_OVERLAY_POLL_MS = 250;
  const BOOT_DEFERRED_SEED_OVERLAY_WAIT_MAX_MS = 20000;
  const BOOT_SCAN_AFTER_OVERLAY_HIDE_DELAY_MS = 500;
  const BOOT_SCAN_OVERLAY_WAIT_POLL_MS = 200;
  const BOOT_SCAN_OVERLAY_WAIT_MAX_MS = 15000;
  const LUMAPLAY_EVENT_WATCH_RESTART_MS = Math.max(
    500,
    Number(process.env.LUMAPLAY_EVENT_WATCH_RESTART_MS) || 1500,
  );
  const LUMAPLAY_DISCOVERY_DEBOUNCE_MS = Math.max(
    150,
    Number(process.env.LUMAPLAY_DISCOVERY_DEBOUNCE_MS) || 350,
  );
  const AUTOCONFIG_ONBOARDING_VERSION = 1;
  const AUTOCONFIG_ONBOARDING_COMPLETED_PREF_KEY =
    "autoConfigOnboardingCompleted";
  const AUTOCONFIG_ONBOARDING_VERSION_PREF_KEY = "autoConfigOnboardingVersion";
  const AUTOCONFIG_ONBOARDING_COMPLETED_AT_PREF_KEY =
    "autoConfigOnboardingCompletedAt";
  const AUTOCONFIG_ONBOARDING_DISCOVERY_MAX_DEPTH = 5;
  const AUTOCONFIG_ONBOARDING_DISCOVERY_MAX_DIRS = 500;
  const AUTOCONFIG_ONBOARDING_DISCOVERY_CACHE_MS = 15000;
  const AUTOCONFIG_ONBOARDING_ATTENTION_INTERVAL_MS = Math.max(
    5000,
    Number(process.env.AUTOCONFIG_ONBOARDING_ATTENTION_INTERVAL_MS) || 20000,
  );
  let bootMode = true;
  let bootCompleteEmitted = false;
  let lumaPlayDiscoveryRunning = false;
  let lumaPlayDiscoveryPending = false;
  let lumaPlayDiscoveryWatcher = null;
  let lumaPlayDiscoveryTimer = null;
  let lumaPlayDiscoveryScheduledOptions = null;
  let bootOnboardingRequired = false;
  let bootOnboardingGateOpen = true;
  let bootOnboardingGatePromise = Promise.resolve();
  let bootOnboardingGateResolve = null;
  let bootOnboardingStartedAt = 0;
  let bootOnboardingDecisionAt = 0;
  let bootOnboardingShowSent = false;
  let bootOnboardingAttentionTimer = null;
  let bootOnboardingDiscoveryCache = {
    at: 0,
    candidates: [],
  };
  let bootOnboardingDirtyRoots = new Set();
  let bootOnboardingDirtyRescanRunning = false;

  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function deepEqual(a, b) {
    if (a === b) return true;
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    if (a == null || b == null) return false;
    if (typeof a !== typeof b) return false;
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b)) return false;
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i += 1) {
        if (!deepEqual(a[i], b[i])) return false;
      }
      return true;
    }
    if (isPlainObject(a) && isPlainObject(b)) {
      const aKeys = Object.keys(a);
      const bKeys = Object.keys(b);
      if (aKeys.length !== bKeys.length) return false;
      aKeys.sort();
      bKeys.sort();
      for (let i = 0; i < aKeys.length; i += 1) {
        if (aKeys[i] !== bKeys[i]) return false;
      }
      for (const key of aKeys) {
        if (!deepEqual(a[key], b[key])) return false;
      }
      return true;
    }
    return false;
  }

  function normalizeSnapshotForBootCompare(snapshot, platform) {
    const normalizedPlatform = normalizePlatform(platform);
    if (normalizedPlatform !== "rpcs3") return snapshot;
    if (!snapshot || typeof snapshot !== "object") return snapshot;
    const normalized = {};
    for (const [key, entry] of Object.entries(snapshot)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        normalized[key] = entry;
        continue;
      }
      const { earned_time, ...rest } = entry;
      normalized[key] = rest;
    }
    return normalized;
  }

  function isBootSnapshotIdentical(meta, appid, snapshot, options = {}) {
    const bootLike = options.bootLike === true || bootMode;
    if (!bootLike) return false;
    if (!snapshot || typeof snapshot !== "object") return false;
    if (typeof getCachedSnapshot !== "function") return false;
    let cached = null;
    try {
      cached = getCachedSnapshot(meta?.name || appid, meta?.platform || null, {
        savePath: options?.savePath || meta?.save_path || null,
        filePath: options?.filePath || "",
        shadps4UserId: options?.shadps4UserId || "",
        appid,
      });
    } catch {}
    if (!cached || typeof cached !== "object") return false;
    const platform = meta?.platform || null;
    const normalizedSnapshot = normalizeSnapshotForBootCompare(
      snapshot,
      platform,
    );
    const normalizedCached = normalizeSnapshotForBootCompare(cached, platform);
    return deepEqual(normalizedSnapshot, normalizedCached);
  }

  async function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function waitForPromiseWithTimeout(promise, timeoutMs) {
    const boundedTimeoutMs = Math.max(1, Number(timeoutMs) || 1);
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(result);
      };
      timer = setTimeout(
        () => finish({ timedOut: true, value: false, error: null }),
        boundedTimeoutMs,
      );
      Promise.resolve(promise).then(
        (value) => finish({ timedOut: false, value, error: null }),
        (error) => finish({ timedOut: false, value: false, error }),
      );
    });
  }

  function createTimeSlicer(sliceMs = 0) {
    const slice = Math.max(0, Number(sliceMs) || 0);
    let last = Date.now();
    return async () => {
      if (!slice) return;
      const now = Date.now();
      if (now - last < slice) return;
      last = now;
      await sleep(0);
    };
  }

  function createAdaptiveTimeSlicer(options = {}) {
    const budgetMs = Math.max(
      1,
      Number(options.budgetMs ?? SAVE_WATCHER_ATTACH_BUDGET_MS) || 1,
    );
    const slowMs = Math.max(
      budgetMs,
      Number(options.slowMs ?? SAVE_WATCHER_ATTACH_SLOW_MS) || budgetMs,
    );
    const maxYieldMs = Math.max(
      0,
      Number(options.maxYieldMs ?? SAVE_WATCHER_ATTACH_MAX_YIELD_MS) || 0,
    );
    let sliceStartedAt = Date.now();

    return async (workDurationMs = 0) => {
      const now = Date.now();
      const elapsedMs = now - sliceStartedAt;
      const workMs = Math.max(0, Number(workDurationMs) || 0);
      if (elapsedMs < budgetMs && workMs < budgetMs) return;

      let delayMs = 0;
      if (workMs >= slowMs) {
        delayMs = maxYieldMs;
      } else if (workMs >= budgetMs * 4 || elapsedMs >= budgetMs * 8) {
        delayMs = Math.min(maxYieldMs, 10);
      } else if (workMs >= budgetMs * 2 || elapsedMs >= budgetMs * 4) {
        delayMs = Math.min(maxYieldMs, 4);
      }

      await sleep(delayMs);
      sliceStartedAt = Date.now();
    };
  }

  async function runWithConcurrency(items, limit, worker) {
    if (!Array.isArray(items) || items.length === 0) return;
    const max = Math.max(1, Number(limit) || 1);
    let running = 0;
    let idx = 0;
    return new Promise((resolve) => {
      const next = () => {
        while (running < max && idx < items.length) {
          const item = items[idx++];
          running++;
          Promise.resolve()
            .then(() => worker(item))
            .catch(() => {})
            .finally(() => {
              running--;
              if (running === 0 && idx >= items.length) {
                resolve();
                return;
              }
              setTimeout(next, 0);
            });
        }
        if (running === 0 && idx >= items.length) resolve();
      };
      next();
    });
  }

  async function generateIdsThrottled(tasks, opts = {}) {
    if (!Array.isArray(tasks) || tasks.length === 0) {
      return new Set();
    }
    let running = 0;
    let idx = 0;
    let cancellation = null;
    const generated = new Set();
    const onTaskProgress =
      typeof opts.onTaskProgress === "function" ? opts.onTaskProgress : null;
    const onTaskSettled =
      typeof opts.onTaskSettled === "function" ? opts.onTaskSettled : null;

    return new Promise((resolve, reject) => {
      const next = async () => {
        while (!cancellation && running < BOOT_GEN_CONCURRENCY && idx < tasks.length) {
          const taskIndex = idx;
          const task = tasks[idx++];
          running++;
          (async () => {
            let generationResult = null;
            try {
              generationResult = await generateOneAppId(
                task.appid,
                task.appDir || null,
                {
                  generationId: opts.generationId,
                  forcePlatform: task.forcePlatform,
                  normalizedSavePath: task.normalizedPath || "",
                  skipPostIndex: true,
                  allowExistingVariant: task.allowExistingVariant === true,
                  __savePathOverride: task.__savePathOverride || null,
                  __gogName: task.__gogName || null,
                  __gogLaunchMetadata: task.__gogLaunchMetadata || null,
                  __gogClientId: task.__gogClientId || null,
                  __gogUserId: task.__gogUserId || null,
                  __gogGameplayDbPath: task.__gogGameplayDbPath || null,
                  __sourceContext: task.__sourceContext || null,
                  __ubisoftUserId: task.__ubisoftUserId || null,
                  __ubisoftSpoolFile: task.__ubisoftSpoolFile || null,
                  __eaAchievementSet: task.__eaAchievementSet || null,
                  __eaLogFile: task.__eaLogFile || null,
                  __eaGameName: task.__eaGameName || null,
                  __emu: task.__emu || null,
                  onGenerationProgress: onTaskProgress
                    ? (progress) => onTaskProgress(task, taskIndex, progress)
                    : null,
                },
              );
              if (generationResult?.created === true) {
                generated.add(String(task.appid));
              }
            } catch (error) {
              if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(error?.code)) {
                cancellation = error;
              } else {
                generationResult = { appid: task.appid, platform: task.forcePlatform || null,
                  status: "technical-error", failed: true, created: false,
                  error: String(error.message || error), code: error.code,
                  sourceContext: error.details };
                watcherLogger.warn("watcher:generate-task-failed", generationResult);
              }
            } finally {
              try {
                if (onTaskSettled) {
                  onTaskSettled(task, taskIndex, generationResult);
                }
              } catch {}
              running--;
              setTimeout(next, BOOT_GEN_SLICE_MS);
            }
          })();
        }
        if (running === 0) {
          if (cancellation) reject(cancellation);
          else if (idx >= tasks.length) resolve(generated);
        }
      };
      next();
    });
  }

  function isBootBatchableGenerationTask(task = {}) {
    const appid = String(task?.appid || "").trim();
    if (!/^[0-9a-fA-F]+$/.test(appid)) return false;
    const platform = normalizePlatform(task?.forcePlatform) || "steam";
    if (platform.endsWith("-official")) return false;
    // Relinking an existing config needs the single-item path, which honors
    // allowExistingVariant and the explicit save-path override together.
    if (task.allowExistingVariant === true) return false;
    if (task.__emu) return false;
    if (
      task.__gogClientId ||
      task.__gogUserId ||
      task.__gogGameplayDbPath ||
      task.__ubisoftUserId ||
      task.__ubisoftSpoolFile ||
      task.__eaAchievementSet ||
      task.__eaLogFile ||
      task.__eaGameName
    ) {
      return false;
    }
    return true;
  }

  function createGenerationBatchReporter(tasks, meta = {}) {
    const list = Array.isArray(tasks) ? tasks : [];
    const total = list.length;
    const id = `generation-batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const scope = total > 1 ? "batch" : "single";
    const deferStartUntilVisible = meta?.deferStartUntilVisible === true;
    const usePhaseOnlyDetails = meta?.usePhaseOnlyDetails === true;
    const useAggregateProgressOverrides =
      meta?.useAggregateProgressOverrides !== false;
    const states = list.map((task, index) => ({
      index,
      appid: String(task?.appid || ""),
      itemName: String(
        task?.itemName ||
          task?.title ||
          task?.__eaGameName ||
          task?.__gogName ||
          task?.appid ||
          "",
      ).trim(),
      percent: 0,
      phase: "preparing",
      detail: "",
      finalState: null,
    }));
    let lastIndex = 0;
    let progressOverrideCurrent = 0;
    let progressOverrideTotal = 0;
    let progressOverridePercent = 0;
    let progressOverrideAppId = "";
    let progressOverrideItemName = "";
    let progressOverridePhase = "";
    let progressOverrideDetail = "";

    const clampPercent = (value, fallback = 0) => {
      const n = Number(value);
      if (!Number.isFinite(n)) return fallback;
      if (n <= 0) return 0;
      if (n >= 100) return 100;
      return Math.round(n);
    };

    const currentState = () => {
      const active = states.find(
        (entry) => entry.percent > 0 && entry.percent < 100,
      ) ||
        states[lastIndex] ||
        states[0] || {
          appid: "",
          itemName: "",
          phase: "preparing",
          detail: "",
        };
      const completed = states.filter((entry) => entry.percent >= 100).length;
      const current =
        progressOverrideCurrent > 0
          ? Math.min(
              progressOverrideTotal > 0 ? progressOverrideTotal : total,
              progressOverrideCurrent,
            )
          : total > 0
            ? Math.min(total, completed + (completed < total ? 1 : 0))
            : 0;
      const resolvedTotal =
        progressOverrideTotal > 0 ? progressOverrideTotal : total;
      const computedPercent =
        total > 0
          ? Math.round(
              states.reduce(
                (sum, entry) => sum + clampPercent(entry.percent, 0),
                0,
              ) / total,
            )
          : 0;
      const percent =
        progressOverridePercent > 0
          ? Math.max(computedPercent, progressOverridePercent)
          : computedPercent;
      return {
        current,
        total: resolvedTotal,
        percent,
        appid: progressOverrideAppId || active.appid || "",
        itemName:
          progressOverrideItemName || active.itemName || active.appid || "",
        phase: progressOverridePhase || active.phase || "preparing",
        detail: usePhaseOnlyDetails
          ? progressOverrideDetail || active.detail || ""
          : progressOverrideDetail ||
            active.detail ||
            String(meta?.defaultDetail || "Preparing config generation"),
      };
    };

    const emit = (channel, payload = {}) => {
      try {
        broadcastAll(channel, {
          id,
          kind: "config-generate",
          scope,
          ...payload,
        });
      } catch {}
    };

    let started = false;

    const emitStart = (state = currentState(), overrides = {}) => {
      if (started) return;
      started = true;
      emit("generation:progress:start", {
        status: "running",
        current: state.current,
        total: state.total,
        percent: state.percent,
        appid: state.appid,
        itemName: String(meta?.rootLabel || state.itemName || ""),
        phase: String(overrides.phase || state.phase || "preparing"),
        detail: usePhaseOnlyDetails
          ? String(overrides.detail || state.detail || "")
          : String(
              overrides.detail ||
                state.detail ||
                meta?.defaultDetail ||
                "Preparing config generation",
            ) || "",
      });
    };

    const shouldRevealProgress = (progress = {}, state = null) => {
      if (!deferStartUntilVisible) return true;
      const phase = String(progress?.phase || state?.phase || "").toLowerCase();
      const status = String(progress?.status || "").toLowerCase();
      const detail = String(
        progress?.detail || state?.detail || "",
      ).toLowerCase();
      if (status === "failed" || phase === "failed" || phase === "waitingunlocksource" || phase === "unlocksourceunavailable") return true;
      if (
        phase === "schemaparse" ||
        phase === "generatingschema" ||
        phase === "fetchsteamapi" ||
        phase === "fetchsteamdb" ||
        phase === "fetchepic" ||
        phase === "finalizing"
      ) {
        return true;
      }
      if (
        detail.includes("schema") ||
        detail.includes("steamdb") ||
        detail.includes("epic achievements") ||
        detail.includes("finalizing")
      ) {
        return true;
      }
      if (detail === "config created" || detail === "config updated")
        return true;
      if (detail === "waiting for schema generation") return true;
      if (phase === "skipped" || detail === "config generation skipped")
        return false;
      return false;
    };

    return {
      start() {
        if (deferStartUntilVisible) return;
        const state = currentState();
        emitStart(state, {
          phase: "preparing",
          detail: String(meta?.defaultDetail || "Preparing config generation"),
        });
      },
      updateTask(task, taskIndex, progress = {}) {
        const state = states[taskIndex];
        if (!state) return;
        lastIndex = taskIndex;
        state.appid = String(
          progress?.appid || task?.appid || state.appid || "",
        );
        state.itemName = String(
          progress?.itemName ||
            progress?.name ||
            state.itemName ||
            state.appid ||
            "",
        ).trim();
        state.phase = String(progress?.phase || state.phase || "");
        state.detail = String(progress?.detail || state.detail || "");
        state.percent = clampPercent(progress?.percent, state.percent || 0);
        if (
          useAggregateProgressOverrides &&
          Number.isFinite(Number(progress?.current)) &&
          Number(progress.current) > 0
        ) {
          progressOverrideCurrent = Number(progress.current);
        }
        if (
          useAggregateProgressOverrides &&
          Number.isFinite(Number(progress?.total)) &&
          Number(progress.total) > 0
        ) {
          progressOverrideTotal = Number(progress.total);
        }
        if (
          useAggregateProgressOverrides &&
          Number.isFinite(Number(progress?.percent)) &&
          Number(progress.percent) > 0
        ) {
          progressOverridePercent = clampPercent(progress.percent, 0);
        }
        if (useAggregateProgressOverrides) {
          progressOverrideAppId = String(progress?.appid || state.appid || "");
          progressOverrideItemName = String(
            progress?.itemName || progress?.name || state.itemName || "",
          ).trim();
          progressOverridePhase = String(progress?.phase || state.phase || "");
          progressOverrideDetail = String(progress?.detail || state.detail || "");
        }
        const summary = currentState();
        if (!started) {
          if (!shouldRevealProgress(progress, state)) return;
          emitStart(summary);
        }
        emit("generation:progress:update", {
          status: "running",
          current: summary.current,
          total: summary.total,
          percent: summary.percent,
          appid: state.appid,
          itemName: state.itemName || state.appid || "",
          phase: state.phase || summary.phase,
          detail: state.detail || summary.detail,
        });
      },
      settleTask(task, taskIndex, result = null) {
        const state = states[taskIndex];
        if (!state) return;
        lastIndex = taskIndex;
        state.appid = String(task?.appid || state.appid || "");
        state.itemName = String(
          state.itemName ||
            task?.__eaGameName ||
            task?.__gogName ||
            state.appid,
        ).trim();
        state.percent = 100;
        if (useAggregateProgressOverrides) {
          if (progressOverrideCurrent > 0) {
            progressOverrideCurrent = Math.max(
              progressOverrideCurrent,
              taskIndex + 1,
            );
          }
          progressOverridePercent = Math.max(
            progressOverridePercent,
            clampPercent(state.percent, 0),
          );
          progressOverrideAppId = state.appid || progressOverrideAppId;
          progressOverrideItemName = state.itemName || progressOverrideItemName;
          progressOverridePhase = state.phase || progressOverridePhase;
          progressOverrideDetail = state.detail || progressOverrideDetail;
        }
        if (result?.progressPending === true) {
          state.phase = result.progressReason === "port-does-not-persist" ? "unlockSourceUnavailable" : "waitingUnlockSource";
          state.detail = "Config ready; unlock monitoring is pending";
          state.finalState = "completed";
        } else if (
          result?.created === true ||
          result?.schemaUpdated === true ||
          result?.configUpdated === true
        ) {
          state.phase = "completed";
          state.detail = usePhaseOnlyDetails
            ? ""
            : result?.created === true
              ? "Config created"
              : "Config updated";
          state.finalState = "completed";
        } else if (result?.pendingSchema === true) {
          state.phase = "skipped";
          state.detail = usePhaseOnlyDetails ? "" : "Waiting for schema generation";
          state.finalState = "skipped";
        } else if (result && result.reason) {
          state.phase = result.failed ? "failed" : "skipped";
          state.detail = usePhaseOnlyDetails ? "" :
            result.status ? generationDetail(result) : "Config generation skipped";
          state.finalState = state.phase;
        } else {
          state.phase = "failed";
          state.detail = usePhaseOnlyDetails ? "" : "Config generation failed";
          state.finalState = "failed";
        }
        const summary = currentState();
        if (!started) {
          if (!shouldRevealProgress(state, state)) return;
          emitStart(summary);
        }
        emit("generation:progress:update", {
          status: "running",
          current: summary.current,
          total: summary.total,
          percent: summary.percent,
          appid: state.appid,
          itemName: state.itemName || state.appid || "",
          phase: state.phase,
          detail: state.detail,
        });
      },
      finish(status = "success", detail = "") {
        if (!started) {
          if (status === "failed") {
            emitStart(currentState(), {
              phase: "failed",
              detail: String(detail || "Config generation failed"),
            });
          } else {
            return;
          }
        }
        const summary = currentState();
        const completedCount = states.filter(
          (entry) => entry.finalState === "completed",
        ).length;
        const failedCount = states.filter(
          (entry) => entry.finalState === "failed",
        ).length;
        const skippedCount = states.filter(
          (entry) => entry.finalState === "skipped",
        ).length;
        let finalStatus = status === "failed" ? "failed" : "success";
        let finalPhase = finalStatus === "failed" ? "failed" : "completed";
        let finalDetail =
          finalStatus === "failed"
            ? "Config generation failed"
            : "Config generation completed";
        let shouldOverrideDetail = false;
        if (finalStatus !== "failed" && states.some((entry) => entry.phase === "waitingUnlockSource" || entry.phase === "unlockSourceUnavailable")) {
          finalPhase = states.some((entry) => entry.phase === "waitingUnlockSource") ? "waitingUnlockSource" : "unlockSourceUnavailable";
          finalDetail = "Config ready; unlock monitoring is pending";
        }
        if (finalStatus !== "failed" && completedCount === 0) {
          if (failedCount > 0) {
            finalStatus = "failed";
            finalPhase = "failed";
            finalDetail = "Config generation failed";
            shouldOverrideDetail = true;
          } else if (skippedCount > 0) {
            finalPhase = "skipped";
            finalDetail = "Config generation skipped";
            shouldOverrideDetail = true;
          }
        }
        const outputDetail = shouldOverrideDetail
          ? finalDetail
          : String(detail || finalDetail);
        emit("generation:progress:end", {
          status: finalStatus,
          current: summary.total,
          total: summary.total,
          percent: finalStatus === "failed" ? summary.percent : 100,
          appid: summary.appid,
          itemName:
            String(
              meta?.rootLabel ||
                summary.itemName ||
                meta?.fallbackItemName ||
                "",
            ).trim() || "",
          phase: finalPhase,
          detail: usePhaseOnlyDetails
            ? String(detail || "")
            : outputDetail || "",
        });
      },
    };
  }

  async function attachSaveWatchersBatched(
    ids,
    options = {},
    batchSize = BOOT_ATTACH_BATCH,
  ) {
    const list = Array.isArray(ids)
      ? ids
      : ids instanceof Set
        ? Array.from(ids)
        : [];
    if (!list.length) return;
    const size = Math.max(1, Number(batchSize) || 1);
    const yieldIfNeeded = createTimeSlicer(BOOT_ATTACH_SLICE_MS);
    const itemDelayMs =
      (bootMode || options.forceBatchAttach) && BOOT_ATTACH_ITEM_DELAY_MS > 0
        ? BOOT_ATTACH_ITEM_DELAY_MS
        : 0;
    const batchDelayMs = Math.max(
      0,
      Number(options.batchDelayMs ?? BOOT_ATTACH_DELAY_MS) || 0,
    );
    const attachOptions = { ...options };
    if (bootMode && attachOptions.deferInitialSeed == null) {
      attachOptions.deferInitialSeed = true;
    }
    let count = 0;
    for (const id of list) {
      const attachedCount = attachSaveWatcherForAppId(id, attachOptions);
      // Root discovery frequently returns configs whose save watchers were
      // already created by rebuildSaveWatchers(). Do not charge the boot I/O
      // throttle for those no-op attempts; retain it for every real attach.
      if (attachedCount <= 0) continue;
      count += 1;
      if (yieldIfNeeded) await yieldIfNeeded();
      if (itemDelayMs) {
        await sleep(itemDelayMs);
      }
      if (count % size === 0 && !itemDelayMs && batchDelayMs) {
        await sleep(batchDelayMs);
      }
    }
  }

  async function startFolderWatchersBatched(folders, options = {}) {
    const list = Array.isArray(folders)
      ? folders
      : folders instanceof Set
        ? Array.from(folders)
        : [];
    if (!list.length) return;
    const { onError, forceBatchAttach, batchDelayMs, ...startOpts } =
      options || {};
    const yieldIfNeeded = createTimeSlicer(BOOT_ATTACH_SLICE_MS);
    const throttleRootStarts =
      bootMode || rescanInProgress.value || forceBatchAttach;
    const itemDelayMs =
      throttleRootStarts && ROOT_WATCH_START_ITEM_DELAY_MS > 0
        ? ROOT_WATCH_START_ITEM_DELAY_MS
        : 0;
    const delayMs = Math.max(
      0,
      Number(batchDelayMs ?? BOOT_ATTACH_DELAY_MS) || 0,
    );
    const rootBatchSize =
      throttleRootStarts && ROOT_WATCH_START_BATCH > 0
        ? ROOT_WATCH_START_BATCH
        : BOOT_ATTACH_BATCH;
    const rootBatchDelayMs = throttleRootStarts
      ? Math.max(ROOT_WATCH_SETTLE_DELAY_MS, delayMs)
      : delayMs;
    let count = 0;
    for (const dir of list) {
      if (yieldIfNeeded) await yieldIfNeeded();
      if (itemDelayMs) {
        await sleep(itemDelayMs);
      } else {
        await sleep(0);
      }
      try {
        Promise.resolve(startFolderWatcher(dir, startOpts)).catch((err) => {
          if (typeof onError === "function") onError(err, dir);
        });
      } catch (err) {
        if (typeof onError === "function") onError(err, dir);
      }
      count += 1;
      if (count % rootBatchSize === 0 && rootBatchDelayMs > 0) {
        await sleep(rootBatchDelayMs);
      }
    }
  }

  // --- prefs helpers ---
  function readPrefsSafe() {
    const result = readJsonWithBackupSync(preferencesPath, {
      backup: true,
      fallback: {},
    });
    return result.value && typeof result.value === "object" ? result.value : {};
  }
  function getPreferredSteamOfficialAccountId(sourcePrefs = null) {
    const prefs =
      sourcePrefs && typeof sourcePrefs === "object"
        ? sourcePrefs
        : readPrefsSafe();
    return steamId64ToAccountId(prefs?.steamOfficialSteamId || "");
  }
  function pickConfiguredSteamOfficialUserBin(
    statsDir,
    appid,
    sourcePrefs = null,
  ) {
    return pickPreferredUserBin(
      statsDir,
      appid,
      getPreferredSteamOfficialAccountId(sourcePrefs),
    );
  }
  const LUMAPLAY_WATCHER_PREF_KEY = "lumaPlayWatcherEnabled";
  function isLumaPlayWatcherEnabled() {
    try {
      const prefs = readPrefsSafe();
      return prefs?.[LUMAPLAY_WATCHER_PREF_KEY] === true;
    } catch {
      return false;
    }
  }

  function persistPreferencesPatch(patch = {}) {
    try {
      if (persistPreferences) {
        const next = persistPreferences(patch || {});
        return next && typeof next === "object" ? next : readPrefsSafe();
      }
      const current = readPrefsSafe();
      const merged = { ...current, ...(patch || {}) };
      writeJsonAtomicSync(preferencesPath, merged, { backup: true });
      return merged;
    } catch {
      return readPrefsSafe();
    }
  }

  function readAutoConfigOnboardingState(sourcePrefs = null) {
    const prefs =
      sourcePrefs && typeof sourcePrefs === "object"
        ? sourcePrefs
        : readPrefsSafe();
    const completed =
      prefs?.[AUTOCONFIG_ONBOARDING_COMPLETED_PREF_KEY] === true;
    const storedVersion = Number(
      prefs?.[AUTOCONFIG_ONBOARDING_VERSION_PREF_KEY] || 0,
    );
    const required =
      !completed || storedVersion !== AUTOCONFIG_ONBOARDING_VERSION;
    return {
      required,
      completed,
      version: storedVersion,
      targetVersion: AUTOCONFIG_ONBOARDING_VERSION,
      completedAt:
        Number(prefs?.[AUTOCONFIG_ONBOARDING_COMPLETED_AT_PREF_KEY] || 0) || 0,
    };
  }

  function saveAutoConfigOnboardingCompletion() {
    const now = Date.now();
    const next = persistPreferencesPatch({
      [AUTOCONFIG_ONBOARDING_COMPLETED_PREF_KEY]: true,
      [AUTOCONFIG_ONBOARDING_VERSION_PREF_KEY]: AUTOCONFIG_ONBOARDING_VERSION,
      [AUTOCONFIG_ONBOARDING_COMPLETED_AT_PREF_KEY]: now,
    });
    bootOnboardingDecisionAt = now;
    return readAutoConfigOnboardingState(next);
  }

  function emitBootOnboardingError(stage, error, extra = {}) {
    const message =
      (error && (error.message || String(error))) || "boot onboarding error";
    watcherLogger.warn("boot:onboarding:error", {
      stage,
      message,
      ...extra,
    });
    try {
      broadcastAll("boot:onboarding:error", {
        stage: String(stage || "unknown"),
        message,
        ...extra,
      });
    } catch {}
  }

  function emitBootOnboardingAttention(extra = {}) {
    if (bootOnboardingGateOpen) return;
    const waitedMs =
      bootOnboardingStartedAt > 0
        ? Math.max(0, Date.now() - bootOnboardingStartedAt)
        : 0;
    watcherLogger.info("boot:onboarding:attention", {
      waitedMs,
      ...extra,
    });
    try {
      broadcastAll("boot:onboarding:attention", {
        waitedMs,
        startedAt: bootOnboardingStartedAt || 0,
        ...extra,
      });
    } catch {}
  }

  function stopBootOnboardingAttentionLoop() {
    if (!bootOnboardingAttentionTimer) return;
    clearInterval(bootOnboardingAttentionTimer);
    bootOnboardingAttentionTimer = null;
  }

  function startBootOnboardingAttentionLoop() {
    if (bootOnboardingAttentionTimer) return;
    emitBootOnboardingAttention({ immediate: true });
    bootOnboardingAttentionTimer = setInterval(() => {
      if (bootOnboardingGateOpen) {
        stopBootOnboardingAttentionLoop();
        return;
      }
      emitBootOnboardingAttention({ reminder: true });
    }, AUTOCONFIG_ONBOARDING_ATTENTION_INTERVAL_MS);
  }

  function markBootOnboardingDirtyRoot(rootPath, source = "unknown") {
    if (!rootPath || bootOnboardingGateOpen) return;
    let normalized = "";
    try {
      normalized = normalizeRoot(rootPath);
    } catch {
      normalized = "";
    }
    if (!normalized) return;
    const before = bootOnboardingDirtyRoots.size;
    bootOnboardingDirtyRoots.add(normalized);
    if (bootOnboardingDirtyRoots.size !== before) {
      watcherLogger.info("boot:onboarding:dirty-root", {
        root: normalized,
        source,
      });
    }
  }

  async function flushBootOnboardingDirtyRoots(options = {}) {
    if (!bootOnboardingGateOpen) {
      return {
        ok: false,
        blocked: true,
        pending: bootOnboardingDirtyRoots.size,
      };
    }
    if (bootOnboardingDirtyRescanRunning) {
      return {
        ok: true,
        running: true,
        pending: bootOnboardingDirtyRoots.size,
      };
    }
    const roots = Array.from(bootOnboardingDirtyRoots).filter(Boolean);
    if (!roots.length) {
      return { ok: true, scannedRoots: 0 };
    }
    bootOnboardingDirtyRoots = new Set();
    bootOnboardingDirtyRescanRunning = true;
    const reason = String(options?.reason || "gate-open");
    let scannedRoots = 0;
    watcherLogger.info("boot:onboarding:dirty-rescan-start", {
      roots: roots.length,
      reason,
    });
    try {
      for (const root of roots) {
        if (!root) continue;
        try {
          if (!fs.existsSync(root)) continue;
        } catch {
          continue;
        }
        try {
          await scanRootOnce(root, { suppressInitialNotify: true });
          scannedRoots += 1;
        } catch (err) {
          watcherLogger.warn("boot:onboarding:dirty-root-scan-failed", {
            root,
            error: err?.message || String(err),
          });
        }
      }
      try {
        await rebuildSaveWatchers({ suppressInitialNotify: true });
      } catch {}
      try {
        emitDashboardRefresh({
          mode: "full",
          reason: "onboarding-dirty-rescan-complete",
        });
      } catch {}
      watcherLogger.info("boot:onboarding:dirty-rescan-complete", {
        roots: roots.length,
        scannedRoots,
        reason,
      });
      return {
        ok: true,
        scannedRoots,
      };
    } finally {
      bootOnboardingDirtyRescanRunning = false;
      if (bootOnboardingDirtyRoots.size && bootOnboardingGateOpen) {
        setTimeout(() => {
          flushBootOnboardingDirtyRoots({ reason: "post-rescan-drain" }).catch(
            () => {},
          );
        }, 0);
      }
    }
  }

  function normalizeOnboardingCandidateRoots(discovered = []) {
    return new Set(
      (Array.isArray(discovered) ? discovered : [])
        .map((entry) => normalizePrefPath(entry?.path))
        .filter(Boolean),
    );
  }

  function normalizeOnboardingSelection(selectedPaths = [], candidateRoots) {
    const candidates =
      candidateRoots instanceof Set ? candidateRoots : new Set();
    return new Set(
      (Array.isArray(selectedPaths) ? selectedPaths : [])
        .map((entry) => normalizePrefPath(entry))
        .filter((entry) => candidates.has(entry)),
    );
  }

  async function applyBootOnboardingDecision(options = {}) {
    const {
      discovered = [],
      selectedPaths = [],
      reason = "apply-selection",
      muteAllDefaultRoots = false,
    } = options || {};
    const candidateRoots = normalizeOnboardingCandidateRoots(discovered);
    if (muteAllDefaultRoots) {
      for (const root of DEFAULT_WATCH_ROOTS) {
        const normalized = normalizePrefPath(root);
        if (normalized) candidateRoots.add(normalized);
      }
    }
    const selectedSet = normalizeOnboardingSelection(
      selectedPaths,
      candidateRoots,
    );
    const blocked = getBlockedFoldersSet();
    for (const root of candidateRoots) {
      if (selectedSet.has(root)) blocked.delete(root);
      else blocked.add(root);
    }
    saveBlockedFolders([...blocked]);
    const watcherState = await syncFolderWatchersWithCurrentPrefs({
      deferStarts: bootMode,
    });
    const savedState = saveAutoConfigOnboardingCompletion();
    bootOnboardingRequired = false;
    openBootOnboardingGate({ reason });
    const response = {
      ok: true,
      selectedCount: selectedSet.size,
      mutedCount: Math.max(0, candidateRoots.size - selectedSet.size),
      restartedWatchers: watcherState.startsDeferred
        ? watcherState.allowed
        : watcherState.running,
      required: savedState.required,
      completed: savedState.completed,
      reason,
    };
    try {
      broadcastAll("boot:onboarding:done", response);
    } catch {}
    return response;
  }

  function closeBootOnboardingGate() {
    if (!bootOnboardingGateOpen) return;
    bootOnboardingGateOpen = false;
    bootOnboardingStartedAt = Date.now();
    bootOnboardingDirtyRoots = new Set();
    bootOnboardingGatePromise = new Promise((resolve) => {
      bootOnboardingGateResolve = resolve;
    });
    try {
      global.bootOnboardingGateOpen = false;
      global.bootOnboardingRequired = true;
      global.bootOnboardingStartedAt = bootOnboardingStartedAt;
      global.bootOnboardingDecisionAt = 0;
    } catch {}
    startBootOnboardingAttentionLoop();
  }

  function openBootOnboardingGate(meta = {}) {
    stopBootOnboardingAttentionLoop();
    if (!bootOnboardingGateOpen) {
      bootOnboardingGateOpen = true;
      bootOnboardingDecisionAt = Date.now();
      const resolver = bootOnboardingGateResolve;
      bootOnboardingGateResolve = null;
      if (typeof resolver === "function") {
        try {
          resolver();
        } catch {}
      }
      bootOnboardingGatePromise = Promise.resolve();
      watcherLogger.info("boot:onboarding:gate-open", {
        decisionMs:
          bootOnboardingStartedAt > 0
            ? Math.max(0, bootOnboardingDecisionAt - bootOnboardingStartedAt)
            : 0,
        reason: meta?.reason || "completed",
      });
    }
    flushBootOnboardingDirtyRoots({
      reason: meta?.reason || "gate-open",
    }).catch(() => {});
    try {
      global.bootOnboardingGateOpen = true;
      global.bootOnboardingRequired = false;
      global.bootOnboardingDecisionAt = bootOnboardingDecisionAt || Date.now();
    } catch {}
  }

  async function waitForBootOnboardingGateOpen() {
    if (bootOnboardingGateOpen) return;
    watcherLogger.info("boot:onboarding:gate-wait", {
      startedAt: bootOnboardingStartedAt || Date.now(),
    });
    try {
      await bootOnboardingGatePromise;
    } catch {}
  }

  function isBootOnboardingPending() {
    return bootOnboardingGateOpen === false;
  }

  async function forceBootOnboardingSkipAll(reason = "manual-skip-all") {
    if (!isBootOnboardingPending()) {
      return {
        ok: true,
        alreadyOpen: true,
        required: bootOnboardingRequired,
        completed: bootOnboardingRequired !== true,
        reason: "already-open",
      };
    }
    try {
      const discovered = await discoverOnboardingFolders({ force: true });
      return await applyBootOnboardingDecision({
        discovered,
        selectedPaths: [],
        reason: String(reason || "manual-skip-all"),
        muteAllDefaultRoots: true,
      });
    } catch (err) {
      emitBootOnboardingError("force-skip-all", err, {
        recoverable: true,
        reason: String(reason || "manual-skip-all"),
      });
      return {
        ok: false,
        mutedCount: 0,
        restartedWatchers: folderWatchers.size,
        reason: String(reason || "manual-skip-all"),
        error: err?.message || String(err),
      };
    }
  }

  const ONBOARDING_SIGNAL_RULES = [
    { id: "achievements-json", weight: 8 },
    { id: "achievements-ini", weight: 6 },
    { id: "stats-bin", weight: 6 },
    { id: "user-stats-ini", weight: 6 },
    { id: "xenia-gpd", weight: 5 },
    { id: "rpcs3-trophy", weight: 5 },
    { id: "ps4-trophy", weight: 5 },
    { id: "steam-official-bin", weight: 7 },
    { id: "tenoke-ini", weight: 4 },
    { id: "gog-info", weight: 4 },
  ];
  const ONBOARDING_SIGNAL_WEIGHT_MAP = new Map(
    ONBOARDING_SIGNAL_RULES.map((rule) => [rule.id, rule.weight]),
  );

  function getOnboardingSignalIds(fileName) {
    const base = String(fileName || "").toLowerCase();
    const out = [];
    if (base === "achievements.json") out.push("achievements-json");
    if (base === "achievements.ini") out.push("achievements-ini");
    if (base === "stats.ini") out.push("online-fix-stats-ini");
    if (base === "stats.bin") out.push("stats-bin");
    if (base === "user_stats.ini") out.push("user-stats-ini");
    if (base.endsWith(".gpd")) out.push("xenia-gpd");
    if (base === "tropusr.dat" || base === "tropconf.sfm") {
      out.push("rpcs3-trophy");
    }
    if (base === "trop.xml") out.push("ps4-trophy");
    if (/^usergamestatsschema_\d+\.bin$/i.test(base)) {
      out.push("steam-official-bin");
    }
    if (base === "tenoke.ini") out.push("tenoke-ini");
    if (base.endsWith(".info")) out.push("gog-info");
    return out;
  }

  function shouldSkipOnboardingScanDir(name) {
    const value = String(name || "").toLowerCase();
    if (!value) return true;
    if (value === "." || value === "..") return true;
    if (value === "$recycle.bin") return true;
    if (value === "system volume information") return true;
    if (value === "windows") return true;
    if (value === "program files" || value === "program files (x86)")
      return true;
    return false;
  }

  function buildOnboardingCandidate(entry, signalsMap) {
    const sortedSignals = Array.from(signalsMap.entries())
      .sort((a, b) => {
        const aw = ONBOARDING_SIGNAL_WEIGHT_MAP.get(a[0]) || 0;
        const bw = ONBOARDING_SIGNAL_WEIGHT_MAP.get(b[0]) || 0;
        if (bw !== aw) return bw - aw;
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0]);
      })
      .map(([id]) => id);
    const score = sortedSignals.reduce(
      (sum, id) => sum + (ONBOARDING_SIGNAL_WEIGHT_MAP.get(id) || 0),
      0,
    );
    return {
      path: entry.path,
      exists: entry.exists !== false,
      source: entry.isDefault ? "default" : "user",
      blocked: entry.blocked === true,
      signals: sortedSignals,
      score,
      recommended: score >= 6,
    };
  }

  async function scanFolderSignalsForOnboarding(rootPath) {
    const seenSignals = new Map();
    const blockedFolders = getBlockedFoldersSet();
    if (isPathBlocked(rootPath, blockedFolders)) return seenSignals;
    const queue = [{ dir: rootPath, depth: 0 }];
    let scannedDirs = 0;
    while (queue.length) {
      const current = queue.shift();
      if (!current?.dir) continue;
      scannedDirs += 1;
      if (scannedDirs > AUTOCONFIG_ONBOARDING_DISCOVERY_MAX_DIRS) break;
      let entries = [];
      try {
        entries = await fsp.readdir(current.dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        if (!ent) continue;
        if (ent.isFile()) {
          const ids = getOnboardingSignalIds(ent.name);
          if (ids.length) {
            for (const id of ids) {
              seenSignals.set(id, (seenSignals.get(id) || 0) + 1);
            }
            if (seenSignals.size >= 3 && current.depth <= 2) {
              continue;
            }
          }
          continue;
        }
        if (!ent.isDirectory()) continue;
        if (current.depth >= AUTOCONFIG_ONBOARDING_DISCOVERY_MAX_DEPTH)
          continue;
        if (shouldSkipOnboardingScanDir(ent.name)) continue;
        const candidatePath = path.join(current.dir, ent.name);
        if (isPathBlocked(candidatePath, blockedFolders)) continue;
        queue.push({
          dir: candidatePath,
          depth: current.depth + 1,
        });
      }
    }
    return seenSignals;
  }

  async function discoverOnboardingFolders(options = {}) {
    // POSIX defaults are discovered asynchronously. IPC may arrive while the
    // boot discovery is still running, before any default roots are available.
    if (process.platform !== "win32") await refreshPlatformSources();
    const force = options.force === true;
    const now = Date.now();
    if (
      !force &&
      bootOnboardingDiscoveryCache.at > 0 &&
      now - bootOnboardingDiscoveryCache.at <
        AUTOCONFIG_ONBOARDING_DISCOVERY_CACHE_MS
    ) {
      return bootOnboardingDiscoveryCache.candidates;
    }
    const entries = collectWatchedFolderEntries().filter(
      (entry) => entry?.path && entry.exists !== false,
    );
    const candidates = [];
    for (const entry of entries) {
      const signals = await scanFolderSignalsForOnboarding(entry.path);
      candidates.push(buildOnboardingCandidate(entry, signals));
    }
    candidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return String(a.path || "").localeCompare(String(b.path || ""));
    });
    bootOnboardingDiscoveryCache = {
      at: Date.now(),
      candidates,
    };
    return candidates;
  }

  function collectWatchedFolderEntries() {
    const prefs = readPrefsSafe();
    const userFolders = Array.isArray(prefs.watchedFolders)
      ? prefs.watchedFolders
      : [];
    const userBlockedFolders = Array.isArray(prefs.blockedWatchedFolders)
      ? prefs.blockedWatchedFolders
      : [];
    const blocked = getBlockedFoldersSet();

    const quiverRoots = new Set(quiverLauncher.installs().map(({ root }) => normalizePrefPath(root)));
    const seen = new Map();
    [
      ...DEFAULT_WATCH_ROOTS,
      ...quiverRoots,
      ...userFolders,
      ...userBlockedFolders
        .map(normalizePrefPath)
        .filter((dir) => dir && !DEFAULT_BLOCKED_SET.has(dir)),
    ]
      .filter(Boolean)
      .forEach((dir) => {
        const platformEntry = process.platform !== "win32" ? platformRootPresence.get(dir) : null;
        const real = platformEntry?.path || normalizePrefPath(dir);
        if (!real || seen.has(real)) return;
        const exists = (() => {
          if (platformEntry) return platformEntry.exists;
          try {
            return fs.existsSync(real);
          } catch {
            return false;
          }
        })();
        seen.set(real, {
          path: real,
          blocked: isNormalizedPathBlocked(real, blocked),
          exists,
          // Folders listed by Quiver Launcher can be ignored, but not removed here.
          isDefault: DEFAULT_WATCH_SET.has(real) || quiverRoots.has(real),
        });
      });
    return Array.from(seen.values());
  }

  function updateMissingRoots(entries) {
    missingRoots.clear();
    for (const entry of entries || []) {
      if (!entry?.path || entry.blocked || entry.exists) continue;
      missingRoots.add(entry.path);
    }
    if (missingRoots.size || process.platform !== "win32" && DEFAULT_WATCH_ROOTS.length) startMissingRootPoller();
    else stopMissingRootPoller();
  }

  function getWatchedFolders(options = {}) {
    const { includeMeta = false } = options;
    const collect = collectWatchedFolderEntries();
    updateMissingRoots(collect);

    if (includeMeta) return process.platform === "win32" ? collect : collect.filter(entry => entry.exists || !entry.isDefault || entry.blocked);
    return collect
      .filter((entry) => entry.exists && !entry.blocked)
      .map((entry) => entry.path);
  }

  function saveWatchedFolders(list) {
    try {
      const norm = (p) => {
        try {
          p = fs.realpathSync(p);
        } catch {}
        return p;
      };
      const uniq = Array.from(new Set((list || []).filter(Boolean).map(norm)));
      if (persistPreferences) {
        const prefs = persistPreferences({ watchedFolders: uniq });
        const stored = Array.isArray(prefs?.watchedFolders)
          ? prefs.watchedFolders
          : uniq;
        return stored;
      }
      const cur = readPrefsSafe();
      writeJsonAtomicSync(
        preferencesPath,
        { ...cur, watchedFolders: uniq },
        { backup: true },
      );
      return uniq;
    } catch (e) {
      console.error("[folders] persist failed:", e.message);
      return list || [];
    }
  }

  function getUserWatchedFoldersRaw() {
    const prefs = readPrefsSafe();
    return Array.isArray(prefs.watchedFolders) ? prefs.watchedFolders : [];
  }

  function replaceWatchedFolder(oldPath, newPath) {
    const oldNorm = normalizePrefPath(oldPath);
    const newNorm = normalizePrefPath(newPath);
    if (!oldNorm || !newNorm) return false;
    const current = getUserWatchedFoldersRaw().map(normalizePrefPath);
    if (!current.includes(oldNorm)) return false;
    const next = Array.from(
      new Set(
        current.map((p) => (p === oldNorm ? newNorm : p)).filter(Boolean),
      ),
    );
    try {
      if (persistPreferences) {
        persistPreferences({ watchedFolders: next });
      } else {
        const prefs = readPrefsSafe();
        writeJsonAtomicSync(
          preferencesPath,
          { ...prefs, watchedFolders: next },
          { backup: true },
        );
      }
      stopFolderWatcher(oldNorm);
      Promise.resolve(
        startFolderWatcher(newNorm, { initialScan: false }),
      ).catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  const BLACKLIST_PREF_KEY = "blacklistedAppIds";
  const BLACKLIST_CONFIG_PREF_KEY = "blacklistedConfigKeys";

  function getBlacklistedAppIdsSet() {
    try {
      const prefs = readPrefsSafe();
      const arr = Array.isArray(prefs[BLACKLIST_PREF_KEY])
        ? prefs[BLACKLIST_PREF_KEY]
        : [];
      return new Set(arr.map(normalizeAppIdValue).filter(Boolean));
    } catch {
      return new Set();
    }
  }

  function getBlacklistState() {
    try {
      return createBlacklistState(readPrefsSafe());
    } catch {
      return createBlacklistState();
    }
  }

  function isAppIdBlacklisted(appid, platform = null, currentState = null) {
    return !!getBlacklistMatch(appid, platform, currentState || getBlacklistState());
  }

  function isRecompGameBlacklisted(game, platform) {
    const appid = game.titleId || game.appid, state = getBlacklistState(), match = getBlacklistMatch(appid, platform, state);
    if (match && (game.adapter === "evac" || game.port === "evac")) {
      watcherLogger.warn(`${platform}:evac:blacklist-preserved`, { appid, game: game.evacId, root: game.installRoot,
        scope: match.scope, reason: "existing-blacklist", recovery: "Review and unblock this game in Settings, then Rescan. Legacy global entries do not record whether the block was manual." });
    }
    return !!match;
  }

  function getGenerationBlacklistPreflight(appid, platform = null, currentState = null) {
    const mode = normalizePlatform(platform);
    if (!mode || mode === "auto" || mode === "uplay") uplayMappingStore.reloadSnapshot({ preserveLastValid: true });
    return getGenerationBlacklistDecision(appid, mode, currentState || getBlacklistState(), {
      mapping: uplayMappingStore.lookup(appid),
    });
  }

  const normalizePrefPath = (p) => {
    if (!p) return "";
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(String(p));
    }
  };

  function stopMissingRootPoller() {
    if (!missingRootTimer) return;
    clearInterval(missingRootTimer);
    missingRootTimer = null;
  }

  function startMissingRootPoller() {
    if (missingRootTimer) return;
    missingRootTimer = setInterval(() => {
      Promise.resolve(pollMissingRoots()).catch(() => {});
    }, 4000);
  }

  function markMissingRoot(root) {
    const normalized = normalizePrefPath(root);
    if (!normalized) return;
    const blocked = getBlockedFoldersSet();
    if (isPathBlocked(normalized, blocked)) return;
    missingRoots.add(normalized);
    startMissingRootPoller();
  }

  let missingRootPollPromise = null;
  function pollMissingRoots() {
    if (!missingRootPollPromise) missingRootPollPromise = pollMissingRootsOnce().finally(() => { missingRootPollPromise = null; });
    return missingRootPollPromise;
  }
  async function pollMissingRootsOnce() {
    await refreshPlatformRootPresence();
    const entries = collectWatchedFolderEntries();
    const nextMissing = new Set();
    const newlyAvailable = [];

    for (const entry of entries) {
      if (!entry?.path || entry.blocked) continue;
      if (!entry.exists) {
        nextMissing.add(entry.path);
        if (process.platform !== "win32" && folderWatchers.has(entry.path)) stopFolderWatcher(entry.path);
      } else if (missingRoots.has(entry.path)) {
        newlyAvailable.push(entry.path);
      }
    }

    missingRoots.clear();
    for (const p of nextMissing) missingRoots.add(p);

    if (!missingRoots.size && !(process.platform !== "win32" && DEFAULT_WATCH_ROOTS.length)) stopMissingRootPoller();

    for (const root of newlyAvailable) {
      if (process.platform !== "win32" && isBootOnboardingPending()) continue;
      try {
        await startFolderWatcher(root, { initialScan: false });
        await scanRootOnce(root, { suppressInitialNotify: true });
      } catch {}
    }
  }

  function escapeRegex(str) {
    return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  const normalizeObservedPath = (p, appid = "") => {
    if (!p || typeof p !== "string") return "";
    let resolved = "";
    try {
      resolved = fs.realpathSync(p);
    } catch {
      try {
        resolved = path.resolve(p);
      } catch {
        resolved = "";
      }
    }
    if (!resolved) return "";
    const unify = resolved.replace(/[\\/]+/g, path.sep);
    const sepPattern = "(?:\\\\|\\/)";
    const suffixes = [];
    const escapedId = escapeRegex(appid);
    if (appid) {
      suffixes.push(
        new RegExp(`${sepPattern}remote${sepPattern}${escapedId}$`, "i"),
      );
      suffixes.push(
        new RegExp(
          `${sepPattern}steam_settings${sepPattern}${escapedId}$`,
          "i",
        ),
      );
      suffixes.push(new RegExp(`${sepPattern}${escapedId}$`, "i"));
    }
    suffixes.push(new RegExp(`${sepPattern}remote$`, "i"));
    suffixes.push(new RegExp(`${sepPattern}steam_settings$`, "i"));
    let trimmed = unify;
    for (const rx of suffixes) {
      if (rx.test(trimmed)) {
        trimmed = trimmed.replace(rx, "");
        break;
      }
    }
    return trimmed.replace(new RegExp(`${sepPattern}$`), "");
  };

  function normalizeEmuValue(value) {
    return String(value || "")
      .trim()
      .toLowerCase();
  }

  function isXeniaMeta(meta) {
    return normalizePlatform(meta?.platform) === "xenia";
  }

  function getExpectedXeniaGpdBaseName(meta, appid) {
    const id = String(meta?.appid || appid || "")
      .trim()
      .toLowerCase();
    return id ? `${id}.gpd` : "";
  }

  function isExpectedXeniaGpdFile(meta, appid, filePath) {
    if (!filePath) return false;
    const base = path.basename(filePath).toLowerCase();
    if (!base.endsWith(".gpd")) return false;
    const expected = getExpectedXeniaGpdBaseName(meta, appid);
    return expected ? base === expected : true;
  }

  function isRpcs3Meta(meta) {
    return normalizePlatform(meta?.platform) === "rpcs3";
  }
  function isSteamOfficialMeta(meta) {
    return normalizePlatform(meta?.platform) === "steam-official";
  }

  function isGogOfficialMeta(meta) {
    return normalizePlatform(meta?.platform) === "gog-official";
  }

  function isUbisoftOfficialMeta(meta) {
    return normalizePlatform(meta?.platform) === "ubisoft-official";
  }

  function isEaOfficialMeta(meta) {
    return normalizePlatform(meta?.platform) === "ea-official";
  }

  function isPs4Meta(meta) {
    return normalizePlatform(meta?.platform) === "shadps4";
  }

  function isLumaPlayMeta(meta) {
    return (
      normalizePlatform(meta?.platform) === "uplay" &&
      normalizeEmuValue(meta?.emu) === "lumaplay"
    );
  }

  function resolveGogGalaxyApplicationsRoots(rootPath) {
    const out = [];
    const seen = new Set();
    const push = (candidate) => {
      if (!candidate) return;
      let resolved = "";
      try {
        resolved = fs.realpathSync(candidate);
      } catch {
        try {
          resolved = path.resolve(candidate);
        } catch {
          resolved = "";
        }
      }
      if (!resolved) return;
      const key = resolved.toLowerCase();
      if (seen.has(key)) return;
      try {
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
          return;
        }
      } catch {
        return;
      }
      seen.add(key);
      out.push(resolved);
    };

    let cursor = "";
    try {
      cursor = fs.realpathSync(rootPath);
    } catch {
      try {
        cursor = path.resolve(String(rootPath || ""));
      } catch {
        cursor = "";
      }
    }
    while (cursor) {
      const base = path.basename(cursor).toLowerCase();
      const parent = path.dirname(cursor);
      const parentBase = path.basename(parent).toLowerCase();
      const grandParent = path.dirname(parent);
      const grandParentBase = path.basename(grandParent).toLowerCase();

      if (
        base === "applications" &&
        parentBase === "galaxy" &&
        grandParentBase === "gog.com"
      ) {
        push(cursor);
      }
      if (base === "galaxy" && parentBase === "gog.com") {
        push(path.join(cursor, "Applications"));
      }

      if (!parent || parent === cursor) break;
      cursor = parent;
    }

    return out;
  }

  function resolveGogOfficialApplicationsEvent(rootPath, targetPath) {
    if (!targetPath) return null;
    const applicationsRoots = resolveGogGalaxyApplicationsRoots(rootPath);
    if (!applicationsRoots.length) return null;

    let resolvedTarget = "";
    try {
      resolvedTarget = fs.realpathSync(targetPath);
    } catch {
      try {
        resolvedTarget = path.resolve(String(targetPath || ""));
      } catch {
        resolvedTarget = "";
      }
    }
    if (!resolvedTarget) return null;

    for (const applicationsRoot of applicationsRoots) {
      let relative = "";
      try {
        relative = path.relative(applicationsRoot, resolvedTarget);
      } catch {
        relative = "";
      }
      if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
        continue;
      }
      return {
        applicationsRoot,
        targetPath: resolvedTarget,
        relativeSegments: relative.split(/[\\/]+/).filter(Boolean),
      };
    }

    return null;
  }

  function resolveUbisoftOfficialSpoolEvent(rootPath, targetPath) {
    if (!targetPath) return null;
    const spoolRoots = resolveUbisoftSpoolRoots(rootPath);
    if (!spoolRoots.length) return null;

    let resolvedTarget = "";
    try {
      resolvedTarget = fs.realpathSync(targetPath);
    } catch {
      try {
        resolvedTarget = path.resolve(String(targetPath || ""));
      } catch {
        resolvedTarget = "";
      }
    }
    if (!resolvedTarget) return null;

    for (const spoolRoot of spoolRoots) {
      let relative = "";
      try {
        relative = path.relative(spoolRoot, resolvedTarget);
      } catch {
        relative = "";
      }
      if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
        continue;
      }
      return {
        spoolRoot,
        targetPath: resolvedTarget,
        relativeSegments: relative.split(/[\\/]+/).filter(Boolean),
      };
    }

    return null;
  }

  function resolveEaOfficialLogsEvent(rootPath, targetPath) {
    if (!targetPath) return null;
    const logsRoots = resolveEaOfficialLogsRoots(rootPath);
    if (!logsRoots.length) return null;

    let resolvedTarget = "";
    try {
      resolvedTarget = fs.realpathSync(targetPath);
    } catch {
      try {
        resolvedTarget = path.resolve(String(targetPath || ""));
      } catch {
        resolvedTarget = "";
      }
    }
    if (!resolvedTarget) return null;

    for (const logsRoot of logsRoots) {
      let relative = "";
      try {
        relative = path.relative(logsRoot, resolvedTarget);
      } catch {
        relative = "";
      }
      if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
        continue;
      }
      return {
        logsRoot,
        targetPath: resolvedTarget,
        relativeSegments: relative.split(/[\\/]+/).filter(Boolean),
      };
    }

    return null;
  }

  async function handleEaOfficialRootFileEvent(rootPath, filePath) {
    const event = resolveEaOfficialLogsEvent(rootPath, filePath);
    if (!event) return false;

    const baseName = path.basename(event.targetPath).toLowerCase();
    if (baseName !== EA_VERBOSE_LOG_NAME.toLowerCase()) {
      return true;
    }

    let entries = [];
    try {
      entries = listEaOfficialAchievementSets(event.logsRoot, { sourceContexts });
    } catch (err) {
      watcherLogger.warn("ea-official:live-scan-failed", {
        root: event.logsRoot,
        file: event.targetPath,
        error: err?.message || String(err),
      });
      return true;
    }

    const missingEntry = entries.find((entry) => {
      const appid = String(entry?.appid || "").trim();
      return appid && !hasPlatformVariantAtSource(appid, "ea-official", event.logsRoot);
    });
    if (!missingEntry) return true;

    watcherLogger.info("ea-official:live-discovery", {
      root: event.logsRoot,
      appid: missingEntry.appid,
      achievementSet: missingEntry.achievementSet || null,
      gameName: missingEntry.gameName || null,
      logFilePath: missingEntry.logFilePath || event.targetPath,
    });

    try {
      await scanRootOnce(event.logsRoot, {
        suppressInitialNotify: true,
        promoteInitialNotifyAppIds: [missingEntry.appid],
      });
    } catch (err) {
      watcherLogger.warn("ea-official:live-discovery-failed", {
        root: event.logsRoot,
        appid: missingEntry.appid,
        error: err?.message || String(err),
      });
    }

    return true;
  }

  async function handleUbisoftOfficialRootFileEvent(rootPath, filePath) {
    const event = resolveUbisoftOfficialSpoolEvent(rootPath, filePath);
    if (!event) return false;

    const baseName = path.basename(event.targetPath).toLowerCase();
    if (!baseName.endsWith(".spool")) {
      return true;
    }

    const rel = event.relativeSegments;
    if (rel.length !== 2 || !/^\d+\.spool$/i.test(String(rel[1] || ""))) {
      return true;
    }

    const appid = String(path.basename(baseName, ".spool") || "").trim();
    if (!appid || hasPlatformVariantAtSource(appid, "ubisoft-official", path.dirname(event.targetPath))) {
      return true;
    }

    watcherLogger.info("ubisoft-official:live-discovery", {
      root: event.spoolRoot,
      appid,
      userId: rel[0] || null,
      spoolFilePath: event.targetPath,
    });

    try {
      await scanRootOnce(event.spoolRoot, {
        suppressInitialNotify: true,
        promoteInitialNotifyAppIds: [appid],
      });
    } catch (err) {
      watcherLogger.warn("ubisoft-official:live-discovery-failed", {
        root: event.spoolRoot,
        appid,
        error: err?.message || String(err),
      });
    }

    return true;
  }

  function handleUbisoftOfficialRootDirEvent(rootPath, dirPath, scheduleScan) {
    const event = resolveUbisoftOfficialSpoolEvent(rootPath, dirPath);
    if (!event) return false;

    const rel = event.relativeSegments;
    const userId =
      rel.length && /^[0-9a-f-]+$/i.test(String(rel[0] || ""))
        ? String(rel[0] || "")
        : "";
    const shouldSchedule = !rel.length || (rel.length === 1 && !!userId);

    watcherLogger.info("ubisoft-official:root-dir-discovered", {
      root: event.spoolRoot,
      userId: userId || null,
      relativePath: rel.join(path.sep),
      scheduled: shouldSchedule,
    });

    if (shouldSchedule && typeof scheduleScan === "function") {
      scheduleScan();
    }
    return true;
  }

  async function handleGogOfficialRootFileEvent(rootPath, filePath) {
    const event = resolveGogOfficialApplicationsEvent(rootPath, filePath);
    if (!event) return false;

    const baseName = path.basename(event.targetPath).toLowerCase();
    if (baseName !== GAMEPLAY_DB_NAME) {
      return true;
    }

    const rel = event.relativeSegments;
    if (
      rel.length !== 4 ||
      String(rel[1] || "").toLowerCase() !== "gameplay" ||
      String(rel[3] || "").toLowerCase() !== GAMEPLAY_DB_NAME
    ) {
      return true;
    }

    let gameplayEntries = [];
    try {
      gameplayEntries = listGogOfficialGameplayEntries(event.applicationsRoot, { sourceContexts });
    } catch (err) {
      watcherLogger.warn("gog-official:live-scan-failed", {
        root: event.applicationsRoot,
        file: event.targetPath,
        error: err?.message || String(err),
      });
      return true;
    }

    const normalizedTarget = normalizePathForMetaMatch(event.targetPath);
    const matchedEntry = gameplayEntries.find((entry) => {
      const candidate = String(entry?.gameplayDbPath || "").trim();
      return (
        candidate &&
        normalizePathForMetaMatch(candidate) === normalizedTarget
      );
    });
    if (!matchedEntry) {
      return true;
    }

    const productId = String(matchedEntry.productId || "").trim();
    if (!productId || hasPlatformVariantAtSource(productId, "gog-official", matchedEntry.gameplayDir)) {
      return true;
    }

    watcherLogger.info("gog-official:live-discovery", {
      root: event.applicationsRoot,
      productId,
      clientId: matchedEntry.clientId || null,
      userId: matchedEntry.userId || null,
      gameplayDbPath: matchedEntry.gameplayDbPath || event.targetPath,
    });

    try {
      await scanRootOnce(event.applicationsRoot, {
        suppressInitialNotify: true,
        promoteInitialNotifyAppIds: [productId],
      });
    } catch (err) {
      watcherLogger.warn("gog-official:live-discovery-failed", {
        root: event.applicationsRoot,
        productId,
        error: err?.message || String(err),
      });
    }

    return true;
  }

  function handleGogOfficialRootDirEvent(rootPath, dirPath, scheduleScan) {
    const event = resolveGogOfficialApplicationsEvent(rootPath, dirPath);
    if (!event) return false;

    const rel = event.relativeSegments;
    const clientId =
      rel.length && /^[0-9]+$/.test(String(rel[0] || "")) ? String(rel[0]) : "";
    if (!clientId) {
      return true;
    }

    const product = resolveGogGalaxyProductByClientId(clientId, { sourcePath: event.applicationsRoot, sourceContexts });
    const productId = String(product?.productId || "").trim();
    const hasOfficialVariant =
      productId && (process.platform === "win32" ? hasPlatformVariant(productId, "gog-official") :
        getConfigMetas(productId).some(meta => normalizePlatform(meta.platform) === "gog-official" &&
          require("./platform-source-paths").within(event.applicationsRoot, meta.save_path || "")));
    const secondSegment = String(rel[1] || "").toLowerCase();
    const shouldSchedule =
      !hasOfficialVariant &&
      (rel.length === 1 ||
        secondSegment === "gameplay" ||
        secondSegment === "storage");

    watcherLogger.info("gog-official:root-dir-discovered", {
      root: event.applicationsRoot,
      clientId,
      productId: productId || null,
      title: product?.title || null,
      relativePath: rel.join(path.sep),
      hasOfficialVariant,
      scheduled: shouldSchedule,
    });

    if (shouldSchedule && typeof scheduleScan === "function") {
      scheduleScan();
    }
    return true;
  }

  function parseSteamOfficialBinInfo(filePath) {
    if (!filePath) return null;
    const base = path.basename(filePath);
    const schemaMatch = base.match(/^UserGameStatsSchema_(\d+)\.bin$/i);
    if (schemaMatch) {
      const appid = schemaMatch[1];
      return {
        appid,
        kind: "schema",
        statsDir: path.dirname(filePath),
        schemaBinPath: filePath,
        userBinPath: null,
      };
    }
    const userMatch = base.match(/^UserGameStats_(\d+)_(\d+)\.bin$/i);
    if (userMatch) {
      const accountId = userMatch[1];
      const appid = userMatch[2];
      return {
        appid,
        accountId,
        kind: "user",
        statsDir: path.dirname(filePath),
        schemaBinPath: path.join(
          path.dirname(filePath),
          `UserGameStatsSchema_${appid}.bin`,
        ),
        userBinPath: filePath,
      };
    }
    return null;
  }

  function getSteamOfficialMetaByAppId(appid) {
    const metas = getConfigMetas(appid);
    return metas.find((meta) => isSteamOfficialMeta(meta)) || null;
  }

  function hasSteamOfficialSchema(appid) {
    const meta = getSteamOfficialMetaByAppId(appid);
    if (meta) {
      const schemaPath = resolveAchievementsSchemaPath(meta);
      if (schemaPath && fs.existsSync(schemaPath)) return true;
    }
    const fallback = path.join(
      configsDir,
      "schema",
      "steam-official",
      String(appid),
      "achievements.json",
    );
    return fs.existsSync(fallback);
  }

  function shouldSkipSteamOfficialGeneration(appid) {
    const meta = getSteamOfficialMetaByAppId(appid);
    return !!meta && hasSteamOfficialSchema(appid);
  }

  function resolveGpdPathForMeta(meta) {
    if (!meta) return "";
    const direct = typeof meta.gpd_path === "string" ? meta.gpd_path : "";
    const expectedBase = getExpectedXeniaGpdBaseName(meta);
    if (
      direct &&
      fs.existsSync(direct) &&
      (!expectedBase || path.basename(direct).toLowerCase() === expectedBase)
    ) {
      return direct;
    }
    const base = meta.save_path || "";
    const appid = String(meta.appid || "").trim();
    if (base && appid) {
      const candidate = path.join(base, `${appid}.gpd`);
      if (fs.existsSync(candidate)) return candidate;
      try {
        const files = fs.readdirSync(base);
        const found = files.find(
          (f) => f.toLowerCase() === `${appid.toLowerCase()}.gpd`,
        );
        if (found) return path.join(base, found);
      } catch {}
    }
    if (base && !appid) {
      try {
        const files = fs.readdirSync(base);
        const found = files.find((f) => f.toLowerCase().endsWith(".gpd"));
        if (found) return path.join(base, found);
      } catch {}
    }
    return base && appid ? path.join(base, `${appid}.gpd`) : "";
  }

  function resolveRpcs3TrophyDirForMeta(meta) {
    if (!meta) return "";
    const direct =
      typeof meta.trophy_path === "string"
        ? meta.trophy_path
        : typeof meta.trophy_dir === "string"
          ? meta.trophy_dir
          : "";
    if (direct && fs.existsSync(direct)) return direct;
    const base = meta.save_path || "";
    if (base && fs.existsSync(base)) return base;
    return direct || base || "";
  }

  function resolvePs4TrophyDirForMeta(meta) {
    if (!meta) return "";
    const npcommid = String(meta.shadps4_npcommid || "").trim();
    if (npcommid) {
      const modernRoot = resolveShadPs4RootForMeta(meta);
      const modernSchema = modernRoot
        ? path.join(modernRoot, "trophy", npcommid)
        : "";
      if (modernSchema && fs.existsSync(modernSchema)) return modernSchema;
    }
    const schemaPath =
      typeof meta.shadps4_schema_path === "string"
        ? meta.shadps4_schema_path
        : "";
    if (schemaPath && fs.existsSync(schemaPath)) return schemaPath;
    const direct =
      typeof meta.trophy_path === "string"
        ? meta.trophy_path
        : typeof meta.save_path === "string"
          ? meta.save_path
          : "";
    if (direct) {
      try {
        const stat = fs.statSync(direct);
        if (stat.isFile()) return schemaPath || "";
      } catch {}
    }
    if (direct && fs.existsSync(direct)) return direct;
    return direct || "";
  }

  function resolveShadPs4RootForMeta(meta) {
    const candidates = [
      meta?.shadps4_schema_path,
      meta?.trophy_path,
      meta?.shadps4_progress_path,
      meta?.save_path,
      meta?.config_path,
    ].filter(Boolean);
    const envRoot =
      process.env.APPDATA && path.join(process.env.APPDATA, "shadPS4");
    if (envRoot) candidates.push(envRoot);

    for (const candidate of candidates) {
      const raw = String(candidate || "");
      if (!raw) continue;
      const parts = raw.split(/[\\/]+/);
      for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i]?.toLowerCase() !== "shadps4") continue;
        const root = parts.slice(0, i + 1).join(path.sep);
        if (root && fs.existsSync(root)) return root;
      }
      if (path.basename(raw).toLowerCase() === "user" && fs.existsSync(raw)) {
        return raw;
      }
    }
    return "";
  }

  function getPs4NpCommIdFromProgressPath(filePath) {
    const base = path.basename(String(filePath || ""));
    const match = base.match(/^(NP[A-Z0-9_]+)\.xml$/i);
    return match ? match[1] : "";
  }

  function isPs4ProgressXmlPath(filePath) {
    const npcommid = getPs4NpCommIdFromProgressPath(filePath);
    if (!npcommid) return false;
    const parts = String(filePath || "").split(/[\\/]+/);
    const len = parts.length;
    return (
      len >= 4 &&
      parts[len - 2]?.toLowerCase() === "trophy" &&
      Boolean(parts[len - 3]) &&
      parts[len - 4]?.toLowerCase() === "home"
    );
  }

  function getPs4UserIdFromProgressPath(filePath) {
    if (!isPs4ProgressXmlPath(filePath)) return "";
    const parts = String(filePath || "").split(/[\\/]+/);
    return String(parts[parts.length - 3] || "").trim();
  }

  function getPs4ProgressFileMtimeMs(progressPath) {
    try {
      return fs.statSync(progressPath).mtimeMs || 0;
    } catch {
      return 0;
    }
  }

  function collectPs4ProgressFiles(root, npcommid, preferredUser = "") {
    const normalizedNpCommId = String(npcommid || "").trim();
    if (!root || !normalizedNpCommId) return [];
    const homeDir = path.join(root, "home");
    const seen = new Set();
    const out = [];
    const addCandidate = (userId, progressPath) => {
      if (!userId || !progressPath || !fs.existsSync(progressPath)) return;
      const key = path.normalize(progressPath).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        userId: String(userId),
        progressPath,
        mtimeMs: getPs4ProgressFileMtimeMs(progressPath),
        preferred: Boolean(
          preferredUser && String(userId) === String(preferredUser),
        ),
      });
    };
    if (preferredUser) {
      addCandidate(
        preferredUser,
        path.join(
          homeDir,
          preferredUser,
          "trophy",
          `${normalizedNpCommId}.xml`,
        ),
      );
    }
    try {
      for (const ent of fs.readdirSync(homeDir, { withFileTypes: true })) {
        if (!ent.isDirectory() || !ent.name) continue;
        addCandidate(
          ent.name,
          path.join(homeDir, ent.name, "trophy", `${normalizedNpCommId}.xml`),
        );
      }
    } catch {}
    out.sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
      if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
      return String(a.userId).localeCompare(String(b.userId), undefined, {
        numeric: true,
        sensitivity: "base",
      });
    });
    return out;
  }

  function selectPs4ProgressFile(
    root,
    npcommid,
    preferredUser = "",
    direct = "",
  ) {
    const candidates = collectPs4ProgressFiles(root, npcommid, preferredUser);
    if (direct && fs.existsSync(direct)) {
      const directUser = getPs4UserIdFromProgressPath(direct) || preferredUser;
      const directKey = path.normalize(direct).toLowerCase();
      if (
        !candidates.some(
          (candidate) =>
            path.normalize(candidate.progressPath).toLowerCase() === directKey,
        )
      ) {
        candidates.push({
          userId: directUser,
          progressPath: direct,
          mtimeMs: getPs4ProgressFileMtimeMs(direct),
          preferred: Boolean(
            preferredUser && String(directUser) === String(preferredUser),
          ),
        });
      }
      candidates.sort((a, b) => {
        if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
        if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
        return String(a.userId).localeCompare(String(b.userId), undefined, {
          numeric: true,
          sensitivity: "base",
        });
      });
    }
    return candidates[0] || null;
  }

  function resolvePs4ProgressPathForMeta(meta) {
    if (!meta) return "";
    const direct =
      typeof meta.shadps4_progress_path === "string" &&
      meta.shadps4_progress_path
        ? meta.shadps4_progress_path
        : typeof meta.save_path === "string" && meta.save_path
          ? meta.save_path
          : "";
    const npcommid = String(meta.shadps4_npcommid || "").trim();
    const schemaDir = resolvePs4TrophyDirForMeta(meta);
    if (!npcommid) {
      if (direct) {
        try {
          const stat = fs.statSync(direct);
          if (stat.isFile()) return direct;
        } catch {}
      }
      return "";
    }
    const root =
      resolveShadPs4RootForMeta(meta) ||
      (schemaDir ? path.dirname(path.dirname(schemaDir)) : "");
    if (!root) {
      if (direct) {
        try {
          const stat = fs.statSync(direct);
          if (stat.isFile()) return direct;
        } catch {}
      }
      return "";
    }
    const preferredUser = String(meta.shadps4_user_id || "").trim();
    const selected = selectPs4ProgressFile(
      root,
      npcommid,
      preferredUser,
      direct,
    );
    return selected?.progressPath || "";
  }

  function resolveTropusrPathForMeta(meta) {
    const trophyDir = resolveRpcs3TrophyDirForMeta(meta);
    if (!trophyDir) return "";
    const direct = path.join(trophyDir, "TROPUSR.DAT");
    if (fs.existsSync(direct)) return direct;
    try {
      const files = fs.readdirSync(trophyDir);
      const found = files.find((f) => f.toLowerCase() === "tropusr.dat");
      if (found) return path.join(trophyDir, found);
    } catch {}
    return direct;
  }

  async function handleSteamOfficialBinEvent(info, options = {}) {
    if (!info?.appid) return null;
    const appid = String(info.appid);
    const statsDir = info.statsDir || "";
    if (isAppIdBlacklisted(appid, "steam-official")) {
      pendingSteamOfficial.delete(appid);
      watcherLogger.info("steam-official:skip-blacklisted", {
        appid,
        source: "file-event",
      });
      return { skipped: true, appid, reason: "blacklisted" };
    }
    const preferredAccountId = getPreferredSteamOfficialAccountId();
    if (
      preferredAccountId &&
      info?.kind === "user" &&
      String(info?.accountId || "") !== preferredAccountId
    ) {
      watcherLogger.info("steam-official:skip-nonselected-account", {
        appid,
        accountId: info?.accountId || null,
        preferredAccountId,
      });
      return { skipped: true, appid };
    }
    if (shouldSkipSteamOfficialGeneration(appid)) {
      pendingSteamOfficial.delete(appid);
      watcherLogger.info("steam-official:skip-existing", { appid });
      return { skipped: true, appid };
    }

    const schemaBinPath = info.schemaBinPath || "";
    if (!schemaBinPath || !fs.existsSync(schemaBinPath)) {
      if (!pendingSteamOfficial.has(appid)) {
        pendingSteamOfficial.set(appid, {
          statsDir,
          firstSeen: Date.now(),
        });
        watcherLogger.info("steam-official:pending-schema", {
          appid,
          statsDir,
        });
      }
      return { pending: true, appid };
    }

    const progressTask = { appid, forcePlatform: "steam-official" };
    const externalProgress =
      typeof options?.onGenerationProgress === "function"
        ? options.onGenerationProgress
        : null;
    const progressReporter = externalProgress
      ? null
      : createGenerationBatchReporter([progressTask], {
          fallbackItemName: appid,
          deferStartUntilVisible: true,
          usePhaseOnlyDetails: true,
        });
    const onGenerationProgress = (progress = {}) => {
      if (externalProgress) {
        externalProgress(progress);
        return;
      }
      progressReporter?.updateTask(progressTask, 0, progress);
    };

    let result = null;
    try {
      result = await generateConfigFromAppcacheBin(
        statsDir,
        schemaBinPath,
        configsDir,
        {
          bootMode,
          preferredAccountId,
          onGenerationProgress,
          shouldSkipAppId: (candidateAppId) =>
            isAppIdBlacklisted(candidateAppId, "steam-official"),
        },
      );
    } catch (err) {
      progressReporter?.finish("failed", err?.message || "");
      throw err;
    }
    if (!result) return null;
    if (result.skipped) {
      progressReporter?.updateTask(progressTask, 0, {
        appid,
        itemName: appid,
        phase: "skipped",
        detail: result.reason || "blacklisted",
      });
      progressReporter?.finish("success", "");
      pendingSteamOfficial.delete(appid);
      return result;
    }
    if (
      progressReporter &&
      (result.created || result.schemaUpdated || result.configUpdated)
    ) {
      progressReporter.settleTask(progressTask, 0, result);
      progressReporter.finish("success", "");
    }
    pendingSteamOfficial.delete(appid);
    await indexExistingConfigsSync();
    knownAppIds.add(appid);
    attachSaveWatcherForAppId(appid, { suppressInitialNotify: false });
    await invalidateDashboardSummaryForSchemaResults(
      result,
      "steam-official-schema-updated",
    );
    broadcastAll("configs:changed");
    broadcastAll("refresh-achievements-table");
    return result;
  }

  async function discoverGpdFilesUnder(
    root,
    maxDepth = 4,
    yieldIfNeeded,
    shouldSkipPath = null,
  ) {
    const results = [];
    async function walk(dir, depth = 0) {
      if (depth > maxDepth) return;
      if (typeof shouldSkipPath === "function" && shouldSkipPath(dir)) return;
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isFile() && ent.name.toLowerCase().endsWith(".gpd")) {
          results.push(full);
        } else if (ent.isDirectory()) {
          await walk(full, depth + 1);
        }
        if (yieldIfNeeded) await yieldIfNeeded();
      }
    }
    await walk(root, 0);
    return results;
  }

  async function discoverRpcs3TrophyDirsUnder(
    root,
    maxDepth = 4,
    yieldIfNeeded,
    shouldSkipPath = null,
  ) {
    const results = [];
    async function hasStandardTrophyPair(dir) {
      try {
        const [schemaStat, progressStat] = await Promise.all([
          fsp.stat(path.join(dir, "TROPCONF.SFM")),
          fsp.stat(path.join(dir, "TROPUSR.DAT")),
        ]);
        return schemaStat.isFile() && progressStat.isFile();
      } catch {
        // Keep the existing case-insensitive directory scan as a fallback for
        // non-standard casing and layouts.
        return false;
      }
    }
    async function walk(dir, depth = 0) {
      if (depth > maxDepth) return;
      if (typeof shouldSkipPath === "function" && shouldSkipPath(dir)) return;
      const baseName = path.basename(dir || "").toLowerCase();
      if (isRpcs3TempFolderName(baseName)) return;
      if (
        /^npwr[0-9a-z_]+$/i.test(baseName) &&
        (await hasStandardTrophyPair(dir))
      ) {
        results.push(dir);
        return;
      }
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      let hasConf = false;
      let hasUsr = false;
      for (const ent of entries) {
        if (!ent.isFile()) continue;
        const name = ent.name.toLowerCase();
        if (name === "tropconf.sfm") hasConf = true;
        if (name === "tropusr.dat") hasUsr = true;
        if (yieldIfNeeded) await yieldIfNeeded();
      }
      if (hasConf && hasUsr) {
        results.push(dir);
        return;
      }
      for (const ent of entries) {
        if (ent.isDirectory()) {
          await walk(path.join(dir, ent.name), depth + 1);
        }
        if (yieldIfNeeded) await yieldIfNeeded();
      }
    }
    await walk(root, 0);
    return results;
  }

  async function discoverPs4TrophyDirsUnder(
    root,
    maxDepth = 4,
    yieldIfNeeded,
    shouldSkipPath = null,
  ) {
    const results = [];
    async function walk(dir, depth = 0) {
      if (depth > maxDepth) return;
      if (typeof shouldSkipPath === "function" && shouldSkipPath(dir)) return;
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      let hasTrop = false;
      let hasIcons = false;
      let hasXml = false;
      for (const ent of entries) {
        const name = ent.name.toLowerCase();
        const entryPath = path.join(dir, ent.name);
        if (typeof shouldSkipPath === "function" && shouldSkipPath(entryPath)) {
          continue;
        }
        if (ent.isDirectory() && name === "trophyfiles") {
          const t0 = path.join(dir, ent.name, "trophy00");
          const xml = path.join(t0, "Xml", "TROP.XML");
          if (fs.existsSync(xml)) {
            results.push(path.join(t0));
            return;
          }
        }
        if (ent.isFile() && name === "trop.xml") {
          hasTrop = true;
        } else if (ent.isDirectory() && name === "xml") {
          hasXml = true;
        } else if (ent.isDirectory() && name === "icons") {
          hasIcons = true;
        }
        if (yieldIfNeeded) await yieldIfNeeded();
      }
      if (hasTrop && hasXml) {
        results.push(dir);
        return;
      }
      for (const ent of entries) {
        if (ent.isDirectory()) {
          await walk(path.join(dir, ent.name), depth + 1);
        }
        if (yieldIfNeeded) await yieldIfNeeded();
      }
    }
    await walk(root, 0);
    return results;
  }

  function getLegacyPs4AppIdFromTrophyDir(trophyDir) {
    const parts = String(trophyDir || "").split(/[\\/]+/);
    for (let i = parts.length - 1; i >= 0; i--) {
      if (/^CUSA\d+$/i.test(parts[i] || "")) return parts[i];
    }
    return "";
  }

  function readPs4NpCommIdFromTrophyDir(trophyDir) {
    const xmlDir = path.join(trophyDir || "", "Xml");
    const candidates = [
      path.join(xmlDir, "TROP.XML"),
      path.join(xmlDir, "TROP_01.XML"),
      path.join(xmlDir, "TROPCONF.XML"),
    ];
    for (const candidate of candidates) {
      const npcommid = readSimpleXmlTag(candidate, "npcommid");
      if (npcommid) return npcommid;
    }
    return "";
  }

  function readPs4TitleFromSchemaDir(schemaDir) {
    const xmlPath = path.join(schemaDir || "", "Xml", "TROP.XML");
    if (!xmlPath || !fs.existsSync(xmlPath)) return { title: "", npcommid: "" };
    try {
      const parsed = parsePs4TrophySetDir(schemaDir);
      return {
        title: parsed?.title || "",
        npcommid: parsed?.npcommid || path.basename(schemaDir || ""),
      };
    } catch {
      return { title: "", npcommid: path.basename(schemaDir || "") };
    }
  }

  function buildShadPs4LogNpCommMap(root) {
    const map = new Map();
    const logPath = path.join(root || "", "log", "shad_log.txt");
    if (!logPath || !fs.existsSync(logPath)) return map;
    let raw = "";
    try {
      raw = fs.readFileSync(logPath, "utf8");
    } catch {
      return map;
    }
    let current = null;
    for (const line of raw.split(/\r?\n/)) {
      const gameMatch = line.match(/Game id:\s*(CUSA\d+)\s+Title:\s*(.+)$/i);
      if (gameMatch) {
        current = {
          appid: gameMatch[1],
          title: String(gameMatch[2] || "").trim(),
        };
        continue;
      }
      const npMatch = line.match(
        /Successfully extracted .* for (NP[A-Z0-9_]+)/i,
      );
      if (npMatch && current) {
        map.set(npMatch[1].toLowerCase(), { ...current, npcommid: npMatch[1] });
      }
    }
    return map;
  }

  function normalizeShadPs4TitleKey(value) {
    return String(value || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[®™©]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function buildShadPs4LogTitleMap(root) {
    const map = new Map();
    const logPath = path.join(root || "", "log", "shad_log.txt");
    if (!logPath || !fs.existsSync(logPath)) return map;
    let raw = "";
    try {
      raw = fs.readFileSync(logPath, "utf8");
    } catch {
      return map;
    }
    for (const line of raw.split(/\r?\n/)) {
      const gameMatch = line.match(/Game id:\s*(CUSA\d+)\s+Title:\s*(.+)$/i);
      if (!gameMatch) continue;
      const title = String(gameMatch[2] || "").trim();
      const key = normalizeShadPs4TitleKey(title);
      if (!key) continue;
      map.set(key, {
        appid: gameMatch[1],
        title,
      });
    }
    return map;
  }

  function readSimpleXmlTag(filePath, tagName) {
    if (!filePath || !fs.existsSync(filePath)) return "";
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const match = raw.match(
        new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i"),
      );
      return match ? String(match[1] || "").trim() : "";
    } catch {
      return "";
    }
  }

  function buildShadPs4LegacyNpCommMap(root) {
    const map = new Map();
    const gameData = path.join(root || "", "game_data");
    if (!gameData || !fs.existsSync(gameData)) return map;
    let games = [];
    try {
      games = fs.readdirSync(gameData, { withFileTypes: true });
    } catch {
      return map;
    }
    for (const game of games) {
      if (!game.isDirectory() || !/^CUSA\d+$/i.test(game.name)) continue;
      const trophyFiles = path.join(gameData, game.name, "TrophyFiles");
      let trophyDirs = [];
      try {
        trophyDirs = fs
          .readdirSync(trophyFiles, { withFileTypes: true })
          .filter((ent) => ent.isDirectory())
          .map((ent) => path.join(trophyFiles, ent.name));
      } catch {
        trophyDirs = [];
      }
      for (const trophyDir of trophyDirs) {
        const xmlDir = path.join(trophyDir, "Xml");
        const candidates = [
          path.join(xmlDir, "TROP.XML"),
          path.join(xmlDir, "TROPCONF.XML"),
        ];
        const xmlPath = candidates.find((candidate) =>
          fs.existsSync(candidate),
        );
        if (!xmlPath) continue;
        const npcommid = readSimpleXmlTag(xmlPath, "npcommid");
        if (!npcommid) continue;
        map.set(npcommid.toLowerCase(), {
          appid: game.name,
          title: readSimpleXmlTag(xmlPath, "title-name"),
          npcommid,
        });
      }
    }
    return map;
  }

  async function discoverModernPs4TrophySetsUnder(root, yieldIfNeeded) {
    const results = [];
    const schemaRoot = path.join(root || "", "trophy");
    if (!schemaRoot || !fs.existsSync(schemaRoot)) return results;
    const legacyMap = buildShadPs4LegacyNpCommMap(root);
    const logMap = buildShadPs4LogNpCommMap(root);
    const logTitleMap = buildShadPs4LogTitleMap(root);
    let entries = [];
    try {
      entries = await fsp.readdir(schemaRoot, { withFileTypes: true });
    } catch {
      return results;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || !/^NP[A-Z0-9_]+$/i.test(ent.name)) continue;
      const npcommid = ent.name;
      const schemaDir = path.join(schemaRoot, ent.name);
      const xmlPath = path.join(schemaDir, "Xml", "TROP.XML");
      if (!fs.existsSync(xmlPath)) continue;
      const schemaInfo = readPs4TitleFromSchemaDir(schemaDir);
      const mapped =
        logMap.get(npcommid.toLowerCase()) ||
        legacyMap.get(npcommid.toLowerCase()) ||
        logTitleMap.get(normalizeShadPs4TitleKey(schemaInfo.title)) ||
        null;
      const progressFiles = collectPs4ProgressFiles(root, npcommid);
      results.push({
        npcommid,
        appid: mapped?.appid || npcommid,
        title: schemaInfo.title || mapped?.title || npcommid,
        schemaDir,
        progressFiles,
      });
      if (yieldIfNeeded) await yieldIfNeeded();
    }
    return results;
  }

  function recordExistingSavePath(appid, dir) {
    if (!dir) return;
    const key = String(appid);
    if (!configSavePathIndex.has(key)) configSavePathIndex.set(key, new Set());
    configSavePathIndex.get(key).add(dir);
  }

  function markPendingSavePath(appid, dir) {
    if (!dir) return;
    const key = String(appid);
    if (!pendingSavePathIndex.has(key))
      pendingSavePathIndex.set(key, new Set());
    pendingSavePathIndex.get(key).add(dir);
  }

  function clearPendingSavePath(appid, dir) {
    if (!dir) return;
    const key = String(appid);
    if (!pendingSavePathIndex.has(key)) return;
    const bucket = pendingSavePathIndex.get(key);
    bucket.delete(dir);
    if (bucket.size === 0) pendingSavePathIndex.delete(key);
  }

  function clearPendingForTasks(tasks) {
    if (!Array.isArray(tasks)) return;
    for (const task of tasks) {
      if (task?.normalizedPath) {
        clearPendingSavePath(task.appid, task.normalizedPath);
      }
    }
  }

  function getBlockedFoldersSet() {
    if (blockedFoldersCache instanceof Set) {
      return new Set(blockedFoldersCache);
    }
    const prefs = readPrefsSafe();
    const blockedArr = Array.isArray(prefs.blockedWatchedFolders)
      ? prefs.blockedWatchedFolders
      : [];
    const blocked = new Set(DEFAULT_BLOCKED_SET);
    blockedArr
      .map((dir) => {
        try {
          return fs.realpathSync(dir);
        } catch {
          return dir;
        }
      })
      .filter(Boolean)
      .forEach((dir) => blocked.add(dir));
    blockedFoldersCache = new Set(blocked);
    return new Set(blockedFoldersCache);
  }

  function isNormalizedPathBlocked(candidate, blockedFolders = null) {
    if (!candidate) return false;
    const blocked =
      blockedFolders instanceof Set ? blockedFolders : getBlockedFoldersSet();
    for (const blockedRoot of blocked) {
      if (DEFAULT_BLOCKED_SET.has(blockedRoot)) {
        try {
          if (!path.relative(blockedRoot, candidate)) return true;
        } catch {}
        continue;
      }
      if (isPathInsideRoot(blockedRoot, candidate)) return true;
    }
    return false;
  }

  function isPathBlocked(candidatePath, blockedFolders = null) {
    return isNormalizedPathBlocked(
      normalizePrefPath(candidatePath),
      blockedFolders,
    );
  }

  function saveBlockedFolders(list) {
    const uniq = Array.from(
      new Set((list || []).filter(Boolean).map(normalizePrefPath)),
    );
    try {
      if (persistPreferences) {
        persistPreferences({ blockedWatchedFolders: uniq });
        blockedFoldersCache = null;
        return getBlockedFoldersSet();
      }
      const prefs = readPrefsSafe();
      writeJsonAtomicSync(
        preferencesPath,
        { ...prefs, blockedWatchedFolders: uniq },
        { backup: true },
      );
      blockedFoldersCache = null;
      return getBlockedFoldersSet();
    } catch (err) {
      watcherLogger.error("folders:block-save-failed", {
        error: err?.message || String(err),
      });
      return new Set(uniq);
    }
  }

  // --- helpers ---
  function broadcastAll(channel, payload) {
    for (const win of BrowserWindow.getAllWindows()) {
      try {
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send(channel, payload);
        }
      } catch {}
    }
  }

  const BOOT_WATCHER_PROGRESS_ID = "boot-watchers";
  let bootWatcherProgressStarted = false;
  let bootWatcherProgressLastEmitAt = 0;

  function clampBootProgressPercent(value, fallback = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    if (n <= 0) return 0;
    if (n >= 100) return 100;
    return Math.round(n);
  }

  function getBootProgressPercent(current, total, fallback = 0) {
    const c = Number(current);
    const t = Number(total);
    if (!Number.isFinite(c) || !Number.isFinite(t) || t <= 0) {
      return clampBootProgressPercent(fallback, 0);
    }
    return clampBootProgressPercent((Math.max(0, c) / t) * 100, fallback);
  }

  function getBootProgressItemName(value) {
    const text = String(value || "").trim();
    if (!text) return "";
    try {
      return path.basename(text) || text;
    } catch {
      return text;
    }
  }

  function broadcastBootWatcherProgress(channel, patch = {}) {
    const status =
      patch.status ||
      (channel === "generation:progress:end" ? "success" : "running");
    broadcastAll(channel, {
      id: BOOT_WATCHER_PROGRESS_ID,
      kind: "boot-background",
      scope: "boot",
      status,
      phase: "waitingForUi",
      itemName: "",
      current: 0,
      total: 0,
      percent: 0,
      ...patch,
    });
  }

  function startBootWatcherProgress(patch = {}) {
    bootWatcherProgressStarted = true;
    bootWatcherProgressLastEmitAt = Date.now();
    broadcastBootWatcherProgress("generation:progress:start", patch);
  }

  function updateBootWatcherProgress(patch = {}, options = {}) {
    const now = Date.now();
    if (!bootWatcherProgressStarted) {
      startBootWatcherProgress(patch);
      return;
    }
    if (options.force !== true && now - bootWatcherProgressLastEmitAt < 500) {
      return;
    }
    bootWatcherProgressLastEmitAt = now;
    broadcastBootWatcherProgress("generation:progress:update", patch);
  }

  function finishBootWatcherProgress(status = "success", patch = {}) {
    if (!bootWatcherProgressStarted) {
      startBootWatcherProgress(patch);
    }
    broadcastBootWatcherProgress("generation:progress:end", {
      ...patch,
      status,
    });
    bootWatcherProgressStarted = false;
  }

  function waitForMainWindowReady(timeoutMs = 4000) {
    return new Promise((resolve) => {
      let win = global.mainWindow;
      if (!win || win.isDestroyed?.()) {
        try {
          win =
            BrowserWindow.getAllWindows().find((w) => {
              try {
                const url = w?.webContents?.getURL?.() || "";
                return url.includes("index.html");
              } catch {
                return false;
              }
            }) || BrowserWindow.getAllWindows()[0];
        } catch {
          win = null;
        }
      }
      if (!win || win.isDestroyed?.()) return resolve(false);
      try {
        if (!win.webContents.isLoading()) return resolve(true);
      } catch {
        return resolve(false);
      }

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve(true);
      };
      const timeout = setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        resolve(false);
      }, timeoutMs);
      const cleanup = () => {
        try {
          win.webContents.removeListener("did-finish-load", finish);
        } catch {}
        clearTimeout(timeout);
      };
      try {
        win.webContents.once("did-finish-load", finish);
      } catch {
        cleanup();
        resolve(false);
      }
    });
  }

  function makeDebounce(fn, ms) {
    let t = null;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  const debounceConfigsChanged = makeDebounce(() => {
    try {
      broadcastAll("configs:changed");
    } catch {}
  }, 2600);

  const debounceRefreshAchievementsTable = makeDebounce(() => {
    try {
      broadcastAll("refresh-achievements-table");
    } catch {}
  }, 2600);

  function emitDashboardRefresh(request = null) {
    const payload = normalizeDashboardRefreshRequest(request);
    if (typeof requestDashboardRefresh === "function") {
      requestDashboardRefresh(payload);
      return;
    }
    try {
      broadcastAll("dashboard:refresh", payload);
    } catch {}
  }

  async function invalidateDashboardSummaryForSchemaResults(
    results,
    reason = "watcher-schema-updated",
  ) {
    if (typeof onDashboardSummaryInvalidate !== "function") return [];
    const names = Array.from(
      new Set(
        (Array.isArray(results) ? results : [results])
          .filter((result) => result?.schemaUpdated === true)
          .map((result) => String(result?.name || "").trim())
          .filter(Boolean),
      ),
    );
    await Promise.all(
      names.map(async (configName) => {
        try {
          await onDashboardSummaryInvalidate(configName, reason);
        } catch (error) {
          watcherLogger.warn("dashboard-summary:schema-invalidate-failed", {
            config: configName,
            reason,
            error: error?.message || String(error),
          });
        }
      }),
    );
    return names;
  }

  const dashboardPauseOwners = new Set();
  function pauseDashboardPoll(state = true, owner = "legacy") {
    const before = dashboardPauseOwners.size > 0;
    if (state) dashboardPauseOwners.add(owner); else dashboardPauseOwners.delete(owner);
    const after = dashboardPauseOwners.size > 0;
    if (before !== after) try { broadcastAll("dashboard:poll-pause", after); } catch {}
  }

  let bootIndexingPromise = null;
  async function indexExistingConfigsSync(options = {}) {
    const forceAsync = options?.forceAsync === true;
    const commitIndex = (next) => {
      existingConfigIds.clear();
      configIndex.clear();
      ps4NpCommIndex.clear();
      configPlatformPresence.clear();
      configSavePathIndex.clear();
      tenokeIds.clear();
      persistedTenoke.clear();
      seededInitialConfigs.clear();

      for (const id of next.existingConfigIds) existingConfigIds.add(id);
      for (const [appid, metas] of next.configIndex.entries()) {
        configIndex.set(appid, metas);
      }
      for (const [npcommid, metas] of next.ps4NpCommIndex.entries()) {
        ps4NpCommIndex.set(npcommid, metas);
      }
      for (const [appid, set] of next.configPlatformPresence.entries()) {
        configPlatformPresence.set(appid, set);
      }
      for (const [appid, set] of next.configSavePathIndex.entries()) {
        configSavePathIndex.set(appid, set);
      }
      for (const id of next.tenokeIds) tenokeIds.add(id);
      for (const id of next.persistedTenoke) persistedTenoke.add(id);
      recompProgressDiscovery.prune([...next.configIndex.values()].flat().filter((meta) => meta.platform === "x360recomp").map((meta) => meta.name));
    };

    const addFromConfigFile = (next, fileName, data) => {
      const appid = String(
        data?.appid || data?.appId || data?.steamAppId || "",
      ).trim();
      const platform = normalizePlatform(integrationPlatform(data)) || "steam";
      const isValidId =
        appid &&
        (platform === "rpcs3" ||
          platform === "shadps4" ||
          (platform === "ps4recomp" && /^[a-z0-9._-]+$/.test(appid)) ||
          (platform === "ps3recomp" && /^NPWR\d{5}_\d{2}$/.test(appid)) ||
          (platform === "pcports" && data.pc_port_game === "ladxhd" && appid === "ladxhd") ||
          (platform === "kytyps5" && /^PPSA\d+(?:-s\d{1,2})?$/i.test(appid)) ||
          /^[0-9a-fA-F]+$/.test(appid) ||
          /^CUSA\d+/i.test(appid));
      if (!isValidId) return;

      next.existingConfigIds.add(appid);
      const normalizedSavePath = normalizeObservedPath(
        data?.save_path || data?.config_path || "",
        appid,
      );
      const meta = {
        // Always use the config filename as the stable key (matches UI + avoids Windows-illegal chars).
        name: path.basename(fileName, ".json"),
        appid,
        platform,
        language:
          typeof data?.language === "string" ? data.language.trim() : "",
        emu: normalizeEmuValue(data?.emu),
        save_path: data?.save_path || null,
        config_path: data?.config_path || null,
        game_path: typeof data?.game_path === "string" ? data.game_path : "",
        ...Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith("ps4_recomp_"))),
        ...(platform === "ps4recomp" && data.recomp_source_progress ? { recomp_source_progress: data.recomp_source_progress } : {}),
        ...(platform === "ps4recomp" ? { process_name: data.process_name || "" } : {}),
        ...Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith("ps3_recomp_"))),
        pc_port_game: data.pc_port_game || "",
        pc_port_install_root: data.pc_port_install_root || "",
        pc_port_progress_file: data.pc_port_progress_file || "",
        ...Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith("pc_port_"))),
        ...(data.pc_port_game === "larp-achievements" ? { achievement_source: data.achievement_source } : {}),
        executable:
          typeof data?.executable === "string" ? data.executable : "",
        markerpatch_game_path:
          typeof data?.markerpatch_game_path === "string"
            ? data.markerpatch_game_path
            : "",
        markerpatch_state_file:
          typeof data?.markerpatch_state_file === "string"
            ? data.markerpatch_state_file
            : "",
        madnesspatch_game_path:
          typeof data?.madnesspatch_game_path === "string"
            ? data.madnesspatch_game_path
            : "",
        madnesspatch_checkpoint_root:
          typeof data?.madnesspatch_checkpoint_root === "string"
            ? data.madnesspatch_checkpoint_root
            : "",
        xls_title_id: data?.xls_title_id,
        xls_config_path: data?.xls_config_path,
        xls_game_path: data?.xls_game_path,
        xls_game_paths: data?.xls_game_paths,
        xls_storage_roots: data?.xls_storage_roots,
        xls_active_state_file: data?.xls_active_state_file,
        xls_active_profile: data?.xls_active_profile,
        xls_detected_executables: data?.xls_detected_executables,
        xls_steam_appid: data?.xls_steam_appid,
        xlln_title_id:
          typeof data?.xlln_title_id === "string"
            ? data.xlln_title_id
            : platform === XLIVELESSNESS_PLATFORM
              ? appid
              : "",
        xlln_game_path:
          typeof data?.xlln_game_path === "string" ? data.xlln_game_path : "",
        xlln_game_paths: Array.isArray(data?.xlln_game_paths)
          ? data.xlln_game_paths.filter(
              (value) => typeof value === "string" && value.trim(),
            )
          : [],
        xlln_config_path:
          typeof data?.xlln_config_path === "string"
            ? data.xlln_config_path
            : "",
        xlln_title_config_path:
          typeof data?.xlln_title_config_path === "string"
            ? data.xlln_title_config_path
            : "",
        xlln_detected_executables: Array.isArray(
          data?.xlln_detected_executables,
        )
          ? data.xlln_detected_executables
              .filter(
                (entry) =>
                  entry &&
                  typeof entry === "object" &&
                  typeof (entry.path || entry.executable) === "string",
              )
              .map((entry) => ({
                path: String(entry.path || entry.executable || "").trim(),
                process_name: String(entry.process_name || "").trim(),
                title_config_path: String(
                  entry.title_config_path || "",
                ).trim(),
                game_path: String(entry.game_path || "").trim(),
              }))
              .filter((entry) => entry.path)
          : [],
        xlln_storage_roots: Array.isArray(data?.xlln_storage_roots)
          ? data.xlln_storage_roots.filter(
              (value) => typeof value === "string" && value.trim(),
            )
          : [],
        xlln_active_profile:
          typeof data?.xlln_active_profile === "string"
            ? data.xlln_active_profile
            : "",
        xlln_active_state_file:
          typeof data?.xlln_active_state_file === "string"
            ? data.xlln_active_state_file
            : "",
        ff7_game_path:
          typeof data?.ff7_game_path === "string" ? data.ff7_game_path : "",
        ff7_achievement_file:
          typeof data?.ff7_achievement_file === "string"
            ? data.ff7_achievement_file
            : "",
        achievement_source:
          data?.achievement_source &&
          typeof data.achievement_source === "object"
            ? data.achievement_source
            : null,
        native_platinum: data?.native_platinum === true,
        trophy_path:
          typeof data?.trophy_path === "string" ? data.trophy_path : "",
        shadps4_npcommid:
          typeof data?.shadps4_npcommid === "string"
            ? data.shadps4_npcommid
            : typeof data?.npcommid === "string"
              ? data.npcommid
              : "",
        shadps4_schema_path:
          typeof data?.shadps4_schema_path === "string"
            ? data.shadps4_schema_path
            : "",
        shadps4_progress_path:
          typeof data?.shadps4_progress_path === "string"
            ? data.shadps4_progress_path
            : "",
        shadps4_user_id:
          typeof data?.shadps4_user_id === "string" ? data.shadps4_user_id : "",
        x360_recomp_install_root: data?.x360_recomp_install_root,
        x360_recomp_adapter: data?.x360_recomp_adapter,
        x360_recomp_generic: data?.x360_recomp_generic === true,
        x360_recomp_profile: data?.x360_recomp_profile,
        x360_recomp_profiles: data?.x360_recomp_profiles,
        x360_recomp_progress: data?.x360_recomp_progress,
        x360_recomp_cache_root: data?.x360_recomp_cache_root,
        x360_recomp_cache_generations: data?.x360_recomp_cache_generations,
        x360_recomp_generated_launch: data?.x360_recomp_generated_launch,
        x360_recomp_evac_game_id: data?.x360_recomp_evac_game_id,
        x360_recomp_profile_launch: data?.x360_recomp_profile_launch === true,
        arguments: typeof data?.arguments === "string" ? data.arguments : "",
        working_directory: typeof data?.working_directory === "string" ? data.working_directory : "",
        x360_recomp_progress_pending: data?.x360_recomp_progress_pending,
        x360_recomp_progress_confirmed: data?.x360_recomp_progress_confirmed,
        x360_recomp_progress_reason: data?.x360_recomp_progress_reason,
        x360_recomp_source_only: data?.x360_recomp_source_only,
        x360_recomp_xex_path: data?.x360_recomp_xex_path,
        x360_recomp_metadata_paths: data?.x360_recomp_metadata_paths,
        x360_recomp_discovery_roots: data?.x360_recomp_discovery_roots,
        x360_recomp_format_version: data?.x360_recomp_format_version,
        kytyps5_title_id: data?.kytyps5_title_id || "",
        kytyps5_emulator_root: data?.kytyps5_emulator_root || "",
        kytyps5_game_path: data?.kytyps5_game_path || "",
        kytyps5_progress_path: data?.kytyps5_progress_path || "",
        kytyps5_user_id: data?.kytyps5_user_id || "",
        kytyps5_service_label: data?.kytyps5_service_label ?? 0,
        kytyps5_service_labels: data?.kytyps5_service_labels,
        kytyps5_format_version: data?.kytyps5_format_version,
        lumaplay_user:
          typeof data?.lumaplay_user === "string"
            ? data.lumaplay_user
            : typeof data?.lumaplayUser === "string"
              ? data.lumaplayUser
              : "",
        gog_client_id:
          typeof data?.gog_client_id === "string"
            ? data.gog_client_id
            : typeof data?.gogClientId === "string"
              ? data.gogClientId
              : "",
        gog_user_id:
          typeof data?.gog_user_id === "string"
            ? data.gog_user_id
            : typeof data?.gogUserId === "string"
              ? data.gogUserId
              : "",
        gog_gameplay_db:
          typeof data?.gog_gameplay_db === "string"
            ? data.gog_gameplay_db
            : typeof data?.gogGameplayDb === "string"
              ? data.gogGameplayDb
              : "",
        ubisoft_user_id:
          typeof data?.ubisoft_user_id === "string"
            ? data.ubisoft_user_id
            : typeof data?.ubisoftUserId === "string"
              ? data.ubisoftUserId
              : "",
        ubisoft_spool_file:
          typeof data?.ubisoft_spool_file === "string"
            ? data.ubisoft_spool_file
            : typeof data?.ubisoftSpoolFile === "string"
              ? data.ubisoftSpoolFile
              : "",
        ubisoft_achievements_archive:
          typeof data?.ubisoft_achievements_archive === "string"
            ? data.ubisoft_achievements_archive
            : typeof data?.ubisoftAchievementsArchive === "string"
              ? data.ubisoftAchievementsArchive
              : "",
        normalizedSavePath,
        platinum: data?.platinum === true,
        __tenoke: data?.emu === "tenoke" || false,
      };
      if (meta.__tenoke) {
        next.tenokeIds.add(appid);
        next.persistedTenoke.add(appid);
        if (data?.tenokeLinked) {
          tenokeRelinkedConfigs.add(meta.name);
        }
      }
      if (!next.configIndex.has(appid)) next.configIndex.set(appid, []);
      next.configIndex.get(appid).push(meta);
      if (platform === "shadps4" && meta.shadps4_npcommid) {
        const npKey = String(meta.shadps4_npcommid).trim().toLowerCase();
        if (!next.ps4NpCommIndex.has(npKey)) {
          next.ps4NpCommIndex.set(npKey, []);
        }
        next.ps4NpCommIndex.get(npKey).push(meta);
      }

      const key = String(appid);
      if (!next.configPlatformPresence.has(key)) {
        next.configPlatformPresence.set(key, new Set());
      }
      next.configPlatformPresence.get(key).add(platform);

      const recordPath = (p) => {
        if (!p) return;
        if (!next.configSavePathIndex.has(key)) {
          next.configSavePathIndex.set(key, new Set());
        }
        next.configSavePathIndex.get(key).add(p);
      };
      if (normalizedSavePath) recordPath(normalizedSavePath);
      const normalizedConfigPath = normalizeObservedPath(
        data?.config_path || "",
        appid,
      );
      if (normalizedConfigPath) recordPath(normalizedConfigPath);
    };

    if (options.recompConfigName) {
      // A progress association updates one X360 config, leaving other
      // platforms' indexes, initial seeds and watcher state intact.
      if (bootIndexingPromise) await bootIndexingPromise;
      const name = options.recompConfigName;
      if (path.basename(name) !== name) throw new Error("Invalid recomp config name");
      const data = JSON.parse(await fsp.readFile(path.join(configsDir, `${name}.json`), "utf8"));
      if (normalizePlatform(data.platform) !== "x360recomp") throw new Error("Recomp index platform changed");
      const next = { existingConfigIds: new Set(), configIndex: new Map(), ps4NpCommIndex: new Map(),
        configPlatformPresence: new Map(), configSavePathIndex: new Map(), tenokeIds: new Set(), persistedTenoke: new Set() };
      addFromConfigFile(next, `${name}.json`, data);
      const id = String(data.appid), updated = next.configIndex.get(id)?.[0];
      if (!updated) throw new Error("Invalid recomp config identity");
      const metas = [...(configIndex.get(id) || []).filter((meta) => meta.name !== name), updated];
      configIndex.set(id, metas); existingConfigIds.add(id);
      configPlatformPresence.set(id, new Set(metas.map((meta) => meta.platform)));
      configSavePathIndex.set(id, new Set(metas.flatMap((meta) => [meta.normalizedSavePath,
        normalizeObservedPath(meta.config_path || "", id)]).filter(Boolean)));
      return;
    }

    if (!bootMode && !forceAsync) {
      const next = {
        existingConfigIds: new Set(),
        configIndex: new Map(),
        ps4NpCommIndex: new Map(),
        configPlatformPresence: new Map(),
        configSavePathIndex: new Map(),
        tenokeIds: new Set(),
        persistedTenoke: new Set(),
      };
      try {
        const files = fs.readdirSync(configsDir);
        for (const f of files.slice(0, 5000)) {
          if (!f.toLowerCase().endsWith(".json")) continue;
          try {
            const p = path.join(configsDir, f);
            const raw = fs.readFileSync(p, "utf8");
            const data = JSON.parse(raw);
            addFromConfigFile(next, f, data);
          } catch {
            /* ignore */
          }
        }
      } catch {
        return;
      }
      commitIndex(next);
      return;
    }

    if (bootIndexingPromise) {
      await bootIndexingPromise;
      return;
    }

    bootIndexingPromise = (async () => {
      const next = {
        existingConfigIds: new Set(),
        configIndex: new Map(),
        ps4NpCommIndex: new Map(),
        configPlatformPresence: new Map(),
        configSavePathIndex: new Map(),
        tenokeIds: new Set(),
        persistedTenoke: new Set(),
      };

      let files = [];
      try {
        files = await fsp.readdir(configsDir);
      } catch {
        return;
      }
      const yieldIfNeeded = createTimeSlicer(BOOT_INDEX_SLICE_MS);
      await runWithConcurrency(
        files.slice(0, 5000),
        BOOT_INDEX_CONCURRENCY,
        async (f) => {
          if (!String(f).toLowerCase().endsWith(".json")) return;
          try {
            const p = path.join(configsDir, f);
            const raw = await fsp.readFile(p, "utf8");
            const data = JSON.parse(raw);
            addFromConfigFile(next, f, data);
          } catch {
            /* ignore */
          } finally {
            if (yieldIfNeeded) await yieldIfNeeded();
          }
        },
      );

      commitIndex(next);
    })();

    try {
      await bootIndexingPromise;
    } finally {
      bootIndexingPromise = null;
    }
  }

  // Snapshot cache keyed by config name + platform (+ account for steam-official)
  const lastSnapshot = new Map();
  const manualLockSourceVersions = new Map();

  function resolveSteamOfficialSnapshotAccountId(meta, appid, options = {}) {
    const platform = normalizePlatform(meta?.platform) || "steam";
    if (platform !== "steam-official") return "";
    const opts = options && typeof options === "object" ? options : {};
    const parsed = parseUserBinName(opts.userBinPath || opts.filePath || "");
    if (parsed?.accountId) return String(parsed.accountId || "").trim();
    const preferredAccountId = getPreferredSteamOfficialAccountId(
      opts.preferences || null,
    );
    if (preferredAccountId) return preferredAccountId;
    const statsDir = String(opts.statsDir || meta?.save_path || "").trim();
    const targetAppId = String(opts.appid || appid || meta?.appid || "").trim();
    if (!statsDir || !targetAppId) return "";
    const userBin = pickConfiguredSteamOfficialUserBin(
      statsDir,
      targetAppId,
      opts.preferences || null,
    );
    const resolved = parseUserBinName(userBin || "");
    return resolved?.accountId ? String(resolved.accountId || "").trim() : "";
  }

  function makeSnapshotKey(meta, appid, options = {}) {
    const name = sanitizeConfigName(meta?.name || "") || String(appid || "");
    const platform = normalizePlatform(meta?.platform) || "steam";
    const parts = [name, platform];
    if (platform === xliveSteamworks.PLATFORM) parts.push(`profile:${xliveSteamworks.cacheProfile(meta, options)}`);
    if (platform === "x360recomp") parts.push(`scope:${x360Recomp.cacheScope(meta, options)}`);
    if (platform === "ps4recomp") parts.push(`scope:${ps4Recomp.cacheScope(meta, options)}`);
    if (platform === "ps3recomp") parts.push(`scope:${ps3Recomp.cacheScope(meta, options)}`);
    if (platform === "pcports") parts.push(`scope:${pcPorts.cacheScope(meta, options)}`);
    if (platform === "kytyps5") {
      const parsed = kytyTrophy.parseProgressPath(options.filePath || options.savePath || kytyTrophy.resolveProgressPath(meta));
      parts.push(`user:${parsed?.userId || meta.kytyps5_user_id}`, `runtime:${normalizeRoot(meta.kytyps5_emulator_root)}`);
    }
    const steamOfficialAccountId = resolveSteamOfficialSnapshotAccountId(
      meta,
      appid,
      options,
    );
    if (steamOfficialAccountId) {
      parts.push(`acct:${steamOfficialAccountId}`);
    }
    if (platform === "shadps4") {
      const shadPs4UserId =
        getPs4UserIdFromProgressPath(options?.filePath || "") ||
        getPs4UserIdFromProgressPath(options?.savePath || "") ||
        getPs4UserIdFromProgressPath(options?.progressPath || "") ||
        String(
          options?.shadps4UserId ||
            options?.shadps4_user_id ||
            meta?.shadps4_user_id ||
            "",
        ).trim();
      if (shadPs4UserId) parts.push(`user:${shadPs4UserId}`);
    }
    if (platform === "madnesspatch") {
      const stateFile = String(options?.filePath || "").trim();
      if (stateFile) {
        const profileName = path.basename(path.dirname(stateFile));
        if (profileName) parts.push(`profile:${profileName.toLowerCase()}`);
      }
    }
    if (platform === XLIVELESSNESS_PLATFORM) {
      const stateFile = String(options?.filePath || "").trim();
      const profileName = stateFile
        ? path.basename(path.dirname(stateFile))
        : String(meta?.xlln_active_profile || "").trim();
      if (profileName) parts.push(`profile:${profileName.toLowerCase()}`);
    }
    return parts.join("::");
  }

  function getCacheMetaKey(meta, appid, filePath) {
    return buildAchievementCacheMetaKey({
      configName: meta?.name,
      platform: normalizePlatform(meta?.platform) || "steam",
      filePath,
      appid,
    });
  }

  function getCacheMetaParserRevision(filePath) {
    const baseName = path.basename(filePath).toLowerCase();
    const parentName = path.basename(path.dirname(filePath)).toLowerCase();
    // Re-read legacy JSON baselines once: older versions could record a schema
    // and a save against the same snapshot. Keep the existing metadata mechanism.
    if (baseName === "achievements.json") return "achievement-json-parser:1";
    if (baseName === "stats.json") return "nemirtingas-epic-stats:1";
    if (baseName === RUNE_UPLAY_ACHIEVEMENTS_FILE) {
      return "rune-uplay-parser:1";
    }
    return parentName === "stats" &&
      (baseName === "achievements.ini" || baseName === "stats.ini")
        ? "online-fix-parser:2"
        : "";
  }

  function getRelatedCacheMetaSourcePaths(filePath, candidates = [], meta = null) {
    const sourcePath = String(filePath || "").trim();
    if (!sourcePath) return [];
    const baseName = path.basename(sourcePath).toLowerCase();
    const parentDir = path.dirname(sourcePath);
    const parentName = path.basename(parentDir).toLowerCase();
    const values = [sourcePath];
    if (nemirtingasEpicStats.isConfig(meta) && ["achievements.json", "stats.json"].includes(baseName)) {
      values.push(path.join(parentDir, "achievements.json"), path.join(parentDir, "stats.json"));
    }
    if (
      parentName === "stats" &&
      (baseName === "achievements.ini" || baseName === "stats.ini")
    ) {
      values.push(
        path.join(parentDir, "achievements.ini"),
        path.join(parentDir, "stats.ini"),
      );
      for (const candidate of candidates || []) {
        const candidateBase = path.basename(String(candidate || "")).toLowerCase();
        if (
          (candidateBase === "achievements.ini" || candidateBase === "stats.ini") &&
          normalizePrefPath(path.dirname(candidate)).toLowerCase() ===
            normalizePrefPath(parentDir).toLowerCase()
        ) {
          values.push(candidate);
        }
      }
      try {
        for (const entryName of fs.readdirSync(parentDir)) {
          const entryBase = String(entryName || "").toLowerCase();
          if (entryBase === "achievements.ini" || entryBase === "stats.ini") {
            values.push(path.join(parentDir, entryName));
          }
        }
      } catch {}
    }
    const seen = new Set();
    return values.filter((candidate) => {
      if (!candidate || !fs.existsSync(candidate)) return false;
      const normalized = normalizePrefPath(candidate);
      const key = process.platform === "win32" ? normalized.toLowerCase() : normalized;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function readFileStatSyncSafe(fp) {
    try {
      return fs.statSync(fp);
    } catch {
      return null;
    }
  }

  async function readFileStatSafe(fp) {
    try {
      return await fsp.stat(fp);
    } catch {
      return null;
    }
  }

  function updateCacheMetaEntry(metaKey, stat, filePath = "") {
    if (!metaKey || !stat) return;
    loadCacheMetaOnce();
    cacheMetaStore.updateFromStat(
      metaKey,
      stat,
      getCacheMetaParserRevision(filePath),
    );
  }

  function readJsonSafe(fp) {
    try {
      return JSON.parse(fs.readFileSync(fp, "utf8"));
    } catch {
      return null;
    }
  }

  const rejectedProgressSources = new Map();
  function acceptLocalProgressSource(meta, filePath, stage, event = null, directory = false) {
    const scopedMeta = tenokeIds.has(String(meta?.appid || "")) ? { ...meta, __tenoke: true } : meta;
    const source = inspectLocalAchievementSource(scopedMeta, filePath, { directory });
    if (source.allowed) return true;
    const base = path.basename(String(filePath || "")).toLowerCase();
    if (directory || ["achievements.json", "achievements.ini", "stats.ini", "stats.bin", "user_stats.ini", "achievements.cfg"].includes(base)) {
      const key = JSON.stringify([meta?.name, filePath, stage, source.reason]);
      const now = Date.now();
      if (!rejectedProgressSources.has(key) || now - rejectedProgressSources.get(key) >= 30000) {
        if (rejectedProgressSources.size >= 1024) rejectedProgressSources.delete(rejectedProgressSources.keys().next().value);
        rejectedProgressSources.set(key, now);
        watcherLogger.info("progress-source:ignored", {
          appid: String(meta?.appid || ""), config: meta?.name, platform: meta?.platform,
          event, stage, filePath, savePath: source.savePath, reason: source.reason,
        });
      }
    }
    return false;
  }

  function localSeedCandidates(meta, candidates, stage) {
    if (!inspectLocalAchievementSource(meta, meta?.save_path, { directory: true }).applies) return candidates;
    return candidates.filter(file => acceptLocalProgressSource(meta, file, stage, null, readFileStatSyncSafe(file)?.isDirectory() === true));
  }

  function usesGenericJsonSave(meta) {
    return ["steam", "gog", "epic", "uplay"].includes(normalizePlatform(meta?.platform) || "steam");
  }

  function resolveAchievementsSchemaPath(meta) {
    if (!meta?.config_path) return null;
    const p1 = path.join(meta.config_path, "achievements.json");
    if (fs.existsSync(p1)) return p1;
    const pSteamSettings = path.join(
      meta.config_path,
      "steam_settings",
      "achievements.json",
    );
    if (fs.existsSync(pSteamSettings)) return pSteamSettings;
    if (meta?.appid != null) {
      const p2 = path.join(
        meta.config_path,
        String(meta.appid),
        "achievements.json",
      );
      if (fs.existsSync(p2)) return p2;
    }
    return null;
  }

  function schemaPayloadLooksValid(payload) {
    return Array.isArray(payload) || Array.isArray(payload?.achievements);
  }

  function configMetaHasValidSchema(meta) {
    const schemaPath = resolveAchievementsSchemaPath(meta);
    if (!schemaPath || !fs.existsSync(schemaPath)) return false;
    return schemaPayloadLooksValid(readJsonSafe(schemaPath));
  }

  function findExistingSchemaMetaForGeneration(
    appid,
    platform = null,
    normalizedSavePath = "",
  ) {
    const preferred = findConfigMetaForGeneration(
      appid,
      platform,
      normalizedSavePath,
    );
    if (preferred && configMetaHasValidSchema(preferred)) return preferred;
    const metas = getConfigMetas(appid);
    if (!metas.length) return null;
    const desiredPlatform = normalizePlatform(platform) || null;
    const normalizedPath = String(normalizedSavePath || "");
    let candidates = desiredPlatform
      ? metas.filter(
          (meta) => groupPlatform(meta?.platform) === groupPlatform(desiredPlatform),
        )
      : metas.slice();
    if (!candidates.length && !desiredPlatform) candidates = metas.slice();
    if (normalizedPath) {
      const pathMatch = candidates.find(
        (meta) => getMetaNormalizedSavePath(meta) === normalizedPath,
      );
      if (pathMatch && configMetaHasValidSchema(pathMatch)) return pathMatch;
    }
    return candidates.find((meta) => configMetaHasValidSchema(meta)) || null;
  }

  function getConfigEntry(meta, key) {
    const schemaPath = resolveAchievementsSchemaPath(meta);
    if (!schemaPath) return null;
    const arr = readJsonSafe(schemaPath);
    if (!Array.isArray(arr)) return null;
    return arr.find((item) => item?.name === key) || null;
  }

  function getSaveWatchTargets(meta) {
    const out = new Set();
    if (isLumaPlayMeta(meta)) return [];
    if (fh2Achievements.isConfig(meta)) return [fh2Achievements.progressPath(meta)].filter(Boolean);
    if (normalizePlatform(meta?.platform) === "x360recomp") return [x360Recomp.progressPath(meta)].filter(Boolean);
    if (normalizePlatform(meta?.platform) === "ps4recomp") return [ps4Recomp.progressPath(meta)];
    if (normalizePlatform(meta?.platform) === "ps3recomp") return [ps3Recomp.progressPath(meta)].filter(Boolean);
    if (normalizePlatform(meta?.platform) === "pcports") return [pcPorts.progressPath(meta)].filter(Boolean);
    if (normalizePlatform(meta?.platform) === "kytyps5") {
      return kytyTrophy.resolveProgressPaths(meta);
    }

    if (isMarkerPatchConfig(meta)) {
      const stateFile = getMarkerPatchStateFile(meta);
      return stateFile ? [stateFile] : [];
    }
    if (isMadnessPatchConfig(meta)) {
      const checkpointRoot = getMadnessPatchCheckpointRoot(meta);
      return checkpointRoot ? [checkpointRoot] : [];
    }
    if (isFf7AchievementDatConfig(meta)) {
      const stateFile = getFf7AchievementStateFile(meta);
      return stateFile ? [stateFile] : [];
    }
    if (!meta?.save_path) return [];

    if (isRuneUplayConfig(meta)) {
      out.add(meta.save_path);
      out.add(
        String(meta?.rune_uplay_achievements_file || "").trim() ||
          path.join(meta.save_path, RUNE_UPLAY_ACHIEVEMENTS_FILE),
      );
      return Array.from(out);
    }

    if (isXeniaMeta(meta)) {
      out.add(meta.save_path);
      const gpdPath = resolveGpdPathForMeta(meta);
      if (gpdPath) out.add(gpdPath);
      return Array.from(out);
    }

    if (isRpcs3Meta(meta)) {
      const trophyDir = resolveRpcs3TrophyDirForMeta(meta);
      if (trophyDir) out.add(trophyDir);
      const usrPath = resolveTropusrPathForMeta(meta);
      if (usrPath) out.add(usrPath);
      return Array.from(out);
    }
    if (isSteamOfficialMeta(meta)) {
      if (meta.save_path && meta.appid) {
        out.add(
          path.join(meta.save_path, `UserGameStatsSchema_${meta.appid}.bin`),
        );
        const latestUserBin = pickConfiguredSteamOfficialUserBin(
          meta.save_path,
          meta.appid,
        );
        if (latestUserBin) out.add(latestUserBin);
      }
      return Array.from(out);
    }

    if (isGogOfficialMeta(meta)) {
      const resolved = resolveGogOfficialGameplayDbForConfig(meta);
      const gameplayDir = resolved?.gameplayDir || meta.save_path || "";
      const gameplayDbPath =
        resolved?.gameplayDbPath ||
        meta.gog_gameplay_db ||
        (gameplayDir ? path.join(gameplayDir, GAMEPLAY_DB_NAME) : "");
      if (gameplayDir) out.add(gameplayDir);
      if (gameplayDbPath) out.add(gameplayDbPath);
      return Array.from(out);
    }

    if (isUbisoftOfficialMeta(meta)) {
      const resolved = resolveUbisoftOfficialSpoolFileForConfig(meta);
      const spoolDir = resolved?.spoolDir || meta.save_path || "";
      const spoolFilePath =
        resolved?.spoolFilePath ||
        meta.ubisoft_spool_file ||
        (spoolDir && meta.appid
          ? path.join(spoolDir, `${meta.appid}.spool`)
          : "");
      if (spoolDir) out.add(spoolDir);
      if (spoolFilePath) out.add(spoolFilePath);
      return Array.from(out);
    }

    if (isEaOfficialMeta(meta)) {
      const resolved = resolveEaOfficialVerboseLogForConfig(meta);
      const logsRoot = resolved?.logsRoot || meta.save_path || "";
      const logFilePath =
        resolved?.logFilePath ||
        meta.ea_log_file ||
        (logsRoot ? path.join(logsRoot, EA_VERBOSE_LOG_NAME) : "");
      if (logsRoot) out.add(logsRoot);
      if (logFilePath) out.add(logFilePath);
      return Array.from(out);
    }

    if (isPs4Meta(meta)) {
      const trophyDir = resolvePs4TrophyDirForMeta(meta);
      const progressPath = resolvePs4ProgressPathForMeta(meta);
      const root = resolveShadPs4RootForMeta(meta);
      const npcommid = String(meta?.shadps4_npcommid || "").trim();
      if (root && npcommid) {
        for (const entry of collectPs4ProgressFiles(
          root,
          npcommid,
          String(meta?.shadps4_user_id || "").trim(),
        )) {
          if (entry?.progressPath) out.add(entry.progressPath);
        }
      }
      if (progressPath) {
        out.add(progressPath);
      }
      if (trophyDir) {
        out.add(path.join(trophyDir, "Xml", "TROP.XML"));
      }
      return Array.from(out);
    }

    out.add(meta.save_path);
    for (const file of nemirtingasEpicStats.sourcePaths(meta)) out.add(file);

    // JSON
    out.add(path.join(meta.save_path, "achievements.json"));
    out.add(path.join(meta.save_path, String(meta.appid), "achievements.json"));
    out.add(
      path.join(
        meta.save_path,
        "steam_settings",
        String(meta.appid),
        "achievements.json",
      ),
    );
    out.add(
      path.join(
        meta.save_path,
        "remote",
        String(meta.appid),
        "achievements.json",
      ),
    );
    // INI
    out.add(path.join(meta.save_path, "achievements.ini"));
    out.add(path.join(meta.save_path, "stats.ini"));
    out.add(path.join(meta.save_path, "SteamData", "user_stats.ini"));
    out.add(path.join(meta.save_path, "user_stats.ini"));
    out.add(
      path.join(
        meta.save_path,
        String(meta.appid),
        "SteamData",
        "user_stats.ini",
      ),
    );
    out.add(path.join(meta.save_path, "Stats", "achievements.ini"));
    out.add(path.join(meta.save_path, "Stats", "stats.ini"));
    out.add(path.join(meta.save_path, String(meta.appid), "achievements.ini"));
    // UniverseLAN nested ini
    out.add(path.join(meta.save_path, "UniverseLANData", "Achievements.ini"));
    // BIN
    out.add(path.join(meta.save_path, "stats.bin"));
    out.add(path.join(meta.save_path, String(meta.appid), "stats.bin"));

    // Tenoke deep glob (only if appid marked)
    if (tenokeIds.has(String(meta.appid || ""))) {
      out.add(path.join(meta.save_path, "**", "SteamData", "user_stats.ini"));
      out.add(path.join(meta.save_path, "**", "user_stats.ini"));
    }

    return Array.from(out);
  }

  function hasActiveUniverseLanSaveSource(meta) {
    if ((normalizePlatform(meta?.platform) || "steam") !== "gog") {
      return false;
    }
    const savePath = String(meta?.save_path || "").trim();
    if (!savePath) return false;
    return [
      path.join(savePath, "UniverseLAN.ini"),
      path.join(savePath, "UniverseLANData", "Achievements.ini"),
    ].some((candidate) => {
      try {
        return fs.statSync(candidate).isFile();
      } catch {
        return false;
      }
    });
  }

  function isExpectedMadnessPatchStateFile(meta, filePath) {
    const checkpointRoot = getMadnessPatchCheckpointRoot(meta);
    if (!checkpointRoot || !filePath) return false;
    const relative = path.relative(checkpointRoot, filePath);
    if (
      !relative ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      return false;
    }
    const segments = relative.split(path.sep).filter(Boolean);
    return (
      segments.length === 2 && segments[1].toLowerCase() === "achievements.txt"
    );
  }

  const evalDebounce = new Map(); // scoped config/source key -> { timer, resolve }
  const fileHitCooldown = new Map();
  // Keep a post-boot creation until its first valid read, even when later
  // writes arrive as changes after the short read retries have ended.
  const pendingCreatedJsonSources = new Map();
  const bootDashDebounce = { t: null, pending: false };

  async function evaluateFile(appid, meta, filePath, opts = {}) {
    if (meta?.__configRenaming) return false;
    const lockRuntime = typeof achievementLockRuntime === "undefined" ? null : achievementLockRuntime;
    const sourceLockRevision = lockRuntime?.revision(filePath) || 0;
    const {
      initial = false,
      retry = false,
      forceEmptyPrev = false,
      isAddEvent = false,
      lumaPlayReadCache = null,
      preserveUnblockAutoSelectSuppression = false,
      seedOnly = false,
      recompSnapshot = null,
      pcPortsSnapshot = null,
    } = opts || {};
    const isLumaPlay = isLumaPlayMeta(meta);
    if (!filePath && !isLumaPlay) return;
    if (!acceptLocalProgressSource(meta, filePath, "evaluate", opts?.event || null)) return false;
    const sourceFiles = [];
    const base = isLumaPlay ? "" : path.basename(filePath).toLowerCase();
    const isXenia = isXeniaMeta(meta);
    const isRpcs3 = isRpcs3Meta(meta);
    const isPs4 = isPs4Meta(meta);
    const isKyty = normalizePlatform(meta?.platform) === "kytyps5";
    const isRecomp = normalizePlatform(meta?.platform) === "x360recomp";
    const isPs4Recomp = normalizePlatform(meta?.platform) === "ps4recomp";
    const isPs3Recomp = normalizePlatform(meta?.platform) === "ps3recomp";
    const isFh2 = fh2Achievements.isConfig(meta);
    const isPcPort = isFh2 || isPs3Recomp || isPs4Recomp || normalizePlatform(meta?.platform) === "pcports";
    const localPortState = isFh2 ? fh2Achievements : isPs3Recomp ? ps3Recomp : isPs4Recomp ? ps4Recomp : pcPorts;
    const isPs4ProgressXml = isPs4 && isPs4ProgressXmlPath(filePath);
    const isSteamOfficial = isSteamOfficialMeta(meta);
    const isGogOfficial = isGogOfficialMeta(meta);
    const isUbisoftOfficial = isUbisoftOfficialMeta(meta);
    const isEaOfficial = isEaOfficialMeta(meta);
    const isRuneUplay = isRuneUplayConfig(meta);
    const isMarkerPatch = isMarkerPatchConfig(meta);
    const isMadnessPatch = isMadnessPatchConfig(meta);
    const isXLiveLessNess = localGfwl.isLocalGfwlConfig(meta);
    const isFf7AchievementDat = isFf7AchievementDatConfig(meta);
    if (isLumaPlay) {
      // Registry-backed source; no file suffix checks.
    } else if (isPcPort) {
      if (isPs3Recomp && meta.__ps3RecompClosed) return false;
      // A PS4 snapshot already belongs to the path actually read by its
      // serialized reader. A new session file may appear before this callback;
      // comparing against a fresh directory scan would discard that unlock.
      if ((isPs4Recomp ? meta.__ps4RecompClosed || meta.__ps4RecompSourcePending : meta.__pcPortsClosed) ||
          !(isPs4Recomp && pcPortsSnapshot !== null) && !localPortState.samePath(filePath, localPortState.progressPath(meta))) return false;
    } else if (isRecomp) {
      if (meta.__x360RecompClosed || !x360Recomp.samePath(filePath, x360Recomp.progressPath(meta))) return false;
    } else if (isKyty) {
      if (!kytyTrophy.parseProgressPath(filePath) ||
          !kytyTrophy.resolveProgressPaths(meta).some((candidate) =>
            normalizePrefPath(filePath).toLowerCase() === normalizePrefPath(candidate).toLowerCase())) return;
    } else if (isXenia) {
      if (!isExpectedXeniaGpdFile(meta, appid, filePath)) return;
    } else if (isRpcs3) {
      if (base !== "tropusr.dat") return;
    } else if (isPs4) {
      if (base !== "trop.xml" && !isPs4ProgressXml) return;
    } else if (isGogOfficial) {
      if (base !== GAMEPLAY_DB_NAME) return;
    } else if (isUbisoftOfficial) {
      if (!base.endsWith(".spool")) return;
      const appidStr = String(meta?.appid || appid || "").toLowerCase();
      if (appidStr && base !== `${appidStr}.spool`) return;
    } else if (isEaOfficial) {
      if (base !== EA_VERBOSE_LOG_NAME.toLowerCase()) return;
    } else if (isRuneUplay) {
      if (base !== RUNE_UPLAY_ACHIEVEMENTS_FILE) return;
    } else if (isSteamOfficial) {
      if (!base.endsWith(".bin") || !base.startsWith("usergamestats_")) return;
      const appidStr = String(meta?.appid || appid || "").toLowerCase();
      if (appidStr && !base.endsWith(`_${appidStr}.bin`)) return;
    } else if (isMarkerPatch) {
      const expectedStateFile = getMarkerPatchStateFile(meta);
      if (
        base !== "settings.txt" ||
        !expectedStateFile ||
        normalizePrefPath(filePath).toLowerCase() !==
          normalizePrefPath(expectedStateFile).toLowerCase()
      ) {
        return;
      }
    } else if (isMadnessPatch) {
      if (
        base !== "achievements.txt" ||
        !isExpectedMadnessPatchStateFile(meta, filePath)
      ) {
        return;
      }
    } else if (isXLiveLessNess) {
      if (
        base !== (xliveSteamworks.isConfig(meta) ? "achievements.bin" : "achievements.dat") ||
        !localGfwl.isExpectedStateFile(meta, filePath)
      ) {
        return;
      }
    } else if (isFf7AchievementDat) {
      const expectedStateFile = getFf7AchievementStateFile(meta);
      if (
        base !== "achievement.dat" ||
        !expectedStateFile ||
        normalizePrefPath(filePath).toLowerCase() !==
          normalizePrefPath(expectedStateFile).toLowerCase()
      ) {
        return;
      }
    } else {
      if (base === "stats.json" && !nemirtingasEpicStats.isStatsFile(meta, filePath)) return;
      if (
        base === "stats.ini" &&
        path.basename(path.dirname(filePath)).toLowerCase() !== "stats"
      ) {
        return;
      }
      if (
        ![
          "achievements.json",
          ...(nemirtingasEpicStats.isStatsFile(meta, filePath) ? ["stats.json"] : []),
          "achievements.ini",
          "stats.ini",
          "stats.bin",
          "user_stats.ini",
        ].includes(base)
      )
        return;
    }

    const debounceKey = buildScopedRuntimeKey({
      appid,
      platform: meta?.platform,
      configName: meta?.name,
      source: isLumaPlay ? `lumaplay:${meta?.name || appid}` : filePath,
    });
    const now = Date.now();
    if (isAddEvent && !bootMode && !initial && !seedOnly &&
        usesGenericJsonSave(meta) && (base === "achievements.json" || nemirtingasEpicStats.isStatsFile(meta, filePath)) &&
        (!meta.save_path || normalizePathForMetaMatch(filePath) ===
          normalizePathForMetaMatch(resolveSaveFilePath(meta.save_path, meta.appid)) || nemirtingasEpicStats.isStatsFile(meta, filePath)) &&
        !lastSnapshot.has(makeSnapshotKey(meta, appid, { filePath })) &&
        !pendingCreatedJsonSources.has(debounceKey)) {
      // Remember the add before debounce: a following change can supersede it.
      // A persisted baseline still belongs to the existing save, including
      // when the file is temporarily removed/recreated during an atomic write.
      try {
        const cached = typeof getCachedSnapshot === "function"
          ? getCachedSnapshot(meta.name, meta.platform || null, {
              appid, filePath, savePath: meta.save_path || null,
            }) : null;
        if (!cached || typeof cached === "object" && !Object.keys(cached).length) {
          pendingCreatedJsonSources.set(debounceKey, meta.name);
        }
      } catch {}
    }
    // EA games share EADesktopVerbose.log. Throttle each config separately so
    // the first game's watcher cannot consume another game's log event.
    const hitKey = isEaOfficial ? debounceKey : isLumaPlay
      ? `lumaplay:${String(appid || "")}:${String(meta?.name || "")}`
      : filePath;
    const last = fileHitCooldown.get(hitKey) || 0;
    if (!isRecomp && !isPcPort && now - last < 200) return;
    fileHitCooldown.set(hitKey, now);
    if (fileHitCooldown.size > 4096) {
      const staleBefore = now - 60000;
      for (const [candidateKey, timestamp] of fileHitCooldown) {
        if (timestamp < staleBefore) fileHitCooldown.delete(candidateKey);
      }
      while (fileHitCooldown.size > 4096) {
        const oldestKey = fileHitCooldown.keys().next().value;
        if (oldestKey === undefined) break;
        fileHitCooldown.delete(oldestKey);
      }
    }

    const shouldEvaluate = await new Promise((resolve) => {
      const previous = evalDebounce.get(debounceKey);
      if (previous?.timer) clearTimeout(previous.timer);
      if (typeof previous?.resolve === "function") {
        try {
          previous.resolve(false);
        } catch {}
      }
      const entry = {
        configName: meta.name,
        resolve,
        timer: setTimeout(() => {
          if (evalDebounce.get(debounceKey) === entry) {
            evalDebounce.delete(debounceKey);
          }
          resolve(true);
        }, 120),
      };
      evalDebounce.set(debounceKey, entry);
    });
    if (!shouldEvaluate || meta.__configRenaming) return false;
    if ((isKyty && meta.__kytyClosed) || (isRecomp && meta.__x360RecompClosed)) return false;
    if (isPs3Recomp && meta.__ps3RecompClosed) return false;
    if (isPcPort && (isPs4Recomp ? meta.__ps4RecompClosed || meta.__ps4RecompSourcePending : meta.__pcPortsClosed)) return false;

    const cfgPath = path.join(configsDir, `${meta.name}.json`);
    await waitForFileExists(cfgPath);
    if (meta.__configRenaming) return false;
    if (inspectLocalAchievementSource(meta, filePath).applies) {
      const currentConfig = readJsonSafe(cfgPath);
      if (currentConfig && !acceptLocalProgressSource({ ...meta, ...currentConfig }, filePath, "evaluate-current-config", opts?.event || null)) return false;
    }

    if (usesGenericJsonSave(meta) && base === "achievements.json") {
      const json = readJsonSafe(filePath);
      if (json === null) return retry ? false : "__retry__";
      if (!looksLikeSaveJson(json)) return false;
      if (meta.save_path && normalizePathForMetaMatch(filePath) !==
          normalizePathForMetaMatch(resolveSaveFilePath(meta.save_path, meta.appid))) return false;
    }

    const snapKey = makeSnapshotKey(meta, appid, { filePath });
    const metaKey = isLumaPlay ? "" : getCacheMetaKey(meta, appid, filePath);
    let effectiveSnapshotSavePath = meta?.save_path || null;
    let fileStat = null;
    if (!isLumaPlay && bootMode && !forceEmptyPrev) {
      loadCacheMetaOnce();
      if (metaKey) {
        fileStat = await readFileStatSafe(filePath);
        if (meta.__configRenaming) return false;
        if (
          cacheMetaStore.matchesStat(
            metaKey,
            fileStat,
            getCacheMetaParserRevision(filePath),
          )
        ) {
          if (!lastSnapshot.has(snapKey)) {
            try {
              const cached =
                typeof getCachedSnapshot === "function"
                  ? getCachedSnapshot(
                      meta?.name || appid,
                      meta?.platform || null,
                      {
                        savePath: filePath || meta?.save_path || null,
                        filePath,
                        shadps4UserId: getPs4UserIdFromProgressPath(filePath),
                        appid,
                      },
                    )
                  : null;
              if (cached && typeof cached === "object") {
                lastSnapshot.set(snapKey, cached);
              }
            } catch {}
          }
          if (lastSnapshot.has(snapKey)) return false;
        }
      }
    }
    let shouldSeed =
      seedOnly === true ||
      (typeof onSeedCache === "function" && !lastSnapshot.has(snapKey));
    // A save first created after boot can contain the first real unlock. Do not
    // consume it as a silent baseline (the JSON source was validated above).
    if (
      shouldSeed &&
      seedOnly !== true &&
      (meta.__tenoke || (usesGenericJsonSave(meta) && base === "achievements.json") || nemirtingasEpicStats.isStatsFile(meta, filePath)) &&
      (isAddEvent || pendingCreatedJsonSources.has(debounceKey)) &&
      !bootMode
    ) {
      shouldSeed = false;
    }
    const isActiveConfig = !!isConfigActive?.(meta.name);

    let prev = forceEmptyPrev ? {} : lastSnapshot.get(snapKey) || {};
    if (lockRuntime && typeof manualLockSourceVersions !== "undefined" && lockRuntime.revision(filePath) > 0) {
      const lockKey = `${snapKey}\0${filePath}`;
      const previousRevision = manualLockSourceVersions.get(lockKey) || 0;
      const revision = lockRuntime.revision(filePath);
      if (revision > previousRevision) {
        prev = lockRuntime.rebase(prev, filePath, previousRevision);
        manualLockSourceVersions.set(lockKey, revision);
        lastSnapshot.set(snapKey, prev);
      }
      if (sourceLockRevision !== lockRuntime.revision(filePath)) return "__retry__";
    }
    if (normalizePlatform(meta?.platform) === "uplay") {
      prev = alignUplaySnapshotToConfig(prev, meta, resolveAchievementsSchemaPath(meta));
    }
    let cur = null;
    let parseOk = true;
    let parsedGpd = null;
    let parsedTrophy = null;
    let parsedSteam = null;
    if (isLumaPlay) {
      const parsed = readLumaPlayAchievementsSnapshot({
        appid: String(meta?.appid || appid || ""),
        configPath: meta?.config_path || "",
        preferredUser: meta?.lumaplay_user || "",
        preferredKeyPath:
          meta?.lumaplay_key_path || meta?.lumaplayKeyPath || "",
        previousSnapshot: prev,
        readCache: lumaPlayReadCache,
      });
      if (parsed?.found) {
        const parsedSnapshot =
          parsed?.snapshot &&
          typeof parsed.snapshot === "object" &&
          !Array.isArray(parsed.snapshot)
            ? parsed.snapshot
            : {};
        if (
          Object.keys(parsedSnapshot).length === 0 &&
          Object.keys(prev || {}).length > 0
        ) {
          cur = { ...prev };
        } else {
          cur = parsedSnapshot;
        }
        if (parsed.user && parsed.user !== meta?.lumaplay_user) {
          meta.lumaplay_user = parsed.user;
          try {
            const cfgPath = path.join(configsDir, `${meta.name}.json`);
            if (cfgPath && fs.existsSync(cfgPath)) {
              const raw = fs.readFileSync(cfgPath, "utf8");
              const data = JSON.parse(raw);
              if (data.lumaplay_user !== parsed.user) {
                data.lumaplay_user = parsed.user;
                fs.writeFileSync(cfgPath, JSON.stringify(data, null, 2));
              }
            }
          } catch {}
        }
      } else {
        parseOk = false;
        cur = { ...prev };
      }
    } else if (isPcPort) {
      const parsed = pcPortsSnapshot !== null ? { valid: true, snapshot: pcPortsSnapshot } : localPortState.loadConfigSnapshot(meta, prev);
      parseOk = parsed.valid;
      cur = parsed.valid ? parsed.snapshot : prev;
    } else if (isRecomp) {
      const parsed = recompSnapshot !== null ? { valid: true, snapshot: recompSnapshot } : x360Recomp.loadConfigSnapshot(meta, prev);
      parseOk = parsed.valid;
      const names = new Set((readJsonSafe(path.join(meta.config_path, "achievements.json")) || []).map((entry) => String(entry.name)));
      cur = parsed.valid ? Object.fromEntries(Object.entries(parsed.snapshot).filter(([id]) => names.has(id))) : prev;
    } else if (isKyty) {
      const parsed = kytyTrophy.loadConfigSnapshot(meta, prev);
      parseOk = parsed.valid;
      cur = parsed.valid ? parsed.snapshot : prev;
    } else if (isXenia) {
      try {
        parsedGpd = parseGpdFile(filePath);
        parsedGpd.appid = String(meta?.appid || appid || "");
        cur = buildSnapshotFromGpd(parsedGpd);
      } catch {
        parseOk = false;
        cur = prev;
      }
    } else if (isRpcs3) {
      const trophyDir =
        resolveRpcs3TrophyDirForMeta(meta) || path.dirname(filePath);
      try {
        parsedTrophy = parseTrophySetDir(trophyDir);
        parsedTrophy.appid = String(meta?.appid || appid || "");
        cur = buildSnapshotFromTrophy(parsedTrophy);
      } catch {
        parseOk = false;
        cur = prev;
      }
    } else if (isSteamOfficial) {
      try {
        const schemaPath = resolveAchievementsSchemaPath(meta);
        const schemaArr =
          schemaPath && fs.existsSync(schemaPath)
            ? readJsonSafe(schemaPath)
            : null;
        const statsDir = meta.save_path || path.dirname(filePath);
        let entries = normalizeAppcacheSchemaEntries(schemaArr);
        const schemaBin =
          statsDir && (meta.appid || appid)
            ? path.join(
                statsDir,
                `UserGameStatsSchema_${meta.appid || appid}.bin`,
              )
            : "";
        entries = enrichSchemaEntriesFromAppcacheSchemaFile(entries, schemaBin);
        let userBin = filePath;
        const base = path.basename(userBin || "").toLowerCase();
        if (!base.startsWith("usergamestats_") || !base.endsWith(".bin")) {
          userBin = pickConfiguredSteamOfficialUserBin(
            statsDir,
            meta.appid || appid,
          );
        }
        if (entries.length && userBin && fs.existsSync(userBin)) {
          const kv = parseSteamKv(fs.readFileSync(userBin));
          const userStats = extractUserStats(kv.data);
          parsedSteam = userStats;
          cur = buildSnapshotFromAppcache(entries, userStats);
        } else {
          cur = prev;
        }
      } catch {
        parseOk = false;
        cur = prev;
      }
    } else if (isPs4) {
      const progressPath =
        (isPs4ProgressXml ? filePath : "") ||
        resolvePs4ProgressPathForMeta(meta);
      effectiveSnapshotSavePath = progressPath || meta?.save_path || null;
      const trophyDir =
        resolvePs4TrophyDirForMeta(meta) || path.dirname(filePath);
      try {
        if (progressPath && fs.existsSync(progressPath)) {
          cur = buildSnapshotFromPs4ProgressFile(progressPath, prev);
        } else {
          const parsedPs4 = parsePs4TrophySetDir(trophyDir);
          parsedPs4.appid = String(meta?.appid || appid || "");
          cur = buildSnapshotFromPs4(parsedPs4, prev);
        }
      } catch {
        parseOk = false;
        cur = prev;
      }
    } else if (isUbisoftOfficial) {
      try {
        const parsed = readUbisoftSpoolFile(filePath);
        cur = buildUbisoftOfficialSnapshot(parsed?.records || []);
      } catch {
        parseOk = false;
        cur = prev;
      }
    } else if (isEaOfficial) {
      try {
        cur = loadAchievementsFromSaveFile(path.dirname(filePath), prev, {
          configMeta: meta,
          fullSchemaPath: resolveAchievementsSchemaPath(meta),
        });
      } catch {
        parseOk = false;
        cur = prev;
      }
    } else if (isMarkerPatch) {
      const parsed = readMarkerPatchSnapshot(filePath, prev, meta);
      if (parsed.valid) {
        cur = parsed.snapshot;
      } else {
        parseOk = false;
        cur = prev;
      }
    } else if (isMadnessPatch) {
      effectiveSnapshotSavePath = filePath;
      const parsed = readMadnessPatchSnapshot(filePath, prev, meta);
      if (parsed.valid) {
        cur = parsed.snapshot;
      } else {
        parseOk = false;
        cur = prev;
      }
    } else if (isRuneUplay) {
      const nameIndex = getNameIndexFromConfigPath(meta.config_path, resolveAchievementsSchemaPath(meta), meta.appid, { platform: "uplay" });
      const parsed = readRuneUplayAchievementsCfg(filePath, prev, nameIndex);
      if (parsed.valid) {
        cur = mergeEarnedTimeFromCached(parsed.snapshot, prev);
      } else {
        parseOk = false;
        cur = prev;
      }
    } else if (isXLiveLessNess) {
      effectiveSnapshotSavePath = path.dirname(filePath);
      const parsed = localGfwl.readSnapshot(meta, filePath, prev);
      if (parsed.valid) {
        cur = parsed.snapshot;
        if (
          isAddEvent &&
          !bootMode &&
          !forceEmptyPrev &&
          Object.keys(prev).length === 0
        ) {
          const recentCutoff = Date.now() - 120000;
          const baseline = {};
          let recentCount = 0;
          for (const [entryName, entryValue] of Object.entries(cur)) {
            const earnedTime = Number(entryValue?.earned_time || 0);
            if (earnedTime > 0 && earnedTime >= recentCutoff) {
              recentCount += 1;
            } else {
              baseline[entryName] = entryValue;
            }
          }
          if (recentCount > 0) {
            prev = baseline;
            shouldSeed = false;
          }
        }
      } else {
        parseOk = false;
        cur = prev;
      }
    } else if (isFf7AchievementDat) {
      const parsed = readFf7AchievementSnapshot(filePath, prev);
      if (parsed.valid) {
        cur = parsed.snapshot;
      } else {
        parseOk = false;
        cur = prev;
      }
    } else {
      cur = loadAchievementsFromSaveFile(path.dirname(filePath), prev, {
        configMeta: meta,
        fullSchemaPath: resolveAchievementsSchemaPath(meta),
        onSourceResolved: file => sourceFiles.push(file),
      });
    }
    const updateMetaFromStat = async () => {
      if (!parseOk || !metaKey) return;
      for (const sourcePath of getRelatedCacheMetaSourcePaths(filePath, [], meta)) {
        const sourceMetaKey = getCacheMetaKey(meta, appid, sourcePath);
        const sourceStat =
          sourcePath === filePath && fileStat
            ? fileStat
            : await readFileStatSafe(sourcePath);
        if (meta.__configRenaming) return;
        if (sourceStat) {
          updateCacheMetaEntry(sourceMetaKey, sourceStat, sourcePath);
          if (sourcePath === filePath) fileStat = sourceStat;
        }
      }
    };
    if (!cur || meta.__configRenaming) return false;
    if (cur === prev) {
      await updateMetaFromStat();
      return retry ? false : "__retry__";
    }
    lastSnapshot.set(snapKey, cur);
    await updateMetaFromStat();
    if (meta.__configRenaming) return false;

    if (lockRuntime && sourceLockRevision !== lockRuntime.revision(filePath)) {
      lastSnapshot.set(snapKey, lockRuntime.rebase(lastSnapshot.get(snapKey), filePath, sourceLockRevision));
      return "__retry__";
    }
    if (pendingCreatedJsonSources.delete(debounceKey)) {
      watcherLogger.info("progress-source:first-valid-read", {
        appid: String(appid), config: meta.name, filePath,
        event: opts?.event || null, bootMode, seedOnly: shouldSeed,
      });
    }
    if (parsedGpd && meta?.config_path) {
      try {
        updateSchemaFromGpd(meta.config_path, parsedGpd);
      } catch {}
    }
    if (parsedTrophy && meta?.config_path) {
      try {
        updateSchemaFromTrophy(meta.config_path, parsedTrophy);
      } catch {}
    }
    if (isPs4 && !isPs4ProgressXml && meta?.config_path) {
      try {
        const parsedPs4 = parsePs4TrophySetDir(
          resolvePs4TrophyDirForMeta(meta) || path.dirname(filePath),
        );
        updateSchemaFromPs4(meta.config_path, parsedPs4);
      } catch {}
    }

    if (!preserveUnblockAutoSelectSuppression) {
      // Drop only this config's suppression after a real post-unblock change.
      releaseUnblockSuppression(appid, meta);
    }

    const isFirstSeed =
      initial && !forceEmptyPrev && Object.keys(prev || {}).length === 0;
    if (isFirstSeed && bootMode) {
      if (typeof onSeedCache === "function") {
        try {
          onSeedCache({
            appid: String(appid),
            configName: meta.name,
            platform: meta?.platform || null,
            ...(isPcPort ? localPortState.cacheOptions(meta) : isRecomp ? x360Recomp.profileOptions(meta) : {}),
            savePath: effectiveSnapshotSavePath,
            filePath,
            snapshot: cur,
          });
        } catch {}
      }
      return false;
    }

    // Historical Steam transitions still update disk/UI, but must not notify
    // or make a background cloud refresh look like local game activity.
    const historicalSteamUnlocks = isSteamOfficial ? Object.keys(cur).filter(key =>
      cur[key]?.earned && !prev[key]?.earned && SteamOfficialNotifications.isHistoricalUnlock(cur[key])) : [];
    if (historicalSteamUnlocks.length) {
      prev = { ...prev };
      for (const key of historicalSteamUnlocks) prev[key] = cur[key];
      watcherLogger.info("steam-official:historical-unlocks-suppressed", {
        appid: String(appid), config: meta.name, filePath,
        achievements: historicalSteamUnlocks, maxAgeHours: 24,
      });
    }

    // Platinum check (schema-aware)
    const schemaPath = resolveAchievementsSchemaPath(meta);
    const schemaArr =
      schemaPath && fs.existsSync(schemaPath) ? readJsonSafe(schemaPath) : null;
    if ((isRpcs3 || isPs4 || isPs4Recomp || isPs3Recomp) && Array.isArray(schemaArr) && schemaArr.length > 0) {
      // The schema is authoritative, including configs imported before the flag existed.
      meta.native_platinum = schemaHasNativePlatinum(schemaArr);
    }
    const schemaNames = Array.isArray(schemaArr)
      ? schemaArr
          .map((a) => (a && a.name ? String(a.name) : null))
          .filter(Boolean)
      : [];
    const hasSchema = schemaNames.length > 0;

    const isEarnedByName = (name) => {
      if (!name) return false;
      if (cur?.[name]?.earned) return true;
      if (/^ach_/i.test(name)) {
        const alt = name.replace(/^ach_/i, "");
        return !!cur?.[alt]?.earned;
      }
      const withPrefix = `ach_${name}`;
      return !!cur?.[withPrefix]?.earned;
    };

    let earnedCount = 0;
    let total = 0;
    if (hasSchema) {
      total = schemaNames.length;
      earnedCount = schemaNames.filter(isEarnedByName).length;
    }
    const cfgFile = configsDir && meta?.name ? path.join(configsDir, `${meta.name}.json`) : null;
    let externalCompletion = null, externalPrevious = null;
    if (hasSchema && meta?.native_platinum !== true &&
        fs.existsSync(path.join(path.dirname(schemaPath), "platinum.json"))) {
      try {
        const config = cfgFile ? readJsonSafe(cfgFile) : null;
        const enrichment = require("./platinum-enrichment");
        externalCompletion = enrichment.externalCompletionState(config, schemaArr, cur);
        if (externalCompletion) {
          const required = new Set(externalCompletion.required_achievement_ids);
          externalPrevious = enrichment.completionSnapshot(schemaArr.filter(row => required.has(row.name)), prev,
            { name: enrichment.COMPLETION_ID })[enrichment.COMPLETION_ID];
        }
      } catch {}
    }
    const isFull = externalCompletion ? externalCompletion.earned === true : hasSchema && total > 0 && earnedCount === total;

    const platinumKey = buildScopedRuntimeKey({
      appid,
      platform: meta?.platform,
      configName: meta?.name,
      source: isPcPort ? localPortState.progressPath(meta) : isRecomp ? x360Recomp.progressPath(meta) : "",
    });
    if ((isRecomp || isPcPort) && !isFull) platinumNotifiedByApp.delete(platinumKey);
    const alreadyPlatinum = (isRecomp || isPcPort) ? platinumNotifiedByApp.has(platinumKey) :
      meta.platinum === true || platinumNotified.has(meta.name) || platinumNotifiedByApp.has(platinumKey);
    const suppressPlatinumNotification = (isSteamOfficial && SteamOfficialNotifications.isHistoricalCompletion(
      cur, externalCompletion?.required_achievement_ids || schemaNames)) ||
      externalPrevious?.earned === true || shouldSuppressPlatinumNotification({
      initial,
      shouldSeed,
      bootMode,
    });
    if (isFull && !alreadyPlatinum && !isKyty) {
      // persist flag once
      if (cfgFile && fs.existsSync(cfgFile)) {
        try {
          const data = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
          data.platinum = true;
          writeJsonAtomicSync(cfgFile, data, { backup: true });
          meta.platinum = true;
          try {
            onPlatinumStatePersisted?.({
              appid: String(appid),
              configName: meta.name,
              platform: meta?.platform || null,
              platinum: true,
              unlocked: earnedCount,
              total,
            });
          } catch {}
        } catch {}
      } else {
        meta.platinum = true;
      }

      platinumNotified.add(meta.name);
      platinumNotifiedByApp.add(platinumKey);
      if (meta?.native_platinum !== true) {
        if (suppressPlatinumNotification) {
          watcherLogger.info("platinum:initial-notification-suppressed", {
            appid: String(appid),
            config: meta?.name || null,
            initial,
            seedOnly: shouldSeed,
            bootMode,
          });
        } else {
          try {
            onPlatinumComplete?.({
              appid: String(appid),
              configName: meta.name,
              platform: meta?.platform || null,
              snapshot: cur,
              savePath: meta.save_path || null,
              configPath: meta.config_path || null,
              isActive: isActiveConfig,
            });
          } catch {}
        }
      } else {
        watcherLogger.info("platinum:native-achievement", {
          appid: String(appid),
          config: meta?.name || null,
        });
      }
    }

    if (pendingAutoSelect.has(meta.name) && isConfigActive?.(meta.name)) {
      pendingAutoSelect.delete(meta.name);
      autoSelectEmitted.delete(meta.name);
    }
    const prevWasEmpty = Object.keys(prev || {}).length === 0;
    const localPatchWatcherOwnsNotifications =
      isPcPort ||
      isRecomp ||
      isMarkerPatch ||
      isMadnessPatch ||
      isXLiveLessNess ||
      isFf7AchievementDat;
    if (
      !initial &&
      isActiveConfig &&
      !localPatchWatcherOwnsNotifications &&
      !forceEmptyPrev &&
      !prevWasEmpty
    ) {
      return false;
    }
    if (shouldSeed) {
      try {
        onSeedCache({
          appid: String(appid),
          configName: meta.name,
          platform: meta?.platform || null,
          ...(isPcPort ? localPortState.cacheOptions(meta) : isRecomp ? x360Recomp.profileOptions(meta) : {}),
          savePath: effectiveSnapshotSavePath,
          filePath,
          snapshot: cur,
        });
      } catch {}
      bootDashDebounce.pending = true;
      clearTimeout(bootDashDebounce.t);
      bootDashDebounce.t = setTimeout(() => {
        if (bootDashDebounce.pending) {
          bootDashDebounce.pending = false;
          try {
            emitDashboardRefresh({
              mode: "summary",
              reason: "boot-cache-seed",
            });
          } catch {}
        }
      }, 150);
      return false;
    }

    watcherLogger.info("initial-notify:eval-snapshot", {
      appid: String(appid),
      config: meta.name,
      entries: Object.keys(cur || {}).length,
      earned: Object.values(cur || {}).filter((x) => x?.earned).length,
      initial,
      retry,
      ...(inspectLocalAchievementSource(meta, filePath).applies ? {
        filePath, sourceFiles: sourceFiles.length ? sourceFiles : [filePath],
        savePath: meta.save_path, previousEntries: Object.keys(prev || {}).length,
        event: opts?.event || null, stage: initial ? "initial-notify" : retry ? "retry" : "live",
        ...(() => { const stat = readFileStatSyncSafe(filePath); return stat ? { fileSize: stat.size, mtimeMs: stat.mtimeMs } : {}; })(),
      } : {}),
    });

    const lang = resolveAchievementLanguage(
      meta,
      readPrefsSafe().language || "english",
    );
    let touched = false;
    for (const [achKey, nowVal] of Object.entries(cur)) {
      const oldVal = prev[achKey];
      const becameEarned = nowVal.earned && (!oldVal || !oldVal.earned);
      const nowProgress = Number(nowVal?.progress);
      const nowMax = Number(nowVal?.max_progress);
      const oldProgress = Number(oldVal?.progress);
      const oldMax = Number(oldVal?.max_progress);
      const hasProgressValues =
        Number.isFinite(nowProgress) && Number.isFinite(nowMax) && nowMax > 0;
      const hasOldProgressValues =
        Number.isFinite(oldProgress) && Number.isFinite(oldMax) && oldMax > 0;
      const progressChanged =
        !nowVal.earned &&
        hasProgressValues &&
        (hasOldProgressValues
          ? nowProgress !== oldProgress || nowMax !== oldMax
          : nowProgress > 0);
      if (initial) {
        watcherLogger.info("initial-notify:entry-check", {
          appid: String(appid),
          config: meta.name,
          key: achKey,
          nowEarned: nowVal?.earned,
          oldEarned: oldVal?.earned,
          nowProgress: nowVal?.progress,
          oldProgress: oldVal?.progress,
          becameEarned,
          progressChanged,
          active: isActiveConfig,
        });
      }
      if (!becameEarned && !progressChanged) continue;
      if (
        becameEarned &&
        (isRpcs3 ||
          isRecomp ||
          isPcPort ||
          isLumaPlay ||
          isMarkerPatch ||
          isMadnessPatch ||
          isXLiveLessNess ||
          isFf7AchievementDat)
      ) {
        if (!nowVal.earned_time) nowVal.earned_time = Date.now();
      }
      if (
        !initial &&
        isActiveConfig &&
        !localPatchWatcherOwnsNotifications &&
        !forceEmptyPrev &&
        !prevWasEmpty
      )
        continue;
      touched = true;
      const cfgEntry = getConfigEntry(meta, achKey);
      if (!initial && isActiveConfig && !localPatchWatcherOwnsNotifications) {
        continue;
      }
      if (becameEarned && onEarned) {
        watcherLogger.info("earned-detected", {
          appid: String(appid),
          config: meta?.name || null,
          achievement: achKey,
        });
        if (isXenia) {
          let imageId =
            cfgEntry?.imageId !== undefined && cfgEntry?.imageId !== null
              ? cfgEntry.imageId
              : resolveXeniaImageId(parsedGpd, achKey);
          if (imageId === undefined || imageId === null) {
            watcherLogger.warn("xenia:notify:no-image-id", {
              appid: String(meta?.appid || appid || ""),
              config: meta?.name || null,
              achievement: String(achKey),
            });
            continue;
          }
          const ready = await waitForXeniaAchievementIcon(
            meta,
            achKey,
            imageId,
            parsedGpd,
            resolveGpdPathForMeta,
          );
          if (meta.__configRenaming) return false;
          if (!ready) continue;
        }
        onEarned({
          name: String(cfgEntry?.name || achKey),
          displayName: cfgEntry
            ? getSafeLocalizedText(cfgEntry.displayName, lang)
            : achKey,
          description: cfgEntry
            ? getSafeLocalizedText(cfgEntry.description, lang)
            : "",
          hidden: Number(cfgEntry?.hidden) === 1 || cfgEntry?.hidden === "true",
          icon: cfgEntry?.icon || "",
          icon_gray: cfgEntry?.icon_gray || cfgEntry?.icongray || "",
          appid: String(meta?.appid || appid || ""),
          platform: meta?.platform || "",
          config_path: meta.config_path || null,
          configName: meta?.name || null,
          language: lang,
          points: cfgEntry?.points ?? cfgEntry?.gamerscore,
          gamerscore: cfgEntry?.gamerscore ?? cfgEntry?.points,
          ...(isPs4Recomp ? { ps4RecompScope: ps4Recomp.cacheScope(meta) } : {}),
          ...(isRecomp ? { x360RecompScope: x360Recomp.cacheScope(meta) } : {}),
          rarityPct: cfgEntry?.rarityPct,
          raritySource: cfgEntry?.raritySource,
          trophyType: cfgEntry?.trophyType || cfgEntry?.trophy_type,
          preset: null,
          position: null,
          sound: null,
          skipScreenshot: false,
          isTest: false,
        });
      }

      if (
        progressChanged &&
        onProgress &&
        !(
          isConfigActive?.(meta.name) &&
          !localPatchWatcherOwnsNotifications &&
          !forceEmptyPrev &&
          !prevWasEmpty
        )
      ) {
        watcherLogger.info("progress-detected", {
          appid: String(appid),
          config: meta?.name || null,
          achievement: achKey,
          progress: nowVal.progress || 0,
          max: nowVal.max_progress || 0,
        });
        onProgress({
          displayName: cfgEntry
            ? getSafeLocalizedText(cfgEntry.displayName, lang)
            : achKey,
          icon: cfgEntry?.icon || "",
          progress: nowVal.progress || 0,
          max_progress: nowVal.max_progress || 0,
          config_path: meta.config_path || null,
          configName: meta?.name || null,
          language: lang,
        });
      }
    }
    // avoid double persistence on the initial boot/read (already done in seedInitialSnapshot)
    if ((((touched || ((isRecomp || isPcPort) && parseOk)) && !initial) || historicalSteamUnlocks.length > 0) && typeof onSeedCache === "function") {
      try {
        onSeedCache({
          appid: String(appid),
          configName: meta.name,
          platform: meta?.platform || null,
          ...(isPcPort ? localPortState.cacheOptions(meta) : isRecomp ? x360Recomp.profileOptions(meta) : {}),
          savePath: effectiveSnapshotSavePath,
          filePath,
          snapshot: cur,
        });
      } catch {}
    }
    if (historicalSteamUnlocks.length) {
      emitDashboardRefresh({ mode: "targeted", reason: "steam-official-history", configNames: [meta.name] });
    }
    return touched;
  }

  function getActiveLumaPlayWatcherEntries() {
    const entries = [];
    for (const bucket of appidSaveWatchers.values()) {
      if (!(bucket instanceof Map)) continue;
      for (const watcher of bucket.values()) {
        if (!watcher?.isLumaPlayEventWatcher) continue;
        if (watcher.closed) continue;
        if (!watcher.meta || !watcher.appid) continue;
        entries.push(watcher);
      }
    }
    return entries;
  }

  function mergeLumaPlayDiscoveryOptions(previous = {}, next = {}) {
    return {
      autoRebuild:
        previous?.autoRebuild !== false || next?.autoRebuild !== false,
    };
  }

  function clearLumaPlayDiscoveryTimer() {
    if (lumaPlayDiscoveryTimer) {
      clearTimeout(lumaPlayDiscoveryTimer);
      lumaPlayDiscoveryTimer = null;
    }
  }

  function scheduleLumaPlayDiscoveryTick(
    options = {},
    delayMs = LUMAPLAY_DISCOVERY_DEBOUNCE_MS,
  ) {
    if (process.platform !== "win32") return;
    lumaPlayDiscoveryScheduledOptions = mergeLumaPlayDiscoveryOptions(
      lumaPlayDiscoveryScheduledOptions || {},
      options || {},
    );
    if (bootMode || rescanInProgress.value || lumaPlayDiscoveryRunning) {
      lumaPlayDiscoveryPending = true;
      return;
    }
    clearLumaPlayDiscoveryTimer();
    lumaPlayDiscoveryTimer = setTimeout(
      () => {
        lumaPlayDiscoveryTimer = null;
        const scheduledOptions = lumaPlayDiscoveryScheduledOptions || {};
        lumaPlayDiscoveryScheduledOptions = null;
        runLumaPlayDiscoveryTick(scheduledOptions).catch(() => {});
      },
      Math.max(0, Number(delayMs) || 0),
    );
  }

  async function evaluateLumaPlayWatcherEntry(
    entry,
    { initial = false, retry = false, lumaPlayReadCache = null } = {},
  ) {
    if (!entry || entry.closed) return;
    if (entry.running) {
      entry.pending = true;
      return;
    }
    entry.running = true;
    try {
      const result = await evaluateFile(entry.appid, entry.meta, "", {
        initial,
        retry,
        forceEmptyPrev: false,
        isAddEvent: false,
        lumaPlayReadCache,
      });
      if (result === "__retry__") {
        if (!entry.retryTimer && !entry.closed) {
          entry.retryTimer = setTimeout(() => {
            entry.retryTimer = null;
            evaluateLumaPlayWatcherEntry(entry, {
              initial,
              retry: true,
            }).catch(() => {});
          }, 250);
        }
        return;
      }
      if (result) {
        try {
          broadcastAll("refresh-achievements-table");
          broadcastAll("achievements:file-updated", {
            appid: String(entry.appid),
            configName: entry.meta?.name || null,
          });
        } catch {}
        if (
          !bootMode &&
          !isRecentlyUnblocked(entry.appid, entry.meta) &&
          !isAutoSelectSuppressedForMeta(entry.appid, entry.meta)
        ) {
          setTimeout(() => enqueueAutoSelect(entry.meta), 0);
        }
      } else if (initial) {
        try {
          broadcastAll("refresh-achievements-table");
        } catch {}
      }
    } catch {
    } finally {
      entry.running = false;
      if (entry.pending && !entry.closed) {
        entry.pending = false;
        setTimeout(() => {
          evaluateLumaPlayWatcherEntry(entry).catch(() => {});
        }, 0);
      }
    }
  }

  async function runLumaPlayDiscoveryTick(options = {}) {
    if (process.platform !== "win32") return;
    if (!isLumaPlayWatcherEnabled()) {
      lumaPlayDiscoveryPending = false;
      stopLumaPlayDiscoveryPolling();
      return;
    }
    if (bootMode || rescanInProgress.value) {
      lumaPlayDiscoveryPending = true;
      return;
    }
    if (lumaPlayDiscoveryRunning) {
      lumaPlayDiscoveryPending = true;
      return;
    }
    lumaPlayDiscoveryRunning = true;
    try {
      do {
        lumaPlayDiscoveryPending = false;
        clearLumaPlayReadCache();
        const lumaPlayReadCache = new Map();
        await scanLumaPlayRegistryOnce({
          suppressInitialNotify: true,
          autoRebuild: options.autoRebuild !== false,
          lumaPlayReadCache,
        });
        const entries = getActiveLumaPlayWatcherEntries();
        for (const entry of entries) {
          await evaluateLumaPlayWatcherEntry(entry, {
            initial: false,
            retry: false,
            lumaPlayReadCache,
          });
        }
      } while (
        lumaPlayDiscoveryPending &&
        !bootMode &&
        !rescanInProgress.value
      );
    } catch (err) {
      watcherLogger.warn("lumaplay:realtime-event-failed", {
        error: err?.message || String(err),
      });
    } finally {
      lumaPlayDiscoveryRunning = false;
      if (lumaPlayDiscoveryPending && !bootMode && !rescanInProgress.value) {
        scheduleLumaPlayDiscoveryTick(options);
      }
    }
  }

  function runInitialSeedForMeta(id, meta, candidates, options = {}) {
    const ownedCandidates = localSeedCandidates(meta, candidates, "initial-seed-candidate");
    if (candidates.length && !ownedCandidates.length) return;
    candidates = ownedCandidates;
    const suppressInitialNotify = options.suppressInitialNotify === true;
    const bornInBoot = options.bornInBoot === true;
    const xeniaTargetBeforeSeed = isXeniaMeta(meta)
      ? pickExistingSeedTargetForMeta(meta, candidates)
      : "";
    let xeniaCachedBeforeSeed = null;
    if (xeniaTargetBeforeSeed && typeof getCachedSnapshot === "function") {
      try {
        const cached = getCachedSnapshot(
          meta?.name || id,
          meta?.platform || null,
          {
            appid: id,
            filePath: xeniaTargetBeforeSeed,
            savePath: xeniaTargetBeforeSeed || meta?.save_path || null,
          },
        );
        if (cached && typeof cached === "object" && !Array.isArray(cached)) {
          xeniaCachedBeforeSeed = cached;
        }
      } catch {}
    }
    seedInitialSnapshot(id, meta, candidates, true, {
      suppressInitialNotify,
      bornInBoot,
    });
    if (pendingInitialNotify.has(meta.name)) {
      const existingTarget =
        xeniaTargetBeforeSeed ||
        pickExistingSeedTargetForMeta(meta, candidates);
      pendingInitialNotify.delete(meta.name);
      if (existingTarget) {
        const preferredMeta = pickMetaForPath(id, existingTarget) || meta;
        const fromUnblock = isRecentlyUnblocked(id, preferredMeta);
        setTimeout(() => {
          (async () => {
            watcherLogger.info("initial-notify:attempt", {
              appid: id,
              config: preferredMeta.name,
              target: existingTarget,
            });
            const doEval = async (retryFlag = false) => {
              const isXeniaInitialNotify = isXeniaMeta(preferredMeta);
              if (isXeniaInitialNotify && xeniaCachedBeforeSeed) {
                lastSnapshot.set(
                  makeSnapshotKey(preferredMeta, id, {
                    filePath: existingTarget,
                    savePath: existingTarget,
                  }),
                  xeniaCachedBeforeSeed,
                );
              }
              const evalOpts = {
                initial: true,
                retry: retryFlag,
                forceEmptyPrev: fromUnblock
                  ? false
                  : isXeniaInitialNotify
                    ? !xeniaCachedBeforeSeed
                    : true,
                preserveUnblockAutoSelectSuppression: fromUnblock,
              };
              const result = await evaluateFile(
                id,
                preferredMeta,
                existingTarget,
                evalOpts,
              );
              watcherLogger.info("initial-notify:result", {
                appid: id,
                config: preferredMeta.name,
                result,
                retry: retryFlag,
                fromUnblock,
              });
              if (result === "__retry__") {
                await sleep(1000);
                return await doEval(true);
              }
              return result;
            };

            const evalResult = await doEval();

            if (fromUnblock) {
              watcherLogger.info("auto-select:skip-unblock-reseed", {
                appid: id,
                config: preferredMeta.name,
              });
              return;
            }

            if (
              evalResult === true &&
              !bootMode &&
              !isConfigActive?.(preferredMeta.name) &&
              !pendingAutoSelect.has(preferredMeta.name) &&
              !isAutoSelectSuppressedForMeta(id, preferredMeta)
            ) {
              enqueueAutoSelect(preferredMeta);
            }
          })();
        });
      } else {
        watcherLogger.info("initial-notify:no-target", {
          appid: id,
          config: meta.name,
          candidates: candidates.length,
        });
      }
    }
  }

  function getDeferredSeedOverlayGateDelayMs() {
    if (deferredSeedOverlayGateDone) return 0;
    const now = Date.now();

    if (global.bootOverlayHidden === true) {
      if (!deferredSeedOverlayHiddenSeenAt) {
        deferredSeedOverlayHiddenSeenAt = now;
      }
      const elapsedSinceOverlayHidden = now - deferredSeedOverlayHiddenSeenAt;
      const remainingMs =
        BOOT_DEFERRED_SEED_AFTER_OVERLAY_HIDE_DELAY_MS -
        elapsedSinceOverlayHidden;
      if (remainingMs <= 0) {
        deferredSeedOverlayGateDone = true;
        watcherLogger.info("deferred-seed:overlay-gate-open", {
          reason: "overlay-hidden",
          delayMs: BOOT_DEFERRED_SEED_AFTER_OVERLAY_HIDE_DELAY_MS,
        });
        return 0;
      }
      return remainingMs;
    }

    if (!deferredSeedOverlayWaitStartedAt) {
      deferredSeedOverlayWaitStartedAt = now;
    }
    const waitedMs = now - deferredSeedOverlayWaitStartedAt;
    if (waitedMs >= BOOT_DEFERRED_SEED_OVERLAY_WAIT_MAX_MS) {
      deferredSeedOverlayGateDone = true;
      if (!deferredSeedOverlayWaitWarned) {
        deferredSeedOverlayWaitWarned = true;
        watcherLogger.warn("deferred-seed:overlay-gate-timeout", {
          waitedMs,
          maxMs: BOOT_DEFERRED_SEED_OVERLAY_WAIT_MAX_MS,
        });
      }
      return 0;
    }
    return BOOT_DEFERRED_SEED_OVERLAY_POLL_MS;
  }

  function scheduleDeferredSeedPumpAfterOverlayGate() {
    const gateDelayMs = getDeferredSeedOverlayGateDelayMs();
    scheduleDeferredSeedPump(gateDelayMs > 0 ? gateDelayMs : 0);
  }

  function scheduleDeferredSeedPump(delayMs = 0) {
    if (deferredSeedPumpTimer) return;
    deferredSeedPumpTimer = setTimeout(
      () => {
        deferredSeedPumpTimer = null;
        pumpDeferredSeedQueue().catch(() => {});
      },
      Math.max(0, Number(delayMs) || 0),
    );
  }

  function queueDeferredSeed(task) {
    const bornInBoot = task?.bornInBoot === true;
    const configName = String(task?.meta?.name || "");
    if (!configName) {
      runInitialSeedForMeta(task?.id, task?.meta, task?.candidates || [], {
        suppressInitialNotify: task?.suppressInitialNotify === true,
        bornInBoot,
      });
      return;
    }
    if (
      deferredSeedByConfig.has(configName) ||
      deferredSeedPendingConfigs.has(configName) ||
      deferredSeedActiveConfigs.has(configName)
    ) {
      return;
    }
    deferredSeedByConfig.set(configName, {
      ...task,
      bornInBoot,
    });
    deferredSeedQueue.push(configName);
    deferredSeedPendingConfigs.add(configName);
    scheduleDeferredSeedPump(bootMode ? 200 : 0);
  }

  function flushDeferredSeedForConfig(configName) {
    const key = String(configName || "");
    if (!key) return false;
    if (deferredSeedActiveConfigs.has(key)) return "__active__";
    const task = deferredSeedByConfig.get(key);
    if (!task) {
      deferredSeedPendingConfigs.delete(key);
      return false;
    }
    deferredSeedByConfig.delete(key);
    try {
      runInitialSeedForMeta(task.id, task.meta, task.candidates || [], {
        suppressInitialNotify: task.suppressInitialNotify === true,
        bornInBoot: task.bornInBoot === true,
      });
    } finally {
      deferredSeedPendingConfigs.delete(key);
    }
    return true;
  }

  async function pumpDeferredSeedQueue() {
    if (deferredSeedPumpRunning) return;
    if (!deferredSeedQueue.length) return;
    if (bootMode && global.bootUiReady !== true) {
      scheduleDeferredSeedPump(250);
      return;
    }
    const gateDelayMs = getDeferredSeedOverlayGateDelayMs();
    if (gateDelayMs > 0) {
      scheduleDeferredSeedPump(gateDelayMs);
      return;
    }
    deferredSeedPumpRunning = true;
    const yieldIfNeeded = createTimeSlicer(BOOT_ATTACH_SLICE_MS);
    try {
      while (deferredSeedQueue.length) {
        const configName = deferredSeedQueue.shift();
        if (!configName) continue;
        const task = deferredSeedByConfig.get(configName);
        if (!task) continue;
        if (deferredSeedActiveConfigs.has(configName)) continue;
        deferredSeedByConfig.delete(configName);
        deferredSeedActiveConfigs.add(configName);
        try {
          runInitialSeedForMeta(task.id, task.meta, task.candidates || [], {
            suppressInitialNotify: task.suppressInitialNotify === true,
            bornInBoot: task.bornInBoot === true,
          });
        } finally {
          deferredSeedPendingConfigs.delete(configName);
          deferredSeedActiveConfigs.delete(configName);
        }
        if (yieldIfNeeded) await yieldIfNeeded();
        if (DEFERRED_SEED_ITEM_DELAY_MS > 0) {
          await sleep(DEFERRED_SEED_ITEM_DELAY_MS);
        }
      }
    } finally {
      deferredSeedPumpRunning = false;
      if (deferredSeedQueue.length) scheduleDeferredSeedPump(100);
    }
  }

  function attachSaveWatcherForAppId(appid, options = {}) {
    const suppressInitialNotify = options.suppressInitialNotify === true;
    const deferInitialSeed = options.deferInitialSeed === true;
    const deferLumaPlayPolling = options.deferLumaPlayPolling === true;
    appid = String(appid);
    const metas = getConfigMetas(appid);
    if (!metas.length) return 0;
    const bucketBefore = appidSaveWatchers.get(appid);
    const watcherCountBefore =
      bucketBefore instanceof Map ? bucketBefore.size : 0;
    metas.forEach((meta) =>
      attachWatcherForMeta(meta, {
        suppressInitialNotify,
        deferInitialSeed,
        deferLumaPlayPolling,
      }),
    );
    const bucketAfter = appidSaveWatchers.get(appid);
    const watcherCountAfter = bucketAfter instanceof Map ? bucketAfter.size : 0;
    return Math.max(0, watcherCountAfter - watcherCountBefore);
  }

  function attachWatcherForMeta(meta, options = {}) {
    const suppressInitialNotify = options.suppressInitialNotify === true;
    const deferInitialSeed = options.deferInitialSeed === true;
    const deferLumaPlayPolling = options.deferLumaPlayPolling === true;
    const isLumaPlay = isLumaPlayMeta(meta);
    const isMarkerPatch = isMarkerPatchConfig(meta);
    const isMadnessPatch = isMadnessPatchConfig(meta);
    const isXLiveLessNess = localGfwl.isLocalGfwlConfig(meta);
    const isFf7AchievementDat = isFf7AchievementDatConfig(meta);
    if (
      !meta?.save_path &&
      !isLumaPlay &&
      !isMarkerPatch &&
      !isMadnessPatch &&
      !isXLiveLessNess &&
      !isFf7AchievementDat &&
      normalizePlatform(meta?.platform) !== "x360recomp"
    )
      return;
    const appid = String(meta.appid);
    const platform = normalizePlatform(meta?.platform) || null;
    if (isAppIdBlacklisted(appid, platform, options?.blacklistState || null)) {
      watcherLogger.info("watcher:attach-skip-blacklisted", {
        appid,
        platform,
        config: meta?.name || null,
      });
      return;
    }
    if (
      configDeletionGuard.isSuppressed(appid, {
        platform,
        configName: meta?.name,
      })
    ) {
      watcherLogger.info("watcher:attach-skip-config-deleting", {
        appid,
        platform,
        config: meta?.name || null,
      });
      return;
    }
    const bucket = ensureWatcherBucket(appid);
    const registerWatcher = (entry) => {
      entry.meta = meta;
      bucket.set(meta.name, entry);
    };
    if (platform === "x360recomp") recompProgressDiscovery.register(meta);
    if (bucket.has(meta.name)) return;

    if (platform === "ps4recomp") {
      if (isPathBlocked(meta.ps4_recomp_install_root) || isPathBlocked(ps4Recomp.progressPath(meta))) return;
      let sourceWriteError = "";
      const entry = ps4RecompWatch.watchConfig(meta, {
        getCached: () => getCachedSnapshot?.(meta.name, platform, ps4Recomp.cacheOptions(meta)),
        onSourceChange: (file) => {
          const configFile = path.join(configsDir, `${meta.name}.json`), data = readJsonSafe(configFile);
          if (meta.__ps4RecompClosed || meta.__ps4RecompSourcePending || data?.platform !== "ps4recomp" || data.appid !== meta.appid ||
              !ps4Recomp.samePath(data.ps4_recomp_install_root, meta.ps4_recomp_install_root) ||
              !ps4Recomp.samePath(data.ps4_recomp_user_root, meta.ps4_recomp_user_root) ||
              (meta.recomp_source_progress && JSON.stringify(data.recomp_source_progress) !== JSON.stringify(meta.recomp_source_progress)) ||
              String(data.ps4_recomp_user_id || "") !== String(meta.ps4_recomp_user_id || "")) return;
          try {
            // One atomic attempt in this turn keeps a concurrent renderer edit
            // from being overwritten by a stale asynchronous config copy.
            // A temporary Windows lock retries on the next normal read, while
            // achievement evaluation continues immediately.
            if (!ps4Recomp.samePath(data.save_path, file)) writeJsonAtomicSync(configFile, { ...data, save_path: file }, { backup: true, attempts: 1 });
          } catch (error) {
            if (sourceWriteError !== error.message) watcherLogger.warn("ps4recomp:watch:source-save-pending", { config: meta.name, error: error.message });
            sourceWriteError = error.message;
            return;
          }
          sourceWriteError = "";
          meta.save_path = file;
          watcherLogger.info("ps4recomp:watch:source", { config: meta.name, source: file });
          broadcastAll("configs:changed");
        },
        onCheckpoint: (snapshot) => {
          if (meta.__ps4RecompClosed) return;
          onSeedCache?.({ appid, configName: meta.name, platform, ...ps4Recomp.cacheOptions(meta), snapshot });
        },
        onSeed: (snapshot) => {
          const options = ps4Recomp.cacheOptions(meta);
          lastSnapshot.set(makeSnapshotKey(meta, appid, options), snapshot);
          onSeedCache?.({ appid, configName: meta.name, platform, ...options, snapshot });
          const schema = readJsonSafe(path.join(meta.config_path, "achievements.json")) || [];
          const key = buildScopedRuntimeKey({ appid, platform, configName: meta.name, source: ps4Recomp.progressPath(meta) });
          if (schema.length && schema.every((item) => snapshot[item.name]?.earned)) platinumNotifiedByApp.add(key);
          else platinumNotifiedByApp.delete(key);
        },
        onEvent: async (file, snapshot) => {
          const touched = await evaluateFile(appid, meta, file, { pcPortsSnapshot: snapshot });
          if (meta.__ps4RecompClosed) return;
          broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "summary", reason: "ps4recomp-progress", configName: meta.name });
          if (touched === true && !bootMode) enqueueAutoSelect(meta);
        },
        onSettingsChange: () => scanPs4RecompRoot(meta.ps4_recomp_package_owner || meta.ps4_recomp_install_root, { sourceRefresh: true }),
        onPendingContext: () => watcherLogger.info("ps4recomp:watch:waiting-runtime", { config: meta.name, source: ps4Recomp.progressPath(meta) }),
        onRefresh: () => {
          broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "summary", reason: "ps4recomp-history-recovered", configName: meta.name });
        },
        onError: (error) => watcherLogger.warn("ps4recomp:watch:pending", { config: meta.name, error }),
      });
      registerWatcher(entry);
      return;
    }

    if (platform === "ps3recomp") {
      if (isPathBlocked(meta.ps3_recomp_install_root) || isPathBlocked(ps3Recomp.progressPath(meta))) return;
      const entry = ps3RecompWatch.watchConfig(meta, {
        getCached: () => getCachedSnapshot?.(meta.name, platform, ps3Recomp.cacheOptions(meta)),
        onSeed: (snapshot) => {
          const options = ps3Recomp.cacheOptions(meta);
          lastSnapshot.set(makeSnapshotKey(meta, appid, options), snapshot);
          onSeedCache?.({ appid, configName: meta.name, platform, ...options, snapshot });
          const schema = readJsonSafe(path.join(meta.config_path, "achievements.json")) || [];
          const key = buildScopedRuntimeKey({ appid, platform, configName: meta.name, source: ps3Recomp.progressPath(meta) });
          if (schema.length && schema.every((item) => snapshot[item.name]?.earned)) platinumNotifiedByApp.add(key);
          else platinumNotifiedByApp.delete(key);
        },
        onEvent: async (file, snapshot) => {
          const touched = await evaluateFile(appid, meta, file, { pcPortsSnapshot: snapshot });
          if (meta.__ps3RecompClosed) return;
          broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "summary", reason: "ps3recomp-progress", configName: meta.name });
          if (touched === true && !bootMode) enqueueAutoSelect(meta);
        },
        onError: (error) => watcherLogger.warn("ps3recomp:watch:pending", { config: meta.name, error }),
      });
      registerWatcher(entry);
      return;
    }

    if (fh2Achievements.isConfig(meta)) {
      if (isPathBlocked(meta.achievement_source.installRoot) || isPathBlocked(fh2Achievements.progressPath(meta))) return;
      const entry = fh2Achievements.watchConfig(meta, {
        getCached: () => getCachedSnapshot?.(meta.name, platform),
        onSeed: snapshot => {
          lastSnapshot.set(makeSnapshotKey(meta, appid), snapshot);
          onSeedCache?.({ appid, configName: meta.name, platform, snapshot });
          const schema = readJsonSafe(path.join(meta.config_path, "achievements.json")) || [];
          const key = buildScopedRuntimeKey({ appid, platform, configName: meta.name, source: fh2Achievements.progressPath(meta) });
          if (schema.length && schema.every(item => snapshot[item.name]?.earned)) platinumNotifiedByApp.add(key);
          else platinumNotifiedByApp.delete(key);
        },
        onEvent: async (file, snapshot) => {
          const touched = await evaluateFile(appid, meta, file, { pcPortsSnapshot: snapshot });
          if (meta.__pcPortsClosed) return;
          broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "summary", reason: "fh2-progress", configName: meta.name });
          if (touched === true && !bootMode) enqueueAutoSelect(meta);
        },
        onError: error => watcherLogger.warn("fh2:watch:pending", { config: meta.name, error }),
      });
      registerWatcher(entry);
      return;
    }

    if (platform === "pcports") {
      if (isPathBlocked(meta.pc_port_install_root) || isPathBlocked(pcPorts.progressPath(meta))) return;
      const entry = pcPortsWatch.watchConfig(meta, {
        getCached: () => getCachedSnapshot?.(meta.name, platform, pcPorts.cacheOptions(meta)),
        onSeed: (snapshot) => {
          const options = pcPorts.cacheOptions(meta);
          lastSnapshot.set(makeSnapshotKey(meta, appid, options), snapshot);
          onSeedCache?.({ appid, configName: meta.name, platform, ...options, snapshot });
          const schema = readJsonSafe(path.join(meta.config_path, "achievements.json")) || [];
          const key = buildScopedRuntimeKey({ appid, platform, configName: meta.name, source: pcPorts.progressPath(meta) });
          if (schema.length && schema.every((item) => snapshot[item.name]?.earned)) platinumNotifiedByApp.add(key);
          else platinumNotifiedByApp.delete(key);
        },
        onEvent: async (file, snapshot) => {
          const touched = await evaluateFile(appid, meta, file, { pcPortsSnapshot: snapshot });
          if (meta.__pcPortsClosed) return;
          broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "summary", reason: "pcports-progress", configName: meta.name });
          if (touched === true && !bootMode) enqueueAutoSelect(meta);
        },
        onError: (error) => watcherLogger.warn("pcports:watch:pending", { config: meta.name, error }),
        onSourceChanged: () => {
          if (meta.pc_port_launcher_root && !meta.__pcPortsClosed) {
            for (const root of meta.pc_port_discovery_roots || [meta.pc_port_launcher_root]) {
              void scanPcPortRoot(root).catch(error => watcherLogger.warn("larp:context:refresh-failed", { error: error.message }));
            }
          }
        },
      });
      registerWatcher(entry);
      return;
    }

    if (platform === "x360recomp") {
      if (!x360Recomp.hasConfirmedProgress(meta)) {
        // Discovery owns pending paths; no guessed save watcher is attached.
        registerWatcher({ appid, meta, observeSince: Math.floor(Date.now() / 1000),
          readyPromise: Promise.resolve(true), close: async () => {} });
        return;
      }
      meta.x360_recomp_profiles = Object.fromEntries(Object.entries(meta.x360_recomp_profiles || {})
        .filter(([profile, root]) => !isPathBlocked(root) &&
          !isPathBlocked(x360Recomp.progressPath(meta, profile) || root)));
      if (!Object.hasOwn(meta.x360_recomp_profiles, meta.x360_recomp_profile)) return;
      const entry = recompWatch.watchConfig(meta, {
        notifyInitialSince: options.recompNotifySince,
        notifyDiscoveredFile: options.recompDiscoveredFile,
        getCached: (profile) => getCachedSnapshot?.(meta.name, platform, x360Recomp.profileOptions(meta, profile)),
        onSeed: (profile, snapshot) => {
          const options = x360Recomp.profileOptions(meta, profile);
          const scoped = { ...meta, x360_recomp_profile: profile };
          lastSnapshot.set(makeSnapshotKey(scoped, appid, options), snapshot);
          const schema = readJsonSafe(path.join(meta.config_path, "achievements.json")) || [];
          const complete = schema.length > 0 && schema.every((entry) => snapshot[String(entry.name)]?.earned);
          const key = buildScopedRuntimeKey({ appid, platform, configName: meta.name, source: options.filePath });
          if (complete) platinumNotifiedByApp.add(key); else platinumNotifiedByApp.delete(key);
          onSeedCache?.({ appid, configName: meta.name, platform, ...options, snapshot });
        },
        onEvent: async (_profile, file, snapshot) => {
          const touched = await evaluateFile(appid, meta, file, { initial: false, recompSnapshot: snapshot });
          if (meta.__x360RecompClosed) return;
          broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "summary", reason: "x360recomp-progress", configName: meta.name });
          if (touched === true && !bootMode) enqueueAutoSelect(meta);
        },
        onPending: (profile, ids) => watcherLogger.warn("x360recomp:metadata:pending", { config: meta.name, profile, ids }),
        onDiscovery: (file) => { if (file) void recompProgressDiscovery.consider(file, meta.name); },
        onWatching: (source) => watcherLogger.info("x360recomp:watch:ready", { config: meta.name, appid, ...source }),
        onError: (error) => watcherLogger.warn("x360recomp:watch:pending", { config: meta.name, error }),
      });
      registerWatcher(entry);
      return;
    }
    if (platform === "kytyps5") {
      const progressPaths = kytyTrophy.resolveProgressPaths(meta);
      const progressPath = progressPaths[0];
      if (!kytyTrophy.parseProgressPath(progressPath)) return;
      const profiles = new Map();
      const pendingBaselines = new Map();
      const profileMeta = (userId) => ({ ...meta, kytyps5_user_id: userId,
        save_path: kytyTrophy.resolveProgressPaths(meta, userId)[0],
        kytyps5_progress_path: kytyTrophy.resolveProgressPaths(meta, userId)[0] });
      const seedBaseline = (userMeta, snapshot) => {
        const source = kytyTrophy.resolveProgressPath(userMeta);
        lastSnapshot.set(makeSnapshotKey(userMeta, appid), snapshot);
        profiles.set(String(userMeta.kytyps5_user_id), snapshot);
        try {
          onSeedCache?.({ appid, configName: meta.name, platform,
            savePath: source, filePath: source, snapshot });
        } catch (error) {
          watcherLogger.warn("kytyps5:cache:seed-failed", { config: meta.name, error: error.message });
        }
      };
      const initialiseProfile = (userId) => {
        const userMeta = profileMeta(userId);
        const cached = getCachedSnapshot?.(meta.name, platform, kytyTrophy.profileOptions(meta, userId)) || {};
        const baseline = kytyTrophy.loadConfigSnapshot(userMeta, cached);
        for (const failure of baseline.failures || []) watcherLogger.warn("kytyps5:progress:invalid", {
          config: meta.name, userId, ...failure,
        });
        pendingBaselines.set(userId, new Set((baseline.failures || [])
          .map((failure) => kytyTrophy.parseProgressPath(failure.progressPath)?.serviceLabel)));
        if (baseline.valid) seedBaseline(userMeta, baseline.snapshot);
        return baseline.valid;
      };
      initialiseProfile(String(meta.kytyps5_user_id));
      const directory = path.dirname(progressPath);
      try {
        for (const file of fs.readdirSync(directory)) {
          const parsed = kytyTrophy.parseProgressPath(path.join(directory, file));
          if (parsed && !profiles.has(parsed.userId)) initialiseProfile(parsed.userId);
        }
      } catch {}
      let closed = false, operation = Promise.resolve();
      meta.__kytyClosed = false;
      // The first unlock creates _Trophies/titleId as well as the JSON file.
      // Watching a missing title directory with depth 0 can strand Chokidar
      // on its parent without reading the newly created directory's contents.
      // Anchor at the existing runtime and prune everything but this title.
      const runtimeRoot = kytyTrophy.parseProgressPath(progressPath).emulatorRoot;
      const watcher = chokidar.watch(runtimeRoot, {
        ignoreInitial: true, ignorePermissionErrors: true,
        depth: 2, followSymlinks: false,
        ignored: (candidate) => {
          const relative = path.relative(candidate, directory);
          // Keep missing parents observable until the first unlock creates them.
          if (!relative || (relative !== ".." && !relative.startsWith(`..${path.sep}`) &&
              !path.isAbsolute(relative))) return false;
          const parsed = kytyTrophy.parseProgressPath(candidate);
          return !parsed || parsed.titleId !== meta.kytyps5_title_id ||
            !kytyTrophy.serviceLabels(meta).includes(parsed.serviceLabel);
        },
        awaitWriteFinish: { stabilityThreshold: 350, pollInterval: 100 },
      });
      const onHit = (filePath) => {
        operation = operation.then(async () => {
          if (closed) return;
          const source = kytyTrophy.parseProgressPath(filePath);
          if (!source) return;
          watcherLogger.info("kytyps5:progress:event", {
            appid, config: meta.name, userId: source.userId,
            activeUserId: String(meta.kytyps5_user_id), serviceLabel: source.serviceLabel,
            filePath,
          });
          if (pendingBaselines.get(source.userId)?.has(source.serviceLabel)) {
            const userMeta = profileMeta(source.userId);
            const previous = profiles.get(source.userId) || {};
            const parsed = kytyTrophy.loadConfigSnapshot(userMeta, previous);
            if (!parsed.valid || parsed.failures?.some((failure) =>
              kytyTrophy.parseProgressPath(failure.progressPath)?.serviceLabel === source.serviceLabel)) return;
            const restored = { ...previous };
            for (const [key, state] of Object.entries(parsed.snapshot)) {
              const label = /^s(\d+)_/.exec(key)?.[1] || "0";
              if (Number(label) === source.serviceLabel) restored[key] = state;
            }
            seedBaseline(userMeta, restored); // Historical unlocks after an invalid initial read stay silent.
            pendingBaselines.get(source.userId).delete(source.serviceLabel);
          }
          if (source.userId !== String(meta.kytyps5_user_id)) {
            const userMeta = profileMeta(source.userId);
            const previous = profiles.get(source.userId) ||
              getCachedSnapshot?.(meta.name, platform, kytyTrophy.profileOptions(meta, source.userId)) || {};
            const parsed = kytyTrophy.loadConfigSnapshot(userMeta, previous);
            if (parsed.valid) seedBaseline(userMeta, parsed.snapshot);
            return; // An inactive profile cannot select the game or emit notifications.
          }
          if (!profiles.has(source.userId)) {
            initialiseProfile(source.userId);
            return;
          }
          let result = await evaluateFile(appid, meta, filePath);
          if (result === "__retry__") {
            await sleep(250);
            if (!closed) result = await evaluateFile(appid, meta, filePath, { retry: true });
          }
          if (closed) return;
          profiles.set(source.userId, lastSnapshot.get(makeSnapshotKey(meta, appid)) || profiles.get(source.userId));
          broadcastAll("refresh-achievements-table");
          broadcastAll("achievements:file-updated", { appid, configName: meta.name });
          emitDashboardRefresh({ mode: "summary", reason: "kytyps5-progress", configName: meta.name });
          if (result === true && !bootMode) enqueueAutoSelect(meta);
        }).catch((error) => watcherLogger.warn("kytyps5:progress:failed", {
          appid, config: meta.name, error: error.message,
        }));
      };
      let resolveReady;
      const readyPromise = new Promise((resolve) => { resolveReady = resolve; });
      watcher.on("add", onHit).on("change", onHit).on("error", (error) => {
        resolveReady(false);
        watcherLogger.warn("kytyps5:watch:error", { appid, error: error.message });
      });
      watcher.once("ready", () => {
        watcherLogger.info("kytyps5:watch:ready", {
          appid, config: meta.name, userId: String(meta.kytyps5_user_id),
          runtimeRoot, directory, progressPaths,
          existingProgressPaths: progressPaths.filter((candidate) => fs.existsSync(candidate)),
        });
        // Observe changes made between taking the baseline and attaching the watcher.
        try {
          for (const file of fs.readdirSync(directory)) {
            const source = path.join(directory, file);
            const parsed = kytyTrophy.parseProgressPath(source);
            if (!closed && parsed && kytyTrophy.serviceLabels(meta).includes(parsed.serviceLabel)) onHit(source);
          }
        } catch {}
        resolveReady(true);
      });
      registerWatcher({ meta, readyPromise, close: async () => {
        closed = true;
        meta.__kytyClosed = true;
        resolveReady(false);
        await watcher.close();
        await operation;
      } });
      return;
    }

    if (isXLiveLessNess) {
      const source = localGfwl.sourceFor(meta);
      const titleRoots = source.watchRoots(meta);
      if (!titleRoots.length) return;
      let closed = false;
      let operation = Promise.resolve();
      const adaptiveWatchers = [];
      const knownStateFiles = new Set();
      const stateReadRetries = new Map();
      const stateReadRetryDelays = [150, 350, 750, 1500, 3000];
      const enqueueOperation = (task) => {
        operation = operation.then(task, task).catch((error) => {
          watcherLogger.warn(`${source.PLATFORM}:evaluate-failed`, {
            appid,
            config: meta?.name || null,
            error: error?.message || String(error),
          });
        });
        return operation;
      };
      const persistActiveSource = (filePath) => {
        const normalized = normalizePrefPath(filePath);
        if (!normalized || !localGfwl.isExpectedStateFile(meta, filePath)) {
          return false;
        }
        const profile = source.profileFromPath(meta, filePath);
        const savePath = path.dirname(filePath);
        const unchanged =
          normalizePrefPath(meta[source.activeFields.file] || "").toLowerCase() ===
            normalized.toLowerCase() &&
          String(meta[source.activeFields.profile] || "") === profile &&
          normalizePrefPath(meta.save_path || "").toLowerCase() ===
            normalizePrefPath(savePath).toLowerCase();
        if (unchanged) return false;
        try {
          const cfgPath = path.join(configsDir, `${meta.name}.json`);
          if (!fs.existsSync(cfgPath)) return false;
          const data = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
          data[source.activeFields.file] = filePath;
          data[source.activeFields.profile] = profile;
          data.save_path = savePath;
          writeJsonAtomicSync(cfgPath, data, { backup: true });
        } catch (error) {
          watcherLogger.warn(`${source.PLATFORM}:active-source-save-failed`, {
            appid,
            config: meta?.name || null,
            stateFile: filePath,
            error: error?.message || String(error),
          });
          return false;
        }
        meta[source.activeFields.file] = filePath;
        meta[source.activeFields.profile] = profile;
        meta.save_path = savePath;
        watcherLogger.info(`${source.PLATFORM}:source-activated`, {
          appid,
          config: meta?.name || null,
          profile,
          stateFile: filePath,
        });
        return true;
      };
      const evaluateStateFile = async (
        filePath,
        initial,
        useCachedBaseline,
        isAddEvent = false,
      ) => {
        if (closed || !filePath) return false;
        const parsed = source.readSnapshot(filePath, {});
        if (!parsed.valid) {
          if (parsed.reason === "partial-record" ||
              parsed.reason === "state-empty-after-unlocks" ||
              ["EBUSY", "EACCES", "EPERM", "ENOENT", "ENOTDIR", "EAGAIN"].includes(parsed.code)) return "__retry__";
          watcherLogger.warn(`${source.PLATFORM}:state-invalid`, {
            appid,
            config: meta?.name || null,
            stateFile: filePath,
            reason: parsed.reason,
          });
          return false;
        }
        if (
          initial &&
          useCachedBaseline &&
          typeof getCachedSnapshot === "function"
        ) {
          const snapKey = makeSnapshotKey(meta, appid, { filePath });
          if (!lastSnapshot.has(snapKey)) {
            try {
              const cached = getCachedSnapshot(
                meta?.name || appid,
                meta?.platform || null,
                { savePath: path.dirname(filePath), filePath, appid },
              );
              if (cached && typeof cached === "object" && !Array.isArray(cached)) {
                lastSnapshot.set(snapKey, cached);
              }
            } catch {}
          }
        }
        const result = await evaluateFile(appid, meta, filePath, {
          initial: initial === true,
          retry: false,
          isAddEvent: isAddEvent === true,
          seedOnly: initial === true,
        });
        if (closed || result === "__retry__") return result;
        if (!initial || !meta[source.activeFields.file]) persistActiveSource(filePath);
        broadcastAll("refresh-achievements-table");
        emitDashboardRefresh({
          mode: "targeted",
          reason: `${source.PLATFORM}-state-file`,
          configNames: [meta?.name],
        });
        if (result === true) {
          broadcastAll("achievements:file-updated", {
            appid,
            configName: meta?.name || null,
          });
          if (
            !bootMode &&
            !isRecentlyUnblocked(appid, meta) &&
            !isAutoSelectSuppressedForMeta(appid, meta)
          ) {
            setTimeout(() => enqueueAutoSelect(meta), 0);
          }
        }
        return result;
      };
      // Each file owns a bounded retry job. A fresh filesystem event replaces
      // its old job; waits never block another profile or platform's reader.
      const queueStateFile = (filePath, initial, useCachedBaseline, isAddEvent = false) => {
        if (closed) return;
        const key = normalizeXLiveLessNessPath(filePath);
        const previous = stateReadRetries.get(key);
        clearTimeout(previous?.timer);
        // A change completing an unreadable first write is still the same
        // new file. Retain that intent so recent first unlocks can notify.
        const job = { attempt: 0, timer: null, isAddEvent: isAddEvent || previous?.isAddEvent === true };
        stateReadRetries.set(key, job);
        const attempt = () => enqueueOperation(async () => {
          if (closed || stateReadRetries.get(key) !== job) return;
          const result = await evaluateStateFile(filePath, initial, useCachedBaseline, job.isAddEvent);
          if (closed || stateReadRetries.get(key) !== job) return;
          if (result === "__retry__" && job.attempt < stateReadRetryDelays.length) {
            job.timer = setTimeout(attempt, stateReadRetryDelays[job.attempt++]);
            job.timer.unref?.();
          } else {
            job.timer = null;
            if (result === "__retry__") {
              watcherLogger.warn(`${source.PLATFORM}:state-retries-exhausted`, {
                appid, config: meta?.name || null, stateFile: filePath, attempts: job.attempt + 1,
              });
            } else stateReadRetries.delete(key);
          }
        });
        attempt();
      };
      const queueNewStateFiles = (titleRoot, initial) => {
        let states;
        try { states = source.listStateFiles(titleRoot).reverse(); }
        catch (error) {
          watcherLogger.warn(`${source.PLATFORM}:state-list-failed`, { config: meta.name, titleRoot, error: error.message });
          return;
        }
        for (const state of states) {
          const key = normalizeXLiveLessNessPath(state.filePath);
          if (!key || knownStateFiles.has(key)) continue;
          knownStateFiles.add(key);
          queueStateFile(state.filePath, initial, true, !initial);
        }
      };

      let existingStates = [];
      try { existingStates = source.listAllStateFiles(meta); }
      catch (error) {
        watcherLogger.warn(`${source.PLATFORM}:state-list-failed`, { config: meta.name, error: error.message });
        for (const root of titleRoots) {
          try { existingStates.push(...source.listStateFiles(root)); } catch {}
        }
        existingStates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      }
      for (const existingState of existingStates) {
        knownStateFiles.add(normalizeXLiveLessNessPath(existingState.filePath));
      }
      const initialByProfile = new Map();
      for (const state of existingStates) {
        const profileKey = xliveSteamworks.isConfig(meta)
          ? xliveSteamworks.cacheProfile(meta, { filePath: state.filePath })
          : String(state.profile || "").toLowerCase();
        if (!initialByProfile.has(profileKey)) initialByProfile.set(profileKey, state);
      }
      for (const state of Array.from(initialByProfile.values()).reverse()) {
        queueStateFile(state.filePath, true, true);
      }

      for (const titleRoot of titleRoots) {
        const adaptiveWatcher = createAdaptivePathWatcher({
          targetPath: titleRoot,
          targetType: "directory",
          pollIntervalMs: 1000,
          watcherOptions: {
            awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
            depth: source.PLATFORM === xliveSteamworks.PLATFORM ? 3 : 2,
            ...(source.PLATFORM === xliveSteamworks.PLATFORM ? {
              ignored: file => xliveSteamworks.shouldIgnoreWatchPath(titleRoot, file),
            } : {}),
          },
          onAvailable: (_availablePath, state) => {
            const seedAsInitial = bootMode || state?.initial === true;
            queueNewStateFiles(titleRoot, seedAsInitial);
            watcherLogger.info(`${source.PLATFORM}:state-root-available`, {
              appid,
              config: meta?.name || null,
              titleRoot,
            });
          },
          onUnavailable: (_missingPath, state) => {
            watcherLogger.info(`${source.PLATFORM}:state-root-unavailable`, {
              appid,
              config: meta?.name || null,
              titleRoot,
              reason: state?.reason || "missing",
            });
          },
          onEvent: (event, filePath) => {
            if (event !== "add" && event !== "change") return;
            if (!localGfwl.isExpectedStateFile(meta, filePath)) return;
            knownStateFiles.add(normalizeXLiveLessNessPath(filePath));
            queueStateFile(filePath, false, false, event === "add");
          },
          onError: (error, state) => {
            watcherLogger.warn(`${source.PLATFORM}:adaptive-watch-error`, {
              appid,
              config: meta?.name || null,
              titleRoot,
              phase: state?.phase || null,
              error: error?.message || String(error),
            });
          },
        });
        adaptiveWatchers.push(adaptiveWatcher);
      }
      const compositeWatcher = {
        readyPromise: Promise.all(
          adaptiveWatchers
            .map((watcher) => watcher?.readyPromise)
            .filter((promise) => promise && typeof promise.then === "function"),
        ).then((results) => results.every((ready) => ready === true)),
        async close() {
          if (closed) return;
          closed = true;
          for (const job of stateReadRetries.values()) clearTimeout(job.timer);
          stateReadRetries.clear();
          await Promise.allSettled(
            adaptiveWatchers.map((watcher) => Promise.resolve(watcher.close())),
          );
        },
      };
      registerWatcher(compositeWatcher);
      watcherLogger.info(`${source.PLATFORM}:watch-attached`, {
        appid,
        config: meta?.name || null,
        titleRoots,
        adaptive: true,
      });
      return;
    }

    if (isFf7AchievementDat) {
      const targetPath = getFf7AchievementStateFile(meta);
      if (!targetPath) return;
      let operation = Promise.resolve();
      const enqueueOperation = (task) => {
        operation = operation.then(task, task).catch((error) => {
          watcherLogger.warn("ff7-achievement-dat:evaluate-failed", {
            appid,
            config: meta?.name || null,
            error: error?.message || String(error),
          });
        });
        return operation;
      };
      const loadBaseline = () => {
        const snapKey = makeSnapshotKey(meta, appid, { filePath: targetPath });
        if (lastSnapshot.has(snapKey)) return snapKey;
        let cached = null;
        try {
          cached =
            typeof getCachedSnapshot === "function"
              ? getCachedSnapshot(meta?.name || appid, meta?.platform || null, {
                  savePath: meta?.save_path || path.dirname(targetPath),
                  filePath: targetPath,
                  appid,
                })
              : null;
        } catch {}
        lastSnapshot.set(
          snapKey,
          cached && typeof cached === "object" && !Array.isArray(cached)
            ? cached
            : buildEmptyFf7AchievementSnapshot(),
        );
        return snapKey;
      };
      const evaluateState = async (initial) => {
        const snapKey = loadBaseline();
        let result = await evaluateFile(appid, meta, targetPath, {
          initial: initial === true,
          retry: false,
          isAddEvent: initial !== true,
          seedOnly: initial === true,
        });
        if (result === "__retry__") {
          await sleep(350);
          result = await evaluateFile(appid, meta, targetPath, {
            initial: initial === true,
            retry: true,
            isAddEvent: initial !== true,
            seedOnly: initial === true,
          });
        }
        const currentSnapshot = lastSnapshot.get(snapKey);
        if (
          result !== "__retry__" &&
          currentSnapshot &&
          typeof onSeedCache === "function"
        ) {
          try {
            onSeedCache({
              appid,
              configName: meta.name,
              platform: meta?.platform || null,
              savePath: meta?.save_path || path.dirname(targetPath),
              snapshot: currentSnapshot,
            });
          } catch {}
        }
        broadcastAll("refresh-achievements-table");
        emitDashboardRefresh({
          mode: "targeted",
          reason: "ff7-achievement-dat-state-file",
          configNames: [meta?.name],
        });
        if (result === true) {
          broadcastAll("achievements:file-updated", {
            appid,
            configName: meta?.name || null,
          });
          if (
            !bootMode &&
            !isRecentlyUnblocked(appid, meta) &&
            !isAutoSelectSuppressedForMeta(appid, meta)
          ) {
            setTimeout(() => enqueueAutoSelect(meta), 0);
          }
        }
        return result;
      };
      const adaptiveWatcher = createAdaptivePathWatcher({
        targetPath,
        targetType: "file",
        pollIntervalMs: 1000,
        watcherOptions: {
          awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
        },
        onAvailable: (_availablePath, state) => {
          enqueueOperation(() => evaluateState(state?.initial === true));
          watcherLogger.info("ff7-achievement-dat:state-available", {
            appid,
            config: meta?.name || null,
            stateFile: targetPath,
            initial: state?.initial === true,
            reappeared: state?.reappeared === true,
          });
        },
        onUnavailable: (_missingPath, state) => {
          watcherLogger.info("ff7-achievement-dat:state-unavailable", {
            appid,
            config: meta?.name || null,
            stateFile: targetPath,
            reason: state?.reason || "missing",
          });
        },
        onEvent: (event, filePath) => {
          if (event !== "change") return;
          if (
            normalizeFf7AchievementPath(filePath) !==
            normalizeFf7AchievementPath(targetPath)
          ) {
            return;
          }
          enqueueOperation(() => evaluateState(false));
        },
        onError: (error, state) => {
          watcherLogger.warn("ff7-achievement-dat:adaptive-watch-error", {
            appid,
            config: meta?.name || null,
            stateFile: targetPath,
            phase: state?.phase || null,
            error: error?.message || String(error),
          });
        },
      });
      registerWatcher(adaptiveWatcher);
      watcherLogger.info("ff7-achievement-dat:watch-attached", {
        appid,
        config: meta?.name || null,
        stateFile: targetPath,
        adaptive: true,
      });
      return;
    }

    if (isMarkerPatch || isMadnessPatch) {
      const targetPath = isMarkerPatch
        ? getMarkerPatchStateFile(meta)
        : getMadnessPatchCheckpointRoot(meta);
      if (!targetPath) return;
      let operation = Promise.resolve();
      const enqueueOperation = (task) => {
        operation = operation.then(task, task).catch((error) => {
          watcherLogger.warn("local-patch:evaluate-failed", {
            appid,
            config: meta?.name || null,
            platform: meta?.platform || null,
            error: error?.message || String(error),
          });
        });
        return operation;
      };
      const evaluateLocalPatchFile = async (
        filePath,
        initial,
        useCachedBaseline = false,
      ) => {
        if (!filePath || !fs.existsSync(filePath)) return false;
        if (
          initial &&
          useCachedBaseline &&
          typeof getCachedSnapshot === "function"
        ) {
          const snapKey = makeSnapshotKey(meta, appid, { filePath });
          if (!lastSnapshot.has(snapKey)) {
            try {
              const cached = getCachedSnapshot(
                meta?.name || appid,
                meta?.platform || null,
                { savePath: filePath, filePath, appid },
              );
              if (
                cached &&
                typeof cached === "object" &&
                !Array.isArray(cached)
              ) {
                lastSnapshot.set(snapKey, cached);
              }
            } catch {}
          }
        }
        let result = await evaluateFile(appid, meta, filePath, {
          initial: initial === true,
          retry: false,
          isAddEvent: initial === true,
          seedOnly: initial === true,
        });
        if (result === "__retry__") {
          await sleep(350);
          result = await evaluateFile(appid, meta, filePath, {
            initial: initial === true,
            retry: true,
            isAddEvent: initial === true,
            seedOnly: initial === true,
          });
        }
        broadcastAll("refresh-achievements-table");
        emitDashboardRefresh({
          mode: "targeted",
          reason: isMadnessPatch
            ? "madnesspatch-state-file"
            : "markerpatch-state-file",
          configNames: [meta?.name],
        });
        if (result === true) {
          broadcastAll("achievements:file-updated", {
            appid,
            configName: meta?.name || null,
          });
          if (
            !bootMode &&
            !isRecentlyUnblocked(appid, meta) &&
            !isAutoSelectSuppressedForMeta(appid, meta)
          ) {
            setTimeout(() => enqueueAutoSelect(meta), 0);
          }
        }
        return result;
      };

      const adaptiveWatcher = createAdaptivePathWatcher({
        targetPath,
        targetType: isMadnessPatch ? "directory" : "file",
        pollIntervalMs: 1000,
        watcherOptions: {
          awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
          depth: isMadnessPatch ? 2 : undefined,
        },
        onAvailable: () => {
          enqueueOperation(async () => {
            if (isMarkerPatch) {
              await evaluateLocalPatchFile(targetPath, true, true);
              watcherLogger.info("markerpatch:state-available", {
                appid,
                config: meta?.name || null,
                stateFile: targetPath,
              });
              return;
            }
            const states = listMadnessPatchStateFiles(targetPath).reverse();
            for (let index = 0; index < states.length; index += 1) {
              await evaluateLocalPatchFile(
                states[index].filePath,
                true,
                index === states.length - 1,
              );
            }
            watcherLogger.info("madnesspatch:checkpoint-available", {
              appid,
              config: meta?.name || null,
              checkpointRoot: targetPath,
              profiles: states.length,
            });
          });
        },
        onUnavailable: (_missingPath, state) => {
          watcherLogger.info("local-patch:state-unavailable", {
            appid,
            config: meta?.name || null,
            platform: meta?.platform || null,
            targetPath,
            reason: state?.reason || "missing",
          });
        },
        onEvent: (event, filePath) => {
          if (event !== "add" && event !== "change") return;
          if (isMarkerPatch) {
            if (
              normalizePrefPath(filePath).toLowerCase() !==
              normalizePrefPath(targetPath).toLowerCase()
            ) {
              return;
            }
          } else if (!isExpectedMadnessPatchStateFile(meta, filePath)) {
            return;
          }
          enqueueOperation(() =>
            evaluateLocalPatchFile(filePath, event === "add"),
          );
        },
        onError: (error, state) => {
          watcherLogger.warn("local-patch:adaptive-watch-error", {
            appid,
            config: meta?.name || null,
            platform: meta?.platform || null,
            targetPath,
            phase: state?.phase || null,
            error: error?.message || String(error),
          });
        },
      });
      registerWatcher(adaptiveWatcher);
      watcherLogger.info("watch-save-local-patch", {
        appid,
        config: meta?.name || null,
        platform: meta?.platform || null,
        targetPath,
        targetType: isMadnessPatch ? "directory" : "file",
        adaptive: true,
      });
      return;
    }

    if (isLumaPlay) {
      if (!isLumaPlayWatcherEnabled()) return;
      const entry = {
        appid: String(appid),
        meta,
        closed: false,
        running: false,
        pending: false,
        retryTimer: null,
        isLumaPlayEventWatcher: true,
        close: async () => {
          entry.closed = true;
          if (entry.retryTimer) {
            clearTimeout(entry.retryTimer);
            entry.retryTimer = null;
          }
        },
      };
      registerWatcher(entry);
      const shouldSuppressInitialSeed =
        suppressInitialNotify || bootMode || deferInitialSeed;
      if (shouldSuppressInitialSeed) {
        seedInitialSnapshot(appid, meta, [], true, {
          suppressInitialNotify: true,
          bornInBoot: bootMode,
        });
      } else {
        evaluateLumaPlayWatcherEntry(entry, {
          initial: false,
          retry: false,
        }).catch(() => {});
      }
      watcherLogger.info("watch-lumaplay", {
        appid,
        config: meta?.name || null,
        mode: "event",
      });
      if (!deferLumaPlayPolling) {
        startLumaPlayDiscoveryPolling();
      }
      return;
    }

    if (isSteamOfficialMeta(meta)) {
      const statsDir = meta.save_path || "";
      const statsNorm = normalizePrefPath(statsDir).toLowerCase();
      if (statsNorm && !steamOfficialSeedOnlyLogged.has(statsNorm)) {
        steamOfficialSeedOnlyLogged.add(statsNorm);
        watcherLogger.info("watch-save-steam-official-root", {
          savePath: statsDir,
          mode: "root-folder-events",
        });
      }

      const placeholder = {
        close: async () => {},
      };
      registerWatcher(placeholder);

      const id = String(appid);
      const candidates = [];
      const schemaBin =
        statsDir && meta.appid
          ? path.join(statsDir, `UserGameStatsSchema_${meta.appid}.bin`)
          : "";
      if (schemaBin) candidates.push(schemaBin);
      const userBin = statsDir
        ? pickConfiguredSteamOfficialUserBin(statsDir, meta.appid || id)
        : "";
      if (userBin) candidates.unshift(userBin);

      const shouldSuppressInitialSeed =
        suppressInitialNotify || bootMode || deferInitialSeed;
      if (deferInitialSeed) {
        queueDeferredSeed({
          id,
          meta,
          candidates,
          suppressInitialNotify: shouldSuppressInitialSeed,
          bornInBoot: bootMode,
        });
      } else {
        runInitialSeedForMeta(id, meta, candidates, {
          suppressInitialNotify: shouldSuppressInitialSeed,
        });
      }
      return;
    }

    let targets = getSaveWatchTargets(meta);
    let hasExistingTarget = targets.some((t) => t && fs.existsSync(t));

    const startedInBoot = bootMode;
    let tenokeRelinked = false;

    // Tenoke: search deeper for user_stats.ini if not already present at save_path
    const searchTenokeStats = async () => {
      const names = new Set([
        "user_stats.ini",
        path.join("SteamData", "user_stats.ini"),
      ]);
      const maxDepth = 6;
      const stack = [{ dir: meta.save_path, depth: 0 }];

      // If current save_path already has user_stats.ini, reuse it
      try {
        const direct = [
          path.join(meta.save_path, "user_stats.ini"),
          path.join(meta.save_path, "SteamData", "user_stats.ini"),
        ];
        for (const candidate of direct) {
          if (fs.existsSync(candidate)) {
            return candidate;
          }
        }
      } catch {
        /* ignore */
      }

      while (stack.length) {
        const { dir, depth } = stack.pop();
        if (depth > maxDepth) continue;
        let entries;
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const ent of entries) {
          const full = path.join(dir, ent.name);
          if (ent.isFile() && names.has(ent.name.toLowerCase())) {
            return full;
          }
          if (ent.isDirectory()) {
            stack.push({ dir: full, depth: depth + 1 });
          }
        }
      }
      return null;
    };

    if (meta.__tenoke === true || tenokeIds.has(String(meta.appid || ""))) {
      const found = searchTenokeStats();
      if (found && typeof found.then === "function") {
        found
          .then(async (fp) => {
            if (!fp || !acceptLocalProgressSource(meta, fp, "tenoke-discovery")) return;
            const dir = path.dirname(fp);
            const prevSave = meta.save_path || "";
            // If save_path already matches and watcher is linked, skip relink
            const alreadyLinked =
              prevSave &&
              path.normalize(prevSave) === path.normalize(dir) &&
              tenokeRelinkedConfigs.has(meta.name);
            if (alreadyLinked) return;
            try {
              const cfgPath = path.join(configsDir, `${meta.name}.json`);
              const raw = fs.readFileSync(cfgPath, "utf8");
              const data = JSON.parse(raw);
              if (!acceptLocalProgressSource({ ...data, __tenoke: true }, fp, "tenoke-relink")) return;
              data.save_path = dir;
              data.tenokeLinked = true;
              fs.writeFileSync(cfgPath, JSON.stringify(data, null, 2));
              meta.save_path = dir;
              meta.__tenoke = true;
              targets = getSaveWatchTargets(meta);
              if (prevSave && prevSave !== dir) {
                replaceWatchedFolder(prevSave, dir);
              }
              // Trigger one evaluation when we discover the file
              if (!startedInBoot) {
                try {
                  const evalResult = await evaluateFile(appid, meta, fp, {
                    initial: false,
                    retry: false,
                    forceEmptyPrev: true,
                  });
                  if (
                    !bootMode &&
                    evalResult &&
                    !isRecentlyUnblocked(appid, meta)
                  ) {
                    const tenokeReady =
                      meta.__tenoke !== true ||
                      tenokeRelinkedConfigs.has(meta.name);
                    if (tenokeReady) enqueueAutoSelect(meta);
                  }
                } catch {}
              }
              // Re-arm watcher on the updated path once
              if (!tenokeRelinked && !tenokeRelinkedConfigs.has(meta.name)) {
                tenokeRelinked = true;
                tenokeRelinkedConfigs.add(meta.name);
                const existingWatcher = bucket.get(meta.name);
                if (existingWatcher) {
                  try {
                    existingWatcher.close();
                  } catch {}
                  bucket.delete(meta.name);
                }
                attachWatcherForMeta(meta, {
                  suppressInitialNotify: true,
                  deferInitialSeed,
                });
                return;
              }
            } catch {}
          })
          .catch(() => {});
      }
    }

    const locateAndPersistSavePath = () => {
      const isXenia = isXeniaMeta(meta);
      const expectedXeniaGpd = isXenia
        ? getExpectedXeniaGpdBaseName(meta, appid)
        : "";
      const names = [
        "achievements.ini",
        "achievements.json",
        "stats.ini",
        "stats.bin",
        "user_stats.ini",
      ];
      const targetLc = names.map((n) => n.toLowerCase());
      const stack = [{ dir: meta.save_path, depth: 0 }];
      const maxDepth = 6;
      while (stack.length) {
        const { dir, depth } = stack.pop();
        try {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const ent of entries) {
            if (
              ent.isFile() &&
              ((isXenia &&
                ent.name.toLowerCase().endsWith(".gpd") &&
                (!expectedXeniaGpd ||
                  ent.name.toLowerCase() === expectedXeniaGpd)) ||
                (!isXenia &&
                  targetLc.includes(ent.name.toLowerCase()) &&
                  (ent.name.toLowerCase() !== "stats.ini" ||
                    path.basename(dir).toLowerCase() === "stats")))
            ) {
              return path.join(dir, ent.name);
            }
          }
          if (depth < maxDepth) {
            for (const ent of entries) {
              if (ent.isDirectory()) {
                stack.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
              }
            }
          }
        } catch {
          /* ignore branch */
        }
      }
      return null;
    };

    if (!hasExistingTarget && !isMarkerPatchConfig(meta)) {
      const found = locateAndPersistSavePath();
      if (found) {
        const newSavePath = path.dirname(found);
        meta.save_path = newSavePath;
        try {
          const cfgPath = path.join(configsDir, `${meta.name}.json`);
          const raw = fs.readFileSync(cfgPath, "utf8");
          const data = JSON.parse(raw);
          data.save_path = newSavePath;
          fs.writeFileSync(cfgPath, JSON.stringify(data, null, 2));
          watcherLogger.info("save-path:updated", {
            config: meta.name,
            appid,
            save_path: newSavePath,
            file: found,
          });
        } catch {}
        targets = getSaveWatchTargets(meta);
        hasExistingTarget = targets.some((t) => t && fs.existsSync(t));
      }
    }

    const strictRootInfo = getStrictRootEventModeInfo(meta);
    if (strictRootInfo) {
      const strictKey = `${strictRootInfo.profile.key}:${normalizePrefPath(
        strictRootInfo.root,
      ).toLowerCase()}`;
      if (strictKey && !strictRootSeedOnlyLogged.has(strictKey)) {
        strictRootSeedOnlyLogged.add(strictKey);
        watcherLogger.info("watch-save-strict-root", {
          root: strictRootInfo.root,
          profile: strictRootInfo.profile.key,
          mode: "root-folder-events",
        });
      }
      registerWatcher({
        close: async () => {},
      });
    } else {
      watcherLogger.info("watch-save", {
        appid,
        savePath: meta.save_path,
      });

      const watcherOptions = {
        persistent: true,
        ignoreInitial: true,
        awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
        depth: 6,
        ignorePermissionErrors: true,
      };
      if (isRpcs3Meta(meta)) {
        watcherOptions.usePolling = true;
        watcherOptions.interval = 1000;
        watcherOptions.binaryInterval = 1000;
      }
      const watcher = chokidar.watch(targets, watcherOptions);
      const ps4SourceChanges = isPs4Meta(meta) ? createWatchedFileChangeGuard() : null;
      let readySettled = false;
      let resolveReady = null;
      const readyPromise = new Promise((resolve) => {
        resolveReady = resolve;
      });
      const settleReady = (ready) => {
        if (readySettled) return;
        readySettled = true;
        const resolve = resolveReady;
        resolveReady = null;
        resolve?.(ready === true);
      };
      watcher.readyPromise = readyPromise;

      const onHit = async (ev, filePath, retryFlag = false) => {
        if (!filePath) return;
        if (!acceptLocalProgressSource(meta, filePath, "save-event", ev)) return;
        const configName = String(meta?.name || "");
        if (deferredSeedPendingConfigs.has(configName)) {
          const flushed = flushDeferredSeedForConfig(configName);
          if (flushed === "__active__") {
            setTimeout(() => onHit(ev, filePath, retryFlag), 180);
            return;
          }
        }
        let resolvedPath = filePath;
        if (isRpcs3Meta(meta)) {
          const trophyDir = resolveRpcs3TrophyDirForMeta(meta);
          if (trophyDir) {
            const normFile = path.normalize(filePath).toLowerCase();
            const normDir = path.normalize(trophyDir).toLowerCase();
            if (normFile === normDir) {
              const usrPath = resolveTropusrPathForMeta(meta);
              if (usrPath) resolvedPath = usrPath;
            } else if (!normFile.startsWith(normDir + path.sep)) {
              return;
            }
          }
        } else if (isXeniaMeta(meta)) {
          if (!isExpectedXeniaGpdFile(meta, appid, filePath)) return;
        } else if (isGogOfficialMeta(meta)) {
          const normFile = path.normalize(filePath).toLowerCase();
          const resolved = resolveGogOfficialGameplayDbForConfig(meta);
          const expectedDbPathRaw =
            resolved?.gameplayDbPath ||
            meta?.gog_gameplay_db ||
            path.join(meta?.save_path || "", GAMEPLAY_DB_NAME);
          const expectedDbPath = path
            .normalize(expectedDbPathRaw)
            .toLowerCase();
          const expectedDirRaw =
            resolved?.gameplayDir ||
            meta?.save_path ||
            path.dirname(expectedDbPathRaw);
          const expectedDir = path.normalize(expectedDirRaw).toLowerCase();
          const baseName = path.basename(normFile);
          const isGameplayTrigger =
            baseName === GAMEPLAY_DB_NAME ||
            baseName === GAMEPLAY_DB_WAL_NAME ||
            baseName === GAMEPLAY_DB_SHM_NAME;

          if (expectedDbPath && normFile === expectedDbPath) {
            resolvedPath = expectedDbPathRaw;
          } else {
            if (!isGameplayTrigger) return;
            if (
              expectedDir &&
              normFile !== expectedDbPath &&
              !normFile.startsWith(expectedDir + path.sep)
            ) {
              return;
            }
            resolvedPath = expectedDbPathRaw;
          }
        } else if (isUbisoftOfficialMeta(meta)) {
          const normFile = path.normalize(filePath).toLowerCase();
          const resolved = resolveUbisoftOfficialSpoolFileForConfig(meta);
          const expectedSpoolFileRaw =
            resolved?.spoolFilePath ||
            meta?.ubisoft_spool_file ||
            path.join(meta?.save_path || "", `${meta?.appid || appid}.spool`);
          const expectedSpoolFile = path
            .normalize(expectedSpoolFileRaw)
            .toLowerCase();
          const expectedDirRaw =
            resolved?.spoolDir ||
            meta?.save_path ||
            path.dirname(expectedSpoolFileRaw);
          const expectedDir = path.normalize(expectedDirRaw).toLowerCase();
          const baseName = path.basename(normFile);
          const isSpoolTrigger = /\.spool$/i.test(baseName);

          if (expectedSpoolFile && normFile === expectedSpoolFile) {
            resolvedPath = expectedSpoolFileRaw;
          } else {
            if (!isSpoolTrigger) return;
            if (
              expectedDir &&
              normFile !== expectedSpoolFile &&
              !normFile.startsWith(expectedDir + path.sep)
            ) {
              return;
            }
            if (
              meta?.appid &&
              baseName !== `${String(meta.appid).toLowerCase()}.spool`
            ) {
              return;
            }
            resolvedPath = expectedSpoolFileRaw;
          }
        } else if (isPs4Meta(meta)) {
          const normFile = path.normalize(filePath).toLowerCase();
          const progressPath = resolvePs4ProgressPathForMeta(meta);
          const trophyDir = resolvePs4TrophyDirForMeta(meta);
          const expectedProgress = progressPath
            ? path.normalize(progressPath).toLowerCase()
            : "";
          const expectedSchemaRaw = trophyDir
            ? path.join(trophyDir, "Xml", "TROP.XML")
            : "";
          const expectedSchema = expectedSchemaRaw
            ? path.normalize(expectedSchemaRaw).toLowerCase()
            : "";
          if (expectedProgress && normFile === expectedProgress) {
            resolvedPath = progressPath;
          } else if (expectedSchema && normFile === expectedSchema) {
            resolvedPath = expectedSchemaRaw;
          } else if (isPs4ProgressXmlPath(filePath)) {
            const npcommid = getPs4NpCommIdFromProgressPath(filePath);
            if (
              !npcommid ||
              String(meta?.shadps4_npcommid || "").toLowerCase() !==
                npcommid.toLowerCase()
            ) {
              return;
            }
            resolvedPath = filePath;
          } else {
            return;
          }
        } else if (isMarkerPatchConfig(meta)) {
          const expectedStateFile = getMarkerPatchStateFile(meta);
          if (
            !expectedStateFile ||
            normalizePrefPath(filePath).toLowerCase() !==
              normalizePrefPath(expectedStateFile).toLowerCase()
          ) {
            return;
          }
          resolvedPath = expectedStateFile;
        } else {
          const parts = filePath.split(path.sep).map((p) => p.toLowerCase());
          const detected = [...parts]
            .reverse()
            .find((p) => /^[0-9a-fA-F]+$/.test(p));
          if (detected && detected !== appid.toLowerCase()) return;
        }
        if (ps4SourceChanges && !retryFlag) {
          const sourceChange = ps4SourceChanges.inspect(resolvedPath);
          if (!sourceChange.changed) return;
          watcherLogger.info("shadps4:progress-source:event", {
            appid, config: meta.name, event: ev, filePath: resolvedPath, reason: sourceChange.reason,
          });
        }
        const initial = ev === "add" && bootMode;
        const isTenoke = meta.__tenoke === true || tenokeIds.has(String(appid));

        // If Tenoke and file just appeared, update save_path to the file's directory
        if (isTenoke && ev === "add") {
          const dir = path.dirname(filePath);
          const prevSave = meta.save_path || "";
          try {
            const cfgPath = path.join(configsDir, `${meta.name}.json`);
            if (fs.existsSync(cfgPath)) {
              const data = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
              if (!acceptLocalProgressSource({ ...data, __tenoke: true }, filePath, "tenoke-relink", ev)) return;
              if (data.save_path !== dir) {
                data.save_path = dir;
                data.tenokeLinked = true;
                fs.writeFileSync(cfgPath, JSON.stringify(data, null, 2));
                meta.save_path = dir;
                targets = getSaveWatchTargets(meta);
                if (prevSave && prevSave !== dir) {
                  replaceWatchedFolder(prevSave, dir);
                }
                tenokeRelinkedConfigs.add(meta.name);
                const existingWatcher = bucket.get(meta.name);
                if (existingWatcher) {
                  try {
                    existingWatcher.close();
                  } catch {}
                  bucket.delete(meta.name);
                }
                // When SteamData appears post-boot, allow initial notify/auto-select
                const suppress = false; // post-boot relink should emit notifications/auto-select
                attachWatcherForMeta(meta, {
                  suppressInitialNotify: suppress,
                  deferInitialSeed,
                });
                return;
              }
            }
          } catch {}
        }

        let result = false;
        try {
          result = await evaluateFile(appid, meta, resolvedPath, {
            initial,
            retry: retryFlag,
            forceEmptyPrev: isTenoke && ev === "add",
            isAddEvent: ev === "add",
            event: ev,
          });
        } catch { ps4SourceChanges?.forget(resolvedPath); }

        if (result === "__retry__") {
          setTimeout(() => {
            onHit(ev, filePath, true);
          }, 220);
          return;
        }

        try {
          broadcastAll("refresh-achievements-table");
          if (result) {
            broadcastAll("achievements:file-updated", {
              appid: String(appid),
              configName: meta?.name || null,
            });
            const tenokeReady =
              meta.__tenoke !== true || tenokeRelinkedConfigs.has(meta.name);
            // Auto-select only after notifications are processed
            if (
              !bootMode &&
              tenokeReady &&
              !isRecentlyUnblocked(appid, meta) &&
              !isAutoSelectSuppressedForMeta(appid, meta)
            ) {
              // defer to next tick to allow notifications to emit before activation
              setTimeout(() => enqueueAutoSelect(meta), 0);
            } else {
              watcherLogger.info("auto-select:skip-conditions", {
                config: meta?.name || null,
                appid: String(appid),
                bootMode,
                tenokeReady,
                justUnblocked: isRecentlyUnblocked(appid, meta),
                suppressAutoSelect: isAutoSelectSuppressedForMeta(appid, meta),
              });
            }
          }
        } catch {}
      };

      watcher
        .on("ready", () => {
          if (ps4SourceChanges) for (const target of targets) ps4SourceChanges.prime(target);
          settleReady(true);
        })
        .on("add", (fp) => onHit("add", fp))
        .on("change", (fp) => onHit("change", fp))
        .on("error", (err) => {
          settleReady(false);
          notifyWarn(`save watcher [${appid}] error: ${err.message}`);
        });

      registerWatcher(watcher);
    }

    const id = String(appid);
    const baseDir = meta.save_path || "";
    const parentDir = path.dirname(baseDir);

    const candidatesRaw = [
      ...nemirtingasEpicStats.sourcePaths(meta),
      // JSON
      path.join(baseDir, "achievements.json"),
      path.join(baseDir, id, "achievements.json"),
      path.join(baseDir, "steam_settings", id, "achievements.json"),
      path.join(baseDir, "remote", id, "achievements.json"),

      // INI (clasic)
      path.join(baseDir, "achievements.ini"),
      path.join(baseDir, "stats.ini"),
      path.join(baseDir, id, "achievements.ini"),
      path.join(baseDir, "Stats", "achievements.ini"),
      path.join(baseDir, "Stats", "stats.ini"),
      path.join(baseDir, id, "Stats", "achievements.ini"),
      path.join(baseDir, id, "Stats", "stats.ini"),
      // UniverseLAN nested location
      path.join(baseDir, "UniverseLANData", "Achievements.ini"),

      // Tenoke user_stats
      path.join(baseDir, "SteamData", "user_stats.ini"),
      path.join(baseDir, "user_stats.ini"),
      path.join(baseDir, id, "SteamData", "user_stats.ini"),
      path.join(baseDir, "steam_settings", id, "SteamData", "user_stats.ini"),
      path.join(baseDir, "remote", id, "SteamData", "user_stats.ini"),

      // BIN
      path.join(baseDir, "stats.bin"),
      path.join(baseDir, id, "stats.bin"),
      path.join(baseDir, "steam_settings", id, "stats.bin"),

      // when save_path is <appid>
      path.join(parentDir, id, "achievements.json"),
      path.join(parentDir, id, "achievements.ini"),
      path.join(parentDir, id, "Stats", "achievements.ini"),
      path.join(parentDir, id, "Stats", "stats.ini"),
      path.join(parentDir, id, "SteamData", "user_stats.ini"),
      path.join(parentDir, id, "user_stats.ini"),
      path.join(parentDir, id, "stats.bin"),
    ].filter(Boolean);
    if (isRuneUplayConfig(meta)) {
      candidatesRaw.unshift(
        String(meta?.rune_uplay_achievements_file || "").trim() ||
          path.join(baseDir, RUNE_UPLAY_ACHIEVEMENTS_FILE),
      );
    }

    const candidates = [];
    const seenCandidates = new Set();
    for (const c of candidatesRaw) {
      const key = path.normalize(c);
      if (seenCandidates.has(key)) continue;
      seenCandidates.add(key);
      candidates.push(c);
    }
    if (isXeniaMeta(meta)) {
      const gpdPath = resolveGpdPathForMeta(meta);
      if (gpdPath) {
        const key = path.normalize(gpdPath);
        if (!seenCandidates.has(key)) {
          seenCandidates.add(key);
          candidates.unshift(gpdPath);
        }
      }
    } else if (isRpcs3Meta(meta)) {
      const usrPath = resolveTropusrPathForMeta(meta);
      const trophyDir = resolveRpcs3TrophyDirForMeta(meta);
      for (const p of [usrPath, trophyDir]) {
        if (!p) continue;
        const key = path.normalize(p);
        if (!seenCandidates.has(key)) {
          seenCandidates.add(key);
          candidates.unshift(p);
        }
      }
    } else if (isSteamOfficialMeta(meta)) {
      const statsDir = meta.save_path || "";
      const userBin = statsDir
        ? pickConfiguredSteamOfficialUserBin(statsDir, meta.appid || id)
        : "";
      if (userBin) {
        const key = path.normalize(userBin);
        if (!seenCandidates.has(key)) {
          seenCandidates.add(key);
          candidates.unshift(userBin);
        }
      }
    } else if (isUbisoftOfficialMeta(meta)) {
      const resolved = resolveUbisoftOfficialSpoolFileForConfig(meta);
      const spoolFilePath =
        resolved?.spoolFilePath ||
        meta?.ubisoft_spool_file ||
        (baseDir && id ? path.join(baseDir, `${id}.spool`) : "");
      for (const p of [spoolFilePath, baseDir]) {
        if (!p) continue;
        const key = path.normalize(p);
        if (!seenCandidates.has(key)) {
          seenCandidates.add(key);
          candidates.unshift(p);
        }
      }
    } else if (isPs4Meta(meta)) {
      const trophyDir = resolvePs4TrophyDirForMeta(meta);
      const progressPath = resolvePs4ProgressPathForMeta(meta);
      if (progressPath) {
        const key = path.normalize(progressPath);
        if (!seenCandidates.has(key)) {
          seenCandidates.add(key);
          candidates.unshift(progressPath);
        }
      }
      const xmlMain = trophyDir ? path.join(trophyDir, "Xml", "TROP.XML") : "";
      for (const p of [xmlMain, trophyDir]) {
        if (!p) continue;
        const key = path.normalize(p);
        if (!seenCandidates.has(key)) {
          seenCandidates.add(key);
          candidates.unshift(p);
        }
      }
    } else if (isMarkerPatchConfig(meta)) {
      const stateFile = getMarkerPatchStateFile(meta);
      if (stateFile) {
        const key = path.normalize(stateFile);
        if (!seenCandidates.has(key)) {
          seenCandidates.add(key);
          candidates.unshift(stateFile);
        }
      }
    }
    if (isRpcs3Meta(meta)) {
      const usrPath = resolveTropusrPathForMeta(meta);
      if (usrPath) {
        const key = path.normalize(usrPath);
        if (!seenCandidates.has(key)) {
          seenCandidates.add(key);
          candidates.unshift(usrPath);
        }
      }
    }

    const shouldSuppressInitialSeed =
      suppressInitialNotify || bootMode || deferInitialSeed;
    if (deferInitialSeed) {
      queueDeferredSeed({
        id,
        meta,
        candidates,
        suppressInitialNotify: shouldSuppressInitialSeed,
        bornInBoot: bootMode,
      });
    } else {
      runInitialSeedForMeta(id, meta, candidates, {
        suppressInitialNotify: shouldSuppressInitialSeed,
      });
    }
  }

  async function rebuildSaveWatchers(options = {}) {
    const rebuildStartedAt = Date.now();
    const countSaveWatchers = () => {
      let count = 0;
      for (const bucket of appidSaveWatchers.values()) {
        if (bucket instanceof Map) count += bucket.size;
      }
      return count;
    };
    const watchersBefore = countSaveWatchers();
    const suppressInitialNotify = options.suppressInitialNotify === true;
    const fromBlacklist =
      options.fromBlacklist === true || options.appIdsFromBlacklist;
    const deferInitialSeed =
      options.deferInitialSeed === true ||
      (bootMode && options.deferInitialSeed !== false);
    const deferLumaPlayPolling = options.deferLumaPlayPolling === true;
    const forceBatchAttach = options.forceBatchAttach === true;
    const waitForReady = options.waitForReady === true;
    const yieldIfNeeded = createTimeSlicer(BOOT_ATTACH_SLICE_MS);
    const useAdaptiveAttachSlicing = bootMode || forceBatchAttach;
    const yieldAfterAttach = createAdaptiveTimeSlicer();
    const roots = getWatchedFolders().map(normalize);
    const blacklistState = getBlacklistState();
    const blockedFolders = getBlockedFoldersSet();
    // Kyty stores progress beside _SaveData, not inside it. Registering that
    // supported entry point authorises its runtime's trophy watcher as well.
    const kytyRootKey = (root) => {
      const normalized = normalize(root);
      return process.platform === "win32" ? normalized.toLowerCase() : normalized;
    };
    const kytyRoots = new Set(roots
      .filter((root) => !isPathBlocked(root, blockedFolders) && kytyDiscovery.isKytyRoot(root))
      .map((root) => kytyRootKey(kytyDiscovery.emulatorRootForFolder(root))));
    const allowed = new Map(); // appid -> Set(configName)

    for (const [appid, metas] of configIndex.entries()) {
      const id = String(appid);
      for (const meta of metas || []) {
        if (isAppIdBlacklisted(id, meta?.platform || null, blacklistState)) {
          continue;
        }
        if (isLumaPlayMeta(meta)) {
          if (!isLumaPlayWatcherEnabled()) continue;
          if (!allowed.has(id)) allowed.set(id, new Set());
          allowed.get(id).add(meta.name);
          continue;
        }
        const savePath = meta?.save_path ? normalize(meta.save_path) : null;
        const markerPatchConfig = isMarkerPatchConfig(meta);
        const madnessPatchConfig = isMadnessPatchConfig(meta);
        const xLiveLessNessConfig = localGfwl.isLocalGfwlConfig(meta);
        const localPatchConfig =
          markerPatchConfig || madnessPatchConfig || xLiveLessNessConfig;
        const localPatchGamePath = markerPatchConfig
          ? getMarkerPatchGamePath(meta)
          : madnessPatchConfig
            ? getMadnessPatchGamePath(meta)
            : xLiveLessNessConfig
              ? localGfwl.gamePaths(meta)[0] || ""
              : "";
        const localPatchGamePaths = xLiveLessNessConfig
          ? localGfwl.gamePaths(meta)
          : localPatchGamePath
            ? [localPatchGamePath]
            : [];
        const localPatchEligibilityPaths = xLiveLessNessConfig
          ? [
              ...localPatchGamePaths,
              ...localGfwl.sourceFor(meta).storageRoots(meta),
            ]
          : localPatchGamePaths;
        if (xLiveLessNessConfig) {
          const bridge = xliveSteamworks.isConfig(meta);
          const entries = (bridge ? meta.xls_detected_executables : meta.xlln_detected_executables) || [{ path: meta.executable }];
          const available = !bridge || Array.isArray(entries) && entries.some(entry => {
            if (!entry?.path) return false;
            const directory = path.dirname(entry.path);
            const bridgeConfig = path.join(directory, xliveSteamworks.CONFIG_FILE);
            return fs.existsSync(entry.path) && fs.existsSync(path.join(directory, "xlive.dll")) &&
              fs.existsSync(bridgeConfig);
          });
          const replaced = !bridge && Array.isArray(entries) && entries.length > 0 && entries.every(entry =>
            entry?.path && fs.existsSync(path.join(path.dirname(entry.path), xliveSteamworks.CONFIG_FILE)));
          if (!available || replaced) continue;
        }
        if (
          markerPatchConfig &&
          !detectMarkerPatchRoot(localPatchGamePath).detected
        ) {
          continue;
        }
        if (
          madnessPatchConfig &&
          !detectMadnessPatchRoot(localPatchGamePath).detected
        ) {
          continue;
        }
        const eligibilityPaths = localPatchConfig
          ? localPatchEligibilityPaths.map(normalize).filter(Boolean)
          : normalizePlatform(meta?.platform) === "x360recomp"
            ? [savePath || meta.x360_recomp_install_root].map(normalize).filter(Boolean)
          : savePath
            ? [savePath]
            : [];
        const eligibilityPath = eligibilityPaths.find((candidate) => {
          if (isPathBlocked(candidate, blockedFolders)) return false;
          return roots.some((root) => {
            const rel = path.relative(root, candidate);
            return !rel || (!rel.startsWith("..") && !path.isAbsolute(rel));
          }) || (normalizePlatform(meta?.platform) === "ps4recomp" &&
            roots.some((root) => ps4Recomp.inside(root, meta.ps4_recomp_install_root)) &&
            !isPathBlocked(meta.ps4_recomp_install_root, blockedFolders)) || (normalizePlatform(meta?.platform) === "ps3recomp" &&
            roots.some((root) => ps3Recomp.inside(root, meta.ps3_recomp_install_root)) &&
            !isPathBlocked(meta.ps3_recomp_install_root, blockedFolders)) || (normalizePlatform(meta?.platform) === "pcports" &&
            roots.some((root) => pcPorts.inside(root, meta.pc_port_install_root) ||
              meta.pc_port_game === "larp-achievements" && meta.pc_port_launcher_root && pcPorts.inside(root, meta.pc_port_launcher_root)) &&
            !isPathBlocked(meta.pc_port_install_root, blockedFolders)) || (normalizePlatform(meta?.platform) === "x360recomp" &&
            roots.some((root) => isPathInsideRoot(normalizePrefPath(root), normalizePrefPath(meta.x360_recomp_install_root))) &&
            !isPathBlocked(meta.x360_recomp_install_root, blockedFolders)) || (normalizePlatform(meta?.platform) === "kytyps5" &&
            meta.kytyps5_emulator_root &&
            kytyRoots.has(kytyRootKey(meta.kytyps5_emulator_root)) &&
            !isPathBlocked(meta.kytyps5_emulator_root, blockedFolders) &&
            isPathInsideRoot(normalizePrefPath(normalize(meta.kytyps5_emulator_root)),
              normalizePrefPath(candidate)) &&
            kytyTrophy.resolveProgressPaths(meta).every((progressPath) =>
              !isPathBlocked(progressPath, blockedFolders)));
        });
        if (!eligibilityPath) continue;
        if (
          localPatchConfig &&
          savePath &&
          isPathBlocked(savePath, blockedFolders)
        ) {
          continue;
        }
        if (!allowed.has(id)) allowed.set(id, new Set());
        allowed.get(id).add(meta.name);
      }
    }

    for (const [appid, bucket] of appidSaveWatchers.entries()) {
      if (!(bucket instanceof Map)) continue;
      for (const [configName, watcher] of bucket.entries()) {
        const keep = allowed.has(appid) && allowed.get(appid).has(configName);
        if (keep) continue;
        watcherLogger.info("unwatch-save", {
          appid,
          config: configName,
          reason: "rebuild-save-watchers",
        });
        try {
          watcher.close();
        } catch {}
        bucket.delete(configName);
      }
      if (bucket.size === 0) {
        appidSaveWatchers.delete(appid);
      }
    }

    const metasToAttach = [];
    for (const [appid, names] of allowed.entries()) {
      for (const name of names) {
        const bucket = appidSaveWatchers.get(appid);
        if (bucket && bucket.has(name)) continue;
        const meta =
          getConfigMetas(appid).find((entry) => entry.name === name) || null;
        if (meta) metasToAttach.push(meta);
      }
    }
    if (metasToAttach.length) {
      let attachedCount = 0;
      const readyEntries = [];
      for (const meta of metasToAttach) {
        const attachStartedAt = Date.now();
        attachWatcherForMeta(meta, {
          suppressInitialNotify,
          deferInitialSeed,
          deferLumaPlayPolling,
          blacklistState,
        });
        const attachedWatcher = appidSaveWatchers
          .get(String(meta.appid))
          ?.get(meta.name);
        if (
          attachedWatcher?.readyPromise &&
          typeof attachedWatcher.readyPromise.then === "function"
        ) {
          readyEntries.push({
            appid: String(meta.appid),
            config: meta.name,
            promise: attachedWatcher.readyPromise,
          });
        }
        const attachDurationMs = Date.now() - attachStartedAt;
        attachedCount += 1;
        if (attachDurationMs >= SAVE_WATCHER_ATTACH_SLOW_MS) {
          watcherLogger.info("watch-save:attach-slow", {
            config: meta?.name || null,
            appid: meta?.appid != null ? String(meta.appid) : null,
            platform: normalizePlatform(meta?.platform) || null,
            savePath: meta?.save_path || null,
            durationMs: attachDurationMs,
            position: attachedCount,
            total: metasToAttach.length,
            bootMode,
          });
        }
        if (useAdaptiveAttachSlicing) {
          await yieldAfterAttach(attachDurationMs);
        } else if (yieldIfNeeded) {
          await yieldIfNeeded();
        }
      }
      if (waitForReady && readyEntries.length) {
        const barrierStartedAt = Date.now();
        const outcomes = await Promise.all(
          readyEntries.map(async (entry) => ({
            entry,
            outcome: await waitForPromiseWithTimeout(
              entry.promise,
              SAVE_WATCHER_READY_TIMEOUT_MS,
            ),
          })),
        );
        let readyCount = 0;
        let failedCount = 0;
        let timedOutCount = 0;
        for (const { entry, outcome } of outcomes) {
          if (outcome.timedOut) {
            timedOutCount += 1;
            watcherLogger.warn("watch-save:ready-timeout", {
              appid: entry.appid,
              config: entry.config,
              timeoutMs: SAVE_WATCHER_READY_TIMEOUT_MS,
            });
          } else if (outcome.error || outcome.value !== true) {
            failedCount += 1;
            watcherLogger.warn("watch-save:ready-failed", {
              appid: entry.appid,
              config: entry.config,
              error: outcome.error?.message || null,
            });
          } else {
            readyCount += 1;
          }
        }
        watcherLogger.info("watch-save:ready-barrier-timing", {
          durationMs: Date.now() - barrierStartedAt,
          total: readyEntries.length,
          ready: readyCount,
          failed: failedCount,
          timedOut: timedOutCount,
          timeoutMs: SAVE_WATCHER_READY_TIMEOUT_MS,
          bootMode,
        });
      }
    }
    if (getActiveLumaPlayWatcherEntries().length > 0) {
      if (!deferLumaPlayPolling) {
        startLumaPlayDiscoveryPolling();
      }
    } else {
      stopLumaPlayDiscoveryPolling();
    }
    watcherLogger.info("rebuild-save-watchers:timing", {
      durationMs: Date.now() - rebuildStartedAt,
      configsIndexed: Array.from(configIndex.values()).reduce(
        (total, entries) =>
          total +
          (Array.isArray(entries)
            ? entries.length
            : Number(entries?.size) || 0),
        0,
      ),
      eligible: Array.from(allowed.values()).reduce(
        (total, names) => total + names.size,
        0,
      ),
      queuedForAttach: metasToAttach.length,
      watchersBefore,
      watchersAfter: countSaveWatchers(),
      deferInitialSeed,
      bootMode,
      attachScheduling: useAdaptiveAttachSlicing ? "adaptive" : "time-sliced",
      attachBudgetMs: useAdaptiveAttachSlicing
        ? SAVE_WATCHER_ATTACH_BUDGET_MS
        : BOOT_ATTACH_SLICE_MS,
      slowAttachThresholdMs: SAVE_WATCHER_ATTACH_SLOW_MS,
      waitForReady,
    });
  }

  async function closeSaveWatchersForConfigDeletion(
    appid,
    configName,
    platform = null,
  ) {
    const appidKey = normalizeAppIdValue(appid) || String(appid || "").trim();
    const safeConfigName = String(configName || "").trim();
    const normalizedPlatform = normalizePlatform(platform) || null;
    const closeTasks = [];

    for (const [bucketAppId, bucket] of appidSaveWatchers.entries()) {
      if (!(bucket instanceof Map)) continue;
      if (!safeConfigName && !appidKey) continue;
      if (
        !safeConfigName &&
        appidKey &&
        String(bucketAppId).toLowerCase() !== appidKey.toLowerCase()
      ) {
        continue;
      }
      for (const [watchedConfigName, watcher] of bucket.entries()) {
        if (safeConfigName) {
          if (watchedConfigName !== safeConfigName) continue;
        } else if (normalizedPlatform) {
          const watchedMeta = getConfigMetas(bucketAppId).find(
            (meta) => meta?.name === watchedConfigName,
          );
          if (
            !watchedMeta ||
            groupPlatform(watchedMeta?.platform) !== groupPlatform(normalizedPlatform)
          ) {
            continue;
          }
        }
        watcherLogger.info("config-delete:unwatch-save", {
          appid: String(bucketAppId),
          config: watchedConfigName,
          platform: normalizedPlatform,
        });
        bucket.delete(watchedConfigName);
        for (const [sourceKey, sourceConfig] of pendingCreatedJsonSources) {
          if (sourceConfig === watchedConfigName) pendingCreatedJsonSources.delete(sourceKey);
        }
        try {
          closeTasks.push(Promise.resolve(watcher?.close?.()));
        } catch {}
      }
      if (bucket.size === 0) appidSaveWatchers.delete(bucketAppId);
    }

    if (closeTasks.length > 0) {
      await Promise.allSettled(closeTasks);
    }
    return closeTasks.length;
  }

  function pathsEqualForDeletion(left, right) {
    const normalizedLeft = normalizeAbsolutePath(left);
    const normalizedRight = normalizeAbsolutePath(right);
    if (!normalizedLeft || !normalizedRight) return false;
    return normalizedLeft.toLowerCase() === normalizedRight.toLowerCase();
  }

  function clearPendingSavePathsForConfig({
    appid,
    configName,
    platform = null,
    savePath = "",
  }) {
    const appidKey = normalizeAppIdValue(appid) || String(appid || "").trim();
    const pendingKeys = new Set(
      [String(appid || "").trim(), appidKey].filter(Boolean),
    );
    if (
      !Array.from(pendingKeys).some(
        (key) => pendingSavePathIndex.get(key)?.size > 0,
      )
    ) {
      return 0;
    }

    const safeConfigName = String(configName || "").trim();
    const normalizedPlatform = normalizePlatform(platform) || null;
    const candidatePaths = new Set();
    const addCandidate = (value) => {
      const normalized = normalizeObservedPath(value || "", appidKey);
      if (normalized) candidatePaths.add(normalized);
    };

    addCandidate(savePath);
    for (const meta of getConfigMetas(appidKey)) {
      if (safeConfigName && String(meta?.name || "") !== safeConfigName) {
        continue;
      }
      if (
        normalizedPlatform &&
        (groupPlatform(meta?.platform) || "steam") !== groupPlatform(normalizedPlatform)
      ) {
        continue;
      }
      addCandidate(getMetaNormalizedSavePath(meta));
      addCandidate(meta?.save_path);
      addCandidate(meta?.config_path);
    }

    if (!candidatePaths.size) return 0;
    let cleared = 0;
    const candidates = Array.from(candidatePaths);
    for (const pendingKey of pendingKeys) {
      const bucket = pendingSavePathIndex.get(pendingKey);
      if (!bucket?.size) continue;
      for (const pendingPath of Array.from(bucket)) {
        if (
          candidates.some((candidatePath) =>
            pathsEqualForDeletion(pendingPath, candidatePath),
          )
        ) {
          bucket.delete(pendingPath);
          cleared += 1;
        }
      }
      if (bucket.size === 0) pendingSavePathIndex.delete(pendingKey);
    }
    return cleared;
  }

  function buildConfigDeletionRootPlan(appid, rawTargets) {
    const activeWatcherRoots = Array.from(folderWatchers.keys());
    const configuredFolderPaths = getWatchedFolders();
    const configuredRoots = [
      ...configuredFolderPaths,
      ...configuredFolderPaths.map(normalizeRoot),
    ];
    const deleteTargets = [];
    const rootsToPause = new Set();

    for (const rawTarget of Array.isArray(rawTargets) ? rawTargets : []) {
      const target = validateAppIdDirectoryTarget(rawTarget, appid);
      if (!target) {
        watcherLogger.warn("config-delete:target-rejected", {
          appid,
          deleteTarget: rawTarget || null,
          reason: "not-absolute-appid-directory",
        });
        continue;
      }
      const equalsConfiguredRoot = configuredRoots.some((root) =>
        pathsEqualForDeletion(root, target),
      );
      const equalsActiveRoot = activeWatcherRoots.some((root) =>
        pathsEqualForDeletion(root, target),
      );
      if (equalsConfiguredRoot || equalsActiveRoot) {
        watcherLogger.warn("config-delete:target-rejected", {
          appid,
          deleteTarget: target,
          reason: "target-is-watched-root",
        });
        continue;
      }

      deleteTargets.push(target);
      let targetIsDirectory = false;
      try {
        targetIsDirectory =
          fs.existsSync(target) && fs.statSync(target).isDirectory();
      } catch {
        targetIsDirectory = false;
      }
      if (!targetIsDirectory) continue;
      const match = findMostSpecificContainingRoot(target, activeWatcherRoots);
      if (!match) {
        watcherLogger.info("config-delete:target-no-active-root", {
          appid,
          deleteTarget: target,
        });
        continue;
      }
      rootsToPause.add(match.root);
      watcherLogger.info("config-delete:target-validated", {
        appid,
        watchedRoot: match.root,
        deleteTarget: match.target,
      });
    }

    return {
      deleteTargets: Array.from(new Set(deleteTargets)),
      rootsToPause: Array.from(rootsToPause),
    };
  }

  async function pauseFolderWatcherForConfigDeletion(rootPath) {
    let matchedKey = null;
    let entry = null;
    for (const [key, value] of folderWatchers.entries()) {
      if (!pathsEqualForDeletion(key, rootPath)) continue;
      matchedKey = key;
      entry = value;
      break;
    }
    if (!entry || !matchedKey) return false;

    folderWatchers.delete(matchedKey);
    entry.stopped = true;
    if (entry.kyty) kytyGameDiscovery.delete(normalizeRoot(kytyDiscovery.emulatorRootForFolder(matchedKey)));
    entry.rescanQueued = false;
    entry.bootScanPending = false;
    entry.bootScanRunning = false;
    entry.bootDirty = false;
    clearTimeout(entry.debounce);
    try {
      entry.resolveReady?.(false);
    } catch {}
    entry.resolveReady = null;
    await entry.watcher.close();
    watcherLogger.info("config-delete:root-watcher-paused", {
      watchedRoot: matchedKey,
    });
    return true;
  }

  async function resumeConfigDeletionRootWatchers(token, timeoutMs) {
    const pausedRoots = pausedDeletionRootWatchers.get(token?.id) || [];
    pausedDeletionRootWatchers.delete(token?.id);
    if (pausedRoots.length === 0) return [];

    const allowedRoots = getWatchedFolders().map(normalizeRoot);
    const failures = [];
    for (const root of pausedRoots) {
      try {
        const stillAllowed = allowedRoots.some((allowedRoot) =>
          pathsEqualForDeletion(allowedRoot, root),
        );
        if (!stillAllowed) {
          watcherLogger.info("config-delete:root-watcher-restart-skip", {
            appid: String(token?.appid || ""),
            watchedRoot: root,
            reason: "root-no-longer-configured",
          });
          continue;
        }

        const readyPromise = startFolderWatcher(root, { initialScan: false });
        let ready = false;
        let readyTimeout = null;
        try {
          ready = await Promise.race([
            Promise.resolve(readyPromise),
            new Promise((resolve) => {
              readyTimeout = setTimeout(
                () => resolve(false),
                Math.min(Math.max(1000, timeoutMs || 10000), 10000),
              );
            }),
          ]);
        } finally {
          if (readyTimeout) clearTimeout(readyTimeout);
        }
        watcherLogger.info("config-delete:root-watcher-restarted", {
          appid: String(token?.appid || ""),
          watchedRoot: root,
          initialScan: false,
          ready: ready === true,
        });
      } catch (error) {
        failures.push({
          root,
          error: error?.message || String(error),
        });
        watcherLogger.warn("config-delete:root-watcher-restart-failed", {
          appid: String(token?.appid || ""),
          watchedRoot: root,
          error: error?.message || String(error),
        });
      }
    }
    return failures;
  }

  async function beginConfigDeletion(options = {}) {
    const appid =
      normalizeAppIdValue(options?.appid) ||
      String(options?.appid || "").trim();
    const configName = String(options?.configName || "").trim();
    const platform = normalizePlatform(options?.platform) || null;
    const timeoutMs = Math.max(1000, Number(options?.timeoutMs) || 60000);
    const guardToken = await configDeletionGuard.begin(appid, {
      platform,
      configName,
      timeoutMs,
    });
    const deletionPlan = buildConfigDeletionRootPlan(
      appid,
      options?.deleteTargets,
    );
    const token = Object.freeze({
      ...guardToken,
      deleteTargets: Object.freeze([...deletionPlan.deleteTargets]),
    });
    let closedWatchers = 0;
    const pausedRoots = [];
    pausedDeletionRootWatchers.set(token.id, pausedRoots);
    try {
      closedWatchers = await closeSaveWatchersForConfigDeletion(
        appid,
        configName,
        platform,
      );
      if (configName) {
        clearPendingSavePathsForConfig({
          appid,
          configName,
          platform,
          savePath: options?.savePath,
        });
      } else {
        pendingSavePathIndex.delete(appid);
        pendingSavePathIndex.delete(token.appid);
      }
      for (const root of deletionPlan.rootsToPause) {
        try {
          if (await pauseFolderWatcherForConfigDeletion(root)) {
            pausedRoots.push(root);
          }
        } catch (error) {
          pausedRoots.push(root);
          throw error;
        }
      }
    } catch (error) {
      try {
        await resumeConfigDeletionRootWatchers(token, timeoutMs);
      } catch (resumeError) {
        watcherLogger.warn("config-delete:root-watcher-rollback-failed", {
          appid,
          error: resumeError?.message || String(resumeError),
        });
      } finally {
        await configDeletionGuard.end(guardToken, {
          settleMs: 0,
          timeoutMs,
        });
      }
      throw error;
    }
    watcherLogger.info("config-delete:guard-started", {
      appid,
      config: configName || null,
      platform,
      closedWatchers,
      pausedRootWatchers: pausedRoots.length,
      deleteTargets: token.deleteTargets.length,
      timeoutMs,
    });
    watcherLogger.info("config-delete:generation-idle", {
      appid,
      config: configName || null,
      platform,
    });
    return token;
  }

  async function endConfigDeletion(token, options = {}) {
    const settleMs = Math.max(0, Number(options?.settleMs) || 800);
    const timeoutMs = Math.max(1000, Number(options?.timeoutMs) || 60000);
    let restartError = null;
    let restartFailures = [];
    try {
      restartFailures = await resumeConfigDeletionRootWatchers(
        token,
        timeoutMs,
      );
    } catch (error) {
      restartError = error;
      watcherLogger.warn("config-delete:root-watcher-restart-failed", {
        appid: String(token?.appid || ""),
        error: error?.message || String(error),
      });
    }
    const released = await configDeletionGuard.end(token, {
      settleMs,
      timeoutMs,
    });
    watcherLogger.info("config-delete:guard-ended", {
      appid: String(token?.appid || ""),
      settleMs,
      released,
      rootWatcherRestartError: restartError?.message || null,
      rootWatcherRestartFailures: restartFailures.length,
    });
    return released;
  }

  async function discoverAppIdsUnder(
    root,
    maxDepth = 3,
    yieldIfNeeded,
    shouldSkipPath = null,
  ) {
    const out = new Map(); // appid -> abs path
    async function walk(dir, depth = 0) {
      if (depth > maxDepth) return;
      if (typeof shouldSkipPath === "function" && shouldSkipPath(dir)) return;
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const next = path.join(dir, ent.name);
        if (typeof shouldSkipPath === "function" && shouldSkipPath(next)) {
          continue;
        }
        if (/^[0-9a-fA-F]+$/.test(ent.name)) out.set(ent.name, next);
        await walk(next, depth + 1);
        if (yieldIfNeeded) await yieldIfNeeded();
      }
    }
    await walk(root, 0);
    return out;
  }

  function resolveNemirtingasBaseInfo(inputRoot) {
    if (!inputRoot) return null;
    const normalized = String(inputRoot).replace(/[\\/]+/g, path.sep);
    const lower = normalized.toLowerCase();
    const parts = lower.split(path.sep);
    const providers = [
      {
        folder: "nemirtingasepicemu",
        platform: "epic",
        key: "nemirtingas-epic",
      },
      {
        folder: "nemirtingasgalaxyemu",
        platform: "gog",
        key: "nemirtingas-galaxy",
      },
    ];
    let matchedProvider = null;
    let idx = -1;
    for (const provider of providers) {
      const candidateIndex = parts.lastIndexOf(provider.folder);
      if (candidateIndex > idx) {
        matchedProvider = provider;
        idx = candidateIndex;
      }
    }
    if (!matchedProvider || idx === -1) return null;
    const rawParts = normalized.split(path.sep);
    const base = rawParts.slice(0, idx + 1).join(path.sep);
    const sub = rawParts.slice(idx + 1);
    return { base, sub, ...matchedProvider };
  }

  async function discoverNemirtingasAppIds(root, shouldSkipPath = null) {
    const info = resolveNemirtingasBaseInfo(root);
    if (!info) return null;
    const { base, sub } = info;
    const out = new Map();

    const scanUserDir = async (userDir) => {
      if (typeof shouldSkipPath === "function" && shouldSkipPath(userDir)) {
        return;
      }
      let entries;
      try {
        entries = await fsp.readdir(userDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        if (!isAppIdName(ent.name)) continue;
        const candidatePath = path.join(userDir, ent.name);
        if (
          typeof shouldSkipPath === "function" &&
          shouldSkipPath(candidatePath)
        ) {
          continue;
        }
        out.set(ent.name, candidatePath);
      }
    };

    if (sub.length === 0) {
      // Root selected at the provider container. Scan each user ID directory.
      let entries;
      try {
        entries = await fsp.readdir(base, { withFileTypes: true });
      } catch {
        return out;
      }
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        await scanUserDir(path.join(base, ent.name));
      }
      return out;
    }

    // Root selected under the provider container (user ID or deeper).
    const userDir = path.join(base, sub[0]);
    await scanUserDir(userDir);
    return out;
  }

  async function detectGogTargetedRoot(root) {
    if (!root) return null;
    if (getStrictRootProfile(root) || getSpecializedStrictRootProfile(root)) {
      return null;
    }
    const rootParts = splitPathLower(root);
    if (
      isShadPs4RuntimePath(root) ||
      rootParts.includes("rpcs3") ||
      rootParts.some((part) => part.includes("xenia"))
    ) {
      return null;
    }
    const targetPaths = new Set();
    const gogInfoPattern = /^goggame-(\d+)\.info$/i;
    let validGogInfo = false;
    let validUniverseLan = false;

    const hasUniverseLanAppId = async (filePath) => {
      try {
        const buf = await fsp.readFile(filePath);
        for (const encoding of ["utf8", "utf16le"]) {
          const text = buf.toString(encoding);
          try {
            const parsed = require("ini").parse(text.replace(/^\uFEFF/, ""));
            if (/^\d+$/.test(String(parsed?.GameSettings?.AppID || "").trim())) {
              return true;
            }
          } catch {}
          if (/^\s*appid\s*=\s*\d+\s*$/im.test(text)) return true;
        }
      } catch {}
      return false;
    };

    let entries;
    try {
      entries = await fsp.readdir(root, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = path.join(root, entry.name);
      if (gogInfoPattern.test(entry.name)) {
        validGogInfo = true;
        targetPaths.add(full);
        targetPaths.add(
          path.join(root, "UniverseLANData", "Achievements.ini"),
        );
      } else if (entry.name.toLowerCase() === "universelan.ini") {
        targetPaths.add(full);
        targetPaths.add(
          path.join(root, "UniverseLANData", "Achievements.ini"),
        );
        if (await hasUniverseLanAppId(full)) validUniverseLan = true;
      }
    }
    if (!validGogInfo && !validUniverseLan) return null;
    return {
      detected: true,
      source: validGogInfo
        ? "detected-gog-info"
        : "detected-universelan",
      hasGogInfo: validGogInfo,
      hasUniverseLan: validUniverseLan,
      targetPaths: Array.from(targetPaths),
    };
  }

  async function findGogInfoAppId(
    root,
    maxDepth = 3,
    yieldIfNeeded,
    shouldSkipPath = null,
  ) {
    const pattern = /^goggame-(\d+)\.info$/i;
    const found = [];
    const normalizeGogTaskPath = (value) =>
      typeof value === "string" ? value.trim() : "";
    const pickGogInfoLaunchMetadata = (parsed, baseDir) => {
      const tasks = Array.isArray(parsed?.playTasks) ? parsed.playTasks : [];
      const ranked = tasks
        .map((task, index) => {
          const taskPath = normalizeGogTaskPath(task?.path);
          if (!taskPath || !/\.exe$/i.test(taskPath)) return null;
          let score = 100;
          if (task?.isPrimary === true) score += 50;
          if (String(task?.category || "").toLowerCase() === "game")
            score += 25;
          if (String(task?.type || "").toLowerCase() === "filetask")
            score += 10;
          return { task, index, score };
        })
        .filter(Boolean)
        .sort(
          (left, right) => right.score - left.score || left.index - right.index,
        );
      const selected = ranked[0]?.task || null;
      const taskPath = normalizeGogTaskPath(selected?.path);
      if (!taskPath) return null;
      const executable = path.isAbsolute(taskPath)
        ? taskPath
        : path.join(baseDir, taskPath);
      const processName = normalizeProcessNameValue(
        path.win32.basename(taskPath.replace(/\//g, "\\")),
      );
      return {
        executable,
        arguments: "",
        process_name: processName,
      };
    };
    async function walk(dir, depth = 0) {
      if (depth > maxDepth) return;
      if (typeof shouldSkipPath === "function" && shouldSkipPath(dir)) return;
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isFile() && pattern.test(ent.name)) {
          found.push(full);
        }
        if (ent.isDirectory()) {
          await walk(full, depth + 1);
        }
        if (yieldIfNeeded) await yieldIfNeeded();
      }
    }
    await walk(root, 0);
    const entries = [];
    for (const file of found) {
      try {
        const m = path.basename(file).match(pattern);
        const fromName = m && m[1] ? m[1] : "";
        const raw = await fsp.readFile(file, "utf8");
        let fromJson = "";
        let rootFromJson = "";
        let parsedName = "";
        let launchMetadata = null;
        try {
          const parsed = JSON.parse(raw);
          const val =
            parsed?.gameId ??
            parsed?.gameID ??
            parsed?.game_id ??
            parsed?.GameId ??
            parsed?.GameID ??
            parsed?.GameID;
          const rootVal =
            parsed?.rootGameId ??
            parsed?.rootgameid ??
            parsed?.root_game_id ??
            parsed?.RootGameId ??
            parsed?.RootGameID ??
            parsed?.Rootgameid;
          if (val != null) fromJson = String(val).trim();
          if (rootVal != null) rootFromJson = String(rootVal).trim();
          if (parsed?.name && typeof parsed.name === "string") {
            parsedName = parsed.name.trim();
          }
          launchMetadata = pickGogInfoLaunchMetadata(
            parsed,
            path.dirname(file),
          );
        } catch {
          /* ignore json parse */
        }
        const gameId = /^[0-9a-fA-F]+$/.test(fromJson) ? fromJson : fromName;
        const rootGameId = /^[0-9a-fA-F]+$/.test(rootFromJson)
          ? rootFromJson
          : "";
        if (gameId && /^[0-9a-fA-F]+$/.test(gameId)) {
          entries.push({
            gameId,
            rootGameId: rootGameId || gameId,
            name: parsedName,
            file,
            launchMetadata,
          });
        }
      } catch {
        /* ignore file */
      }
    }
    if (!entries.length) return null;
    // prefer entries where rootGameId is defined and matches itself (base game), else any rootGameId, else first
    const baseEntry =
      entries.find((e) => e.rootGameId === e.gameId) ||
      entries.find((e) => !!e.rootGameId) ||
      entries[0];
    return {
      appid: baseEntry.rootGameId || baseEntry.gameId,
      baseDir: path.dirname(baseEntry.file),
      name: baseEntry.name || null,
      launchMetadata: baseEntry.launchMetadata || null,
    };
  }

  async function findUniverseLanAppId(
    root,
    maxDepth = 3,
    yieldIfNeeded,
    shouldSkipPath = null,
  ) {
    const iniName = "UniverseLAN.ini";
    const found = [];
    async function walk(dir, depth = 0) {
      if (depth > maxDepth) return;
      if (typeof shouldSkipPath === "function" && shouldSkipPath(dir)) return;
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isFile() && ent.name.toLowerCase() === iniName.toLowerCase()) {
          found.push(full);
        }
        if (ent.isDirectory()) {
          await walk(full, depth + 1);
        }
        if (yieldIfNeeded) await yieldIfNeeded();
      }
    }
    await walk(root, 0);
    for (const file of found) {
      try {
        const buf = await fsp.readFile(file);
        const tryParse = (str) => {
          try {
            const parsed = require("ini").parse(str);
            const val = String(parsed?.GameSettings?.AppID || "").trim();
            return /^\d+$/.test(val) ? val : "";
          } catch {
            return "";
          }
        };
        let appid = tryParse(buf.toString("utf8"));
        if (!appid) {
          appid = tryParse(buf.toString("utf16le"));
        }
        if (!appid) {
          const fallbackUtf8 = buf.toString("utf8");
          const mUtf8 =
            fallbackUtf8.match(/^\s*appid\s*=\s*(\d+)\s*$/im) || null;
          if (mUtf8 && mUtf8[1]) appid = mUtf8[1];
        }
        if (!appid) {
          const fallbackLe = buf.toString("utf16le");
          const mLe = fallbackLe.match(/^\s*appid\s*=\s*(\d+)\s*$/im) || null;
          if (mLe && mLe[1]) appid = mLe[1];
        }
        if (appid) return { appid, baseDir: path.dirname(file) };
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  function normalizeRoot(inputRoot) {
    let root = inputRoot;
    try {
      root = fs.realpathSync(inputRoot);
    } catch {
      /* keep original */
    }
    if (isAppIdName(path.basename(root))) root = path.dirname(root);
    return root;
  }

  async function rebuildKnownAppIds(options = {}) {
    const forceAsyncIndex = options?.forceAsyncIndex === true;
    const forceAsyncRootScan = options?.forceAsyncRootScan === true;
    knownAppIds.clear();
    await indexExistingConfigsSync(
      forceAsyncIndex ? { forceAsync: true } : undefined,
    );
    const blacklistState = getBlacklistState();
    const blockedFolders = getBlockedFoldersSet();
    try {
      const roots = getWatchedFolders().map(normalizeRoot);
      for (const r of roots) {
        if (forceAsyncRootScan) {
          try {
            const entries = await fsp.readdir(r, { withFileTypes: true });
            for (const ent of entries) {
              const candidatePath = path.join(r, ent.name);
              if (
                ent.isDirectory() &&
                /^\d+$/.test(ent.name) &&
                !isPathBlocked(candidatePath, blockedFolders) &&
                !isAppIdBlacklisted(ent.name, null, blacklistState)
              ) {
                knownAppIds.add(ent.name);
              }
            }
          } catch {
            /* ignore root */
          }
          continue;
        }
        try {
          const entries = fs.readdirSync(r, { withFileTypes: true });
          for (const ent of entries) {
            const candidatePath = path.join(r, ent.name);
            if (
              ent.isDirectory() &&
              /^\d+$/.test(ent.name) &&
              !isPathBlocked(candidatePath, blockedFolders) &&
              !isAppIdBlacklisted(ent.name, null, blacklistState)
            ) {
              knownAppIds.add(ent.name);
            }
          }
        } catch {
          /* ignore root */
        }
      }
    } catch {
      /* ignore */
    }
  }

  // --- Tenoke helpers ---
  async function findTenokeAppId(
    root,
    maxDepth = 6,
    yieldIfNeeded,
    shouldSkipPath = null,
  ) {
    async function walk(dir, depth = 0) {
      if (depth > maxDepth) return null;
      if (typeof shouldSkipPath === "function" && shouldSkipPath(dir)) {
        return null;
      }
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return null;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isFile() && ent.name.toLowerCase() === "tenoke.ini") {
          try {
            const raw = await fsp.readFile(full, "utf8");
            const m = raw.match(/^\s*id\s*=\s*(\d+)/im);
            if (m && m[1]) {
              return { appid: m[1], baseDir: path.dirname(full) };
            }
          } catch {}
        }
        if (ent.isDirectory()) {
          const found = await walk(full, depth + 1);
          if (found) return found;
        }
        if (yieldIfNeeded) await yieldIfNeeded();
      }
      return null;
    }
    return await walk(root, 0);
  }

  const inflightAppIds = new Set();
  const sourceGenerationQueue = new Map();
  function generateOneAppId(appid, appDir, opts = {}) {
    if (process.platform === "win32") return generateOneAppIdNow(appid, appDir, opts);
    // Config filenames and schemas are shared resources. Serialize identical
    // store/game jobs, without discarding a second prefix discovered meanwhile.
    const key = `${appid}:${normalizePlatform(opts.forcePlatform) || "auto"}`;
    const next = (sourceGenerationQueue.get(key) || Promise.resolve()).catch(() => {}).then(() => generateOneAppIdNow(appid, appDir, opts));
    sourceGenerationQueue.set(key, next);
    void next.finally(() => { if (sourceGenerationQueue.get(key) === next) sourceGenerationQueue.delete(key); }).catch(() => {});
    return next;
  }
  async function generateOneAppIdNow(appid, appDir, opts = {}) {
    appid = String(appid);
    const desiredPlatform = normalizePlatform(opts.forcePlatform) || null;
    if (
      configDeletionGuard.isSuppressed(appid, {
        platform: desiredPlatform,
      })
    ) {
      watcherLogger.info("watcher:generate-skip-config-deleting", {
        appid,
        platform: desiredPlatform || null,
        path: appDir || null,
      });
      return { created: false, reason: "config-deleting" };
    }
    const invalidAutoAppIdReason = getInvalidAutoAppIdReason(appid);
    if (invalidAutoAppIdReason) {
      watcherLogger.info("watcher:generate-skipped-invalid-appid", {
        appid,
        platform: desiredPlatform || null,
        path: appDir || null,
        reason: invalidAutoAppIdReason,
      });
      return { created: false, reason: "invalid-appid" };
    }
    const externalProgressHandler =
      typeof opts.onGenerationProgress === "function"
        ? opts.onGenerationProgress
        : null;
    const blacklistDecision = getGenerationBlacklistPreflight(appid, desiredPlatform);
    if (blacklistDecision.skip) {
      watcherLogger.info("watcher:generate-skip-blacklisted", { ...blacklistDecision.result, path: appDir || null });
      return { ...blacklistDecision.result, blacklistReason: blacklistDecision.result.reason,
        reason: "blacklisted", skipped: true, created: false };
    }
    const skipPostIndex = opts.skipPostIndex === true;
    const allowExistingVariant = opts.allowExistingVariant === true;
    const sourceContext = process.platform !== "win32" ? opts.__sourceContext || require("./platform-source-paths").sourceContextForPath(opts.__savePathOverride || appDir, { sourceContexts }) : null;
    const inflightKey = `${appid}:${desiredPlatform || "auto"}`;
    if (!desiredPlatform && existingConfigIds.has(appid) && !sourceContext) {
      return { created: false, reason: "existing-auto" };
    }
    if (
      desiredPlatform &&
      hasPlatformVariant(appid, desiredPlatform) &&
      !allowExistingVariant && !sourceContext
    ) {
      return { created: false, reason: "existing-variant" };
    }
    if (inflightAppIds.has(inflightKey)) {
      return { created: false, reason: "inflight" };
    }
    if (!sourceContext && wasObservedGenerationVariantRecent(appid, desiredPlatform)) {
      return { created: false, reason: "recent-app-platform" };
    }
    const normalizedSavePath =
      opts.normalizedSavePath ||
      normalizeObservedPath(appDir || "", appid) ||
      "";
    if (
      isObservedGenerationPending(appid, desiredPlatform, normalizedSavePath)
    ) {
      return { created: false, reason: "pending-save-path" };
    }
    if (
      wasObservedGenerationRecent(appid, desiredPlatform, normalizedSavePath)
    ) {
      return { created: false, reason: "recent-save-path" };
    }
    const finishGenerationActivity = configDeletionGuard.tryStartGeneration(
      appid,
      { platform: desiredPlatform },
    );
    if (!finishGenerationActivity) {
      watcherLogger.info("watcher:generate-skip-config-deleting", {
        appid,
        platform: desiredPlatform || null,
        path: appDir || null,
      });
      return { created: false, reason: "config-deleting" };
    }
    markObservedGenerationPending(appid, desiredPlatform, normalizedSavePath);
    inflightAppIds.add(inflightKey);
    try {
      if (typeof generateConfigForAppId === "function") {
        if (desiredPlatform) {
          watcherLogger.info("watcher:generate-forced-platform", {
            appid,
            platform: desiredPlatform,
          });
        }
        const genOptions = {
          generationId: opts.generationId,
          bootMode,
          appDir,
          onSeedCache,
          forcePlatform: desiredPlatform || undefined,
          ...(sourceContext ? { sourceContext } : {}),
        };
        if (opts.__gogName) {
          genOptions.preferredName = opts.__gogName;
        }
        if (opts.__gogLaunchMetadata) {
          genOptions.launchMetadata = opts.__gogLaunchMetadata;
        }
        if (opts.__savePathOverride) {
          genOptions.savePathOverride = opts.__savePathOverride;
        }
        if (opts.__gogClientId) {
          genOptions.gogClientId = opts.__gogClientId;
        }
        if (opts.__gogUserId) {
          genOptions.gogUserId = opts.__gogUserId;
        }
        if (opts.__gogGameplayDbPath) {
          genOptions.gogGameplayDbPath = opts.__gogGameplayDbPath;
        }
        if (opts.__ubisoftUserId) {
          genOptions.ubisoftUserId = opts.__ubisoftUserId;
        }
        if (opts.__ubisoftSpoolFile) {
          genOptions.ubisoftSpoolFile = opts.__ubisoftSpoolFile;
        }
        if (opts.__eaAchievementSet) {
          genOptions.eaAchievementSet = opts.__eaAchievementSet;
        }
        if (opts.__eaLogFile) {
          genOptions.eaLogFile = opts.__eaLogFile;
        }
        if (opts.__eaGameName) {
          genOptions.preferredName = opts.__eaGameName;
        }
        if (opts.__emu) {
          genOptions.emu = opts.__emu;
        }
        if (opts.__lumaplayUser) {
          genOptions.lumaplayUser = opts.__lumaplayUser;
        }
        const singleGenerationId = `generation-single-${appid}-${Date.now()}`;
        const singleGenerationItem =
          String(
            opts.__eaGameName ||
              opts.__gogName ||
              genOptions.preferredName ||
              appid,
          ).trim() || String(appid);
        const shouldRevealSingleGeneration = (progress = {}) => {
          const phase = String(progress?.phase || "").toLowerCase();
          const status = String(progress?.status || "").toLowerCase();
          const detail = String(progress?.detail || "").toLowerCase();
          if (status === "failed" || phase === "failed") return true;
          if (
            phase === "schemaparse" ||
            phase === "generatingschema" ||
            phase === "fetchsteamapi" ||
            phase === "fetchsteamdb" ||
            phase === "fetchepic" ||
            phase === "finalizing" ||
            phase === "completed"
          ) {
            return true;
          }
          if (
            detail.includes("schema") ||
            detail.includes("steamdb") ||
            detail.includes("epic achievements") ||
            detail.includes("finalizing")
          ) {
            return true;
          }
          if (detail === "config created" || detail === "config updated") {
            return true;
          }
          if (detail === "waiting for schema generation") return true;
          if (phase === "skipped" || detail === "config generation skipped") {
            return false;
          }
          return false;
        };
        let singleGenerationStarted = false;
        const emitSingleGeneration = (phaseType, payload = {}) => {
          const nextPayload = {
            id: singleGenerationId,
            kind: "config-generate",
            scope: "single",
            appid: String(payload.appid || appid),
            itemName: String(payload.itemName || singleGenerationItem),
            ...payload,
          };
          if (externalProgressHandler) {
            try {
              externalProgressHandler({
                ...nextPayload,
                event: phaseType,
              });
            } catch {}
            return;
          }
          if (phaseType === "start") {
            if (singleGenerationStarted) return;
            singleGenerationStarted = true;
          } else if (phaseType === "update") {
            if (!singleGenerationStarted) {
              if (!shouldRevealSingleGeneration(nextPayload)) return;
              try {
                broadcastAll("generation:progress:start", {
                  ...nextPayload,
                  status: "running",
                });
              } catch {}
              singleGenerationStarted = true;
            }
          } else if (phaseType === "end") {
            if (!singleGenerationStarted) {
              if (!shouldRevealSingleGeneration(nextPayload)) return;
              try {
                broadcastAll("generation:progress:start", {
                  ...nextPayload,
                  status: "running",
                });
              } catch {}
              singleGenerationStarted = true;
            }
          }
          const channel =
            phaseType === "start"
              ? "generation:progress:start"
              : phaseType === "end"
                ? "generation:progress:end"
                : "generation:progress:update";
          try {
            broadcastAll(channel, nextPayload);
          } catch {}
        };
        genOptions.onGenerationProgress = (progress = {}) => {
          emitSingleGeneration("update", progress);
        };
        let result = null;
        try {
          result = await generateConfigForAppId(appid, configsDir, genOptions);
        } catch (err) {
          emitSingleGeneration("end", {
            status: "failed",
            phase: "failed",
            detail: err?.message || "Config generation failed",
          });
          throw err;
        }
        if (!result || result.skipped) {
          emitSingleGeneration("end", {
            status: result?.failed ? "failed" : "success",
            phase: result?.failed ? "failed" : "skipped",
            detail:
              result?.status ? generationDetail(result) : result?.pendingSchema === true
                ? "Waiting for schema generation"
                : "Config generation skipped",
            percent: 100,
          });
          watcherLogger.info("watcher:generate-skipped", {
            appid,
            platform: result?.platform || desiredPlatform || null,
            pendingSchema: result?.pendingSchema === true,
            reason: result?.reason, status: result?.status,
            blacklistScope: result?.blacklistScope, durationMs: result?.durationMs,
          });
          return {
            ...result,
            created: false,
            reason:
              result?.reason || (result?.pendingSchema === true ? "pending-schema" : "skipped"),
          };
        }
        existingConfigIds.add(appid);
        knownAppIds.add(appid);
        if (normalizedSavePath) {
          recordExistingSavePath(appid, normalizedSavePath);
        }
        // Ensure emu flag persisted when requested
        if (opts.__emu || opts.__lumaplayUser || opts.__lumaplayKeyPath) {
          try {
            const cfgFile =
              (result && result.filePath) ||
              (result && result.name
                ? path.join(configsDir, `${result.name}.json`)
                : null);
            const fallback = path.join(
              configsDir,
              `${sanitizeConfigName(appid)}.json`,
            );
            const target =
              cfgFile && fs.existsSync(cfgFile) ? cfgFile : fallback;
            if (target && fs.existsSync(target)) {
              const data = JSON.parse(fs.readFileSync(target, "utf8"));
              if (opts.__emu && data.emu !== opts.__emu) {
                data.emu = opts.__emu;
              }
              if (
                opts.__lumaplayUser &&
                data.lumaplay_user !== opts.__lumaplayUser
              ) {
                data.lumaplay_user = opts.__lumaplayUser;
              }
              if (
                opts.__lumaplayKeyPath &&
                data.lumaplay_key_path !== opts.__lumaplayKeyPath
              ) {
                data.lumaplay_key_path = opts.__lumaplayKeyPath;
              }
              fs.writeFileSync(target, JSON.stringify(data, null, 2));
              if (opts.__emu === "tenoke") {
                tenokeIds.add(String(appid));
              }
            }
          } catch {}
        }
        if (!skipPostIndex) {
          await indexExistingConfigsSync();
        }
        if (normalizedSavePath) {
          markObservedGenerationRecent(
            appid,
            desiredPlatform,
            normalizedSavePath,
          );
        }
        markObservedGenerationVariantRecent(appid, desiredPlatform);
        if (opts.__emu === "tenoke") {
          try {
            attachSaveWatcherForAppId(appid, { suppressInitialNotify: true });
          } catch {}
        }
        emitSingleGeneration("end", {
          status: "success",
          phase: "completed",
          detail: "Config created",
          percent: 100,
          itemName: result?.name || singleGenerationItem,
        });
        return { created: true, reason: "created" };
      }
      return { created: false, reason: "missing-generator" };
    } finally {
      inflightAppIds.delete(inflightKey);
      finishGenerationActivity();
      clearObservedGenerationPending(
        appid,
        desiredPlatform,
        normalizedSavePath,
      );
      if (normalizedSavePath) {
        clearPendingSavePath(appid, normalizedSavePath);
      }
      if (opts.__emu || opts.__lumaplayUser || opts.__lumaplayKeyPath) {
        try {
          const metas = getConfigMetas(appid);
          for (const meta of metas || []) {
            if (
              opts.__emu === RUNE_UPLAY_EMU &&
              (normalizePlatform(meta?.platform) !== "uplay" ||
                getMetaNormalizedSavePath(meta) !== normalizedSavePath)
            ) {
              continue;
            }
            const cfgFile = path.join(configsDir, `${meta.name}.json`);
            if (!fs.existsSync(cfgFile)) continue;
            const data = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
            let changed = false;
            if (opts.__emu && data.emu !== opts.__emu) {
              data.emu = opts.__emu;
              changed = true;
            }
            if (
              opts.__lumaplayUser &&
              data.lumaplay_user !== opts.__lumaplayUser
            ) {
              data.lumaplay_user = opts.__lumaplayUser;
              changed = true;
            }
            if (
              opts.__lumaplayKeyPath &&
              data.lumaplay_key_path !== opts.__lumaplayKeyPath
            ) {
              data.lumaplay_key_path = opts.__lumaplayKeyPath;
              changed = true;
            }
            if (changed) {
              fs.writeFileSync(cfgFile, JSON.stringify(data, null, 2));
            }
          }
        } catch {}
      }
    }
  }

  async function scanLumaPlayRegistryOnce(options = {}) {
    if (process.platform !== "win32") {
      return { scanned: 0, created: 0, updated: 0 };
    }
    if (!isLumaPlayWatcherEnabled()) {
      return { scanned: 0, created: 0, updated: 0 };
    }
    clearLumaPlayReadCache();
    const suppressInitialNotify = options.suppressInitialNotify === true;
    const autoRebuild = options.autoRebuild !== false;
    const lumaPlayReadCache =
      options.lumaPlayReadCache &&
      typeof options.lumaPlayReadCache.get === "function" &&
      typeof options.lumaPlayReadCache.set === "function"
        ? options.lumaPlayReadCache
        : null;
    let discovered = [];
    try {
      discovered = scanLumaPlayRegistryEntries({
        cache: lumaPlayReadCache,
      });
    } catch (err) {
      watcherLogger.warn("lumaplay:scan-failed", {
        error: err?.message || String(err),
      });
      return { scanned: 0, created: 0, updated: 0 };
    }
    if (!Array.isArray(discovered) || discovered.length === 0) {
      return { scanned: 0, created: 0, updated: 0 };
    }

    const blacklistState = getBlacklistState();
    const createdIds = new Set();
    const updatedIds = new Set();
    const lumaGenerationTasks = [];
    const lumaGenerationTaskIndex = new Map();

    const buildLumaTaskKey = (row = {}) =>
      [
        String(row?.appid || "").trim(),
        String(row?.user || "").trim(),
        String(row?.keyPath || "")
          .trim()
          .toLowerCase(),
      ].join("::");

    const markConfigAsLumaPlay = (meta, user, keyPath) => {
      if (!meta?.name) return false;
      const cfgPath = path.join(configsDir, `${meta.name}.json`);
      if (!fs.existsSync(cfgPath)) return false;
      try {
        const data = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
        let changed = false;
        if (normalizeEmuValue(data?.emu) !== "lumaplay") {
          data.emu = "lumaplay";
          changed = true;
        }
        if (user && data.lumaplay_user !== user) {
          data.lumaplay_user = user;
          changed = true;
        }
        if (keyPath && data.lumaplay_key_path !== keyPath) {
          data.lumaplay_key_path = keyPath;
          changed = true;
        }
        if (!changed) return false;
        fs.writeFileSync(cfgPath, JSON.stringify(data, null, 2));
        meta.emu = "lumaplay";
        meta.lumaplay_user = user || data.lumaplay_user || "";
        return true;
      } catch {
        return false;
      }
    };

    for (const row of discovered) {
      const appid = String(row?.appid || "").trim();
      if (!appid || !/^[0-9a-fA-F]+$/.test(appid)) continue;
      if (isAppIdBlacklisted(appid, "uplay", blacklistState)) continue;
      const metas = getConfigMetas(appid);
      const hasLumaPlay = metas.some((meta) => isLumaPlayMeta(meta));
      if (hasLumaPlay) continue;
      const task = {
        appid,
        user: String(row?.user || "").trim(),
        keyPath: String(row?.keyPath || "").trim(),
        __taskIndex: lumaGenerationTasks.length,
      };
      lumaGenerationTaskIndex.set(buildLumaTaskKey(task), task);
      lumaGenerationTasks.push(task);
    }
    const lumaBatchProgress =
      lumaGenerationTasks.length > 0
        ? createGenerationBatchReporter(lumaGenerationTasks, {
            rootLabel: "LumaPlay",
            fallbackItemName: "LumaPlay",
            defaultDetail: "Preparing config generation",
          })
        : null;
    lumaBatchProgress?.start();

    for (const row of discovered) {
      const appid = String(row?.appid || "").trim();
      const user = String(row?.user || "").trim();
      const keyPath = String(row?.keyPath || "").trim();
      if (!appid || !/^[0-9a-fA-F]+$/.test(appid)) continue;
      if (isAppIdBlacklisted(appid, "uplay", blacklistState)) continue;

      knownAppIds.add(appid);
      const metas = getConfigMetas(appid);
      const hasLumaPlay = metas.some((meta) => isLumaPlayMeta(meta));
      if (hasLumaPlay) {
        for (const meta of metas) {
          if (!isLumaPlayMeta(meta)) continue;
          if (
            isAppIdBlacklisted(appid, meta?.platform || "uplay", blacklistState)
          ) {
            continue;
          }
          if (markConfigAsLumaPlay(meta, user, keyPath)) {
            updatedIds.add(appid);
          }
        }
        continue;
      }

      const task = lumaGenerationTaskIndex.get(buildLumaTaskKey(row)) || null;
      const taskIndex = Number.isInteger(task?.__taskIndex)
        ? task.__taskIndex
        : -1;
      const generationResult = await generateOneAppId(appid, null, {
        forcePlatform: "uplay",
        __emu: "lumaplay",
        __lumaplayUser: user,
        __lumaplayKeyPath: keyPath,
        onGenerationProgress: task
          ? (progress) => {
              lumaBatchProgress?.updateTask(task, taskIndex, progress);
            }
          : undefined,
      });
      if (task) {
        lumaBatchProgress?.settleTask(task, taskIndex, generationResult);
      }
      if (generationResult?.created === true) {
        createdIds.add(appid);
        continue;
      }

      const candidate = metas.find(
        (meta) => normalizePlatform(meta?.platform) === "uplay",
      );
      if (candidate) {
        const hasUsableSavePath =
          isNonEmptyString(candidate?.save_path) &&
          fs.existsSync(candidate.save_path);
        if (
          !hasUsableSavePath &&
          markConfigAsLumaPlay(candidate, user, keyPath)
        ) {
          updatedIds.add(appid);
        }
      }
    }

    lumaBatchProgress?.finish("success", "Config generation completed");

    if (createdIds.size || updatedIds.size) {
      await indexExistingConfigsSync();
      if (autoRebuild) {
        await rebuildSaveWatchers({ suppressInitialNotify });
      }
      broadcastAll("configs:changed");
      broadcastAll("refresh-achievements-table");
      emitDashboardRefresh({
        mode: "summary",
        reason: "lumaplay-configs-changed",
      });
    }

    const created = createdIds.size;
    const updated = updatedIds.size;
    if (created || updated) {
      watcherLogger.info("lumaplay:scan-applied", {
        scanned: discovered.length,
        created,
        updated,
      });
    }
    return {
      scanned: discovered.length,
      created,
      updated,
    };
  }

  function startLumaPlayDiscoveryPolling() {
    if (process.platform !== "win32") return;
    if (!isLumaPlayWatcherEnabled()) {
      stopLumaPlayDiscoveryPolling();
      return;
    }
    if (lumaPlayDiscoveryWatcher) return;
    lumaPlayDiscoveryWatcher = startLumaPlayRegistryEventWatcher({
      restartDelayMs: LUMAPLAY_EVENT_WATCH_RESTART_MS,
      onReady: () => {
        watcherLogger.info("lumaplay:realtime-event-start", {
          mode: "registry-event",
          restartDelayMs: LUMAPLAY_EVENT_WATCH_RESTART_MS,
        });
        clearLumaPlayReadCache();
        scheduleLumaPlayDiscoveryTick({ autoRebuild: true }, 0);
      },
      onChange: () => {
        clearLumaPlayReadCache();
        scheduleLumaPlayDiscoveryTick({ autoRebuild: true });
      },
      onWarn: (error) => {
        watcherLogger.warn("lumaplay:realtime-event-warning", {
          error: String(error || ""),
        });
      },
      onLifecycle: (lifecycle = {}) => {
        const state = String(lifecycle?.state || "");
        if (state === "ready" || state === "spawned") return;
        const details = {
          state,
          pid: Number(lifecycle?.pid) || 0,
          restartCount: Number(lifecycle?.restartCount) || 0,
          consecutiveFailures: Number(lifecycle?.consecutiveFailures) || 0,
          circuitOpenUntil: Number(lifecycle?.circuitOpenUntil) || 0,
          reason: String(lifecycle?.reason || ""),
        };
        if (
          state === "exited" ||
          state === "failed" ||
          state === "circuit-open" ||
          state === "force-stopping"
        ) {
          watcherLogger.warn("lumaplay:realtime-event-lifecycle", details);
        } else {
          watcherLogger.info("lumaplay:realtime-event-lifecycle", details);
        }
      },
    });
  }

  function stopLumaPlayDiscoveryPolling() {
    if (lumaPlayDiscoveryWatcher) {
      lumaPlayDiscoveryWatcher.stop();
      lumaPlayDiscoveryWatcher = null;
    }
    clearLumaPlayDiscoveryTimer();
    lumaPlayDiscoveryScheduledOptions = null;
    clearLumaPlayReadCache();
    lumaPlayDiscoveryRunning = false;
    lumaPlayDiscoveryPending = false;
    watcherLogger.info("lumaplay:realtime-event-stop");
  }

  function seedInitialSnapshot(
    appid,
    meta,
    candidates,
    initialFlag = true,
    opts = {},
  ) {
    const ownedCandidates = localSeedCandidates(meta, candidates, "seed-candidate");
    if (candidates.length && !ownedCandidates.length) return;
    candidates = ownedCandidates;
    appid = String(appid);
    const configName = meta?.name || appid;
    let seeded = false;
    const bootLikeSeed = bootMode || opts.bornInBoot === true;
    const suppressInitialNotify =
      opts.suppressInitialNotify === true || bootLikeSeed;
    const fromUnblock =
      opts.fromBlacklist === true ||
      (Array.isArray(opts.appIdsFromBlacklist) &&
        opts.appIdsFromBlacklist.includes(appid)) ||
      isRecentlyUnblocked(appid, meta);

    // If coming from un-blacklist, preload snapshot from cache to avoid replaying notifications
    const snapKey = makeSnapshotKey(meta, appid);
    if (fromUnblock && !lastSnapshot.has(snapKey)) {
      try {
        const cached =
          typeof getCachedSnapshot === "function"
            ? getCachedSnapshot(meta?.name || appid, meta?.platform || null, {
                savePath: meta?.save_path || null,
                appid,
              })
            : null;
        if (cached && typeof cached === "object") {
          lastSnapshot.set(snapKey, cached);
          watcherLogger.info("unblock:seed-from-cache", {
            appid,
            config: meta?.name || appid,
            entries: Object.keys(cached || {}).length,
          });
        }
      } catch {}
    }

    if (isLumaPlayMeta(meta)) {
      const seeded = seedLumaPlaySnapshot(appid, meta, initialFlag, opts);
      if (
        !seeded &&
        typeof getCachedSnapshot === "function" &&
        !lastSnapshot.has(snapKey)
      ) {
        const cached = getCachedSnapshot(
          meta?.name || appid,
          meta?.platform || null,
          {
            savePath: meta?.save_path || null,
            appid,
          },
        );
        if (cached && typeof cached === "object") {
          lastSnapshot.set(snapKey, cached);
        }
      }
      return;
    }

    let orderedCandidates = isPs4Meta(meta)
      ? [
          ...candidates.filter((fp) => isPs4ProgressXmlPath(fp)),
          ...candidates.filter((fp) => !isPs4ProgressXmlPath(fp)),
        ]
      : candidates;
    if (usesGenericJsonSave(meta) && meta?.save_path) {
      const preferred = resolveSaveFilePath(meta.save_path, meta.appid);
      orderedCandidates = [preferred, ...orderedCandidates.filter((candidate) =>
        normalizePathForMetaMatch(candidate) !== normalizePathForMetaMatch(preferred))];
    }
    const hasPs4ProgressCandidate =
      isPs4Meta(meta) &&
      orderedCandidates.some((fp) => isPs4ProgressXmlPath(fp));

    for (const fp of orderedCandidates) {
      if (!fp || !fs.existsSync(fp)) continue;
      if (usesGenericJsonSave(meta)) {
        if (!readFileStatSyncSafe(fp)?.isFile()) continue;
        if (path.basename(fp).toLowerCase() === "achievements.json" &&
            (!looksLikeSaveJson(readJsonSafe(fp)) || (meta.save_path &&
              normalizePathForMetaMatch(fp) !== normalizePathForMetaMatch(resolveSaveFilePath(meta.save_path, meta.appid))))) continue;
      }
      if (isXeniaMeta(meta) && !isExpectedXeniaGpdFile(meta, appid, fp)) {
        continue;
      }
      try {
        const cacheSavePathForFp =
          isPs4Meta(meta) && isPs4ProgressXmlPath(fp)
            ? fp
            : meta?.save_path || null;
        const snapKey = makeSnapshotKey(meta, appid, {
          filePath: fp,
          savePath: cacheSavePathForFp,
        });
        let snapshot = null;
        let metaPath = fp;
        if (isPs4Meta(meta)) {
          try {
            const s = fs.statSync(fp);
            if (s.isDirectory()) {
              metaPath = path.join(fp, "Xml", "TROP.XML");
            }
          } catch {}
        } else if (isRpcs3Meta(meta)) {
          try {
            const s = fs.statSync(fp);
            if (s.isDirectory()) {
              metaPath = resolveTropusrPathForMeta(meta) || fp;
            }
          } catch {}
        } else if (isGogOfficialMeta(meta)) {
          const targetDb =
            path.basename(fp).toLowerCase() === GAMEPLAY_DB_NAME
              ? fp
              : path.join(fp, GAMEPLAY_DB_NAME);
          if (!fs.existsSync(targetDb)) continue;
          metaPath = targetDb;
        } else if (isUbisoftOfficialMeta(meta)) {
          const targetSpool =
            /\.spool$/i.test(path.basename(fp)) &&
            !fs.statSync(fp).isDirectory()
              ? fp
              : path.join(fp, `${appid}.spool`);
          if (!fs.existsSync(targetSpool)) continue;
          metaPath = targetSpool;
        } else if (isEaOfficialMeta(meta)) {
          const targetLog =
            path.basename(fp).toLowerCase() ===
            EA_VERBOSE_LOG_NAME.toLowerCase()
              ? fp
              : path.join(fp, EA_VERBOSE_LOG_NAME);
          if (!fs.existsSync(targetLog)) continue;
          metaPath = targetLog;
        }
        if (
          isPs4Meta(meta) &&
          hasPs4ProgressCandidate &&
          !isPs4ProgressXmlPath(fp)
        ) {
          const stat = readFileStatSyncSafe(metaPath);
          if (stat) {
            updateCacheMetaEntry(
              getCacheMetaKey(meta, appid, metaPath),
              stat,
              metaPath,
            );
          }
          continue;
        }
        if (bootLikeSeed) {
          loadCacheMetaOnce();
          const relatedMetaPaths = getRelatedCacheMetaSourcePaths(
            metaPath,
            orderedCandidates,
            meta,
          );
          if (relatedMetaPaths.length) {
            const allSourcesUnchanged = relatedMetaPaths.every((sourcePath) => {
              const sourceMetaKey = getCacheMetaKey(meta, appid, sourcePath);
              const stat = readFileStatSyncSafe(sourcePath);
              return cacheMetaStore.matchesStat(
                sourceMetaKey,
                stat,
                getCacheMetaParserRevision(sourcePath),
              );
            });
            if (allSourcesUnchanged) {
              if (!lastSnapshot.has(snapKey)) {
                try {
                  const cached =
                    typeof getCachedSnapshot === "function"
                      ? getCachedSnapshot(
                          meta?.name || appid,
                          meta?.platform || null,
                          {
                            savePath: cacheSavePathForFp,
                            filePath: fp,
                            appid,
                          },
                        )
                      : null;
                  if (cached && typeof cached === "object") {
                    lastSnapshot.set(snapKey, cached);
                  }
                } catch {}
              }
              if (lastSnapshot.has(snapKey)) {
                const configName = meta?.name || appid;
                if (initialFlag) {
                  seededInitialConfigs.add(configName);
                }
                seeded = true;
                break;
              }
            }
          }
        }
        // A changed source must be parsed against the persisted snapshot, not
        // an empty object. Several formats are append-only or omit the original
        // unlock timestamp on later writes, so the cache is the authoritative
        // baseline for fields that are no longer present in the source.
        if (
          bootLikeSeed &&
          !lastSnapshot.has(snapKey) &&
          typeof getCachedSnapshot === "function"
        ) {
          try {
            const cached = getCachedSnapshot(
              meta?.name || appid,
              meta?.platform || null,
              {
                savePath: cacheSavePathForFp,
                filePath: fp,
                appid,
              },
            );
            if (cached && typeof cached === "object") {
              lastSnapshot.set(snapKey, cached);
            }
          } catch {}
        }
        if (isXeniaMeta(meta) && fp.toLowerCase().endsWith(".gpd")) {
          const parsed = parseGpdFile(fp);
          snapshot = buildSnapshotFromGpd(parsed);
        } else if (isRpcs3Meta(meta)) {
          let trophyDir = "";
          try {
            const stat = fs.statSync(fp);
            trophyDir = stat.isDirectory() ? fp : path.dirname(fp);
          } catch {
            trophyDir = path.dirname(fp);
          }
          if (trophyDir) {
            const parsed = parseTrophySetDir(trophyDir);
            snapshot = buildSnapshotFromTrophy(parsed);
          }
        } else if (isSteamOfficialMeta(meta)) {
          try {
            const schemaPath = resolveAchievementsSchemaPath(meta);
            const schemaArr =
              schemaPath && fs.existsSync(schemaPath)
                ? readJsonSafe(schemaPath)
                : null;
            const statsDir = meta.save_path || path.dirname(fp);
            let entries = normalizeAppcacheSchemaEntries(schemaArr);
            const schemaBin =
              statsDir && (meta.appid || appid)
                ? path.join(
                    statsDir,
                    `UserGameStatsSchema_${meta.appid || appid}.bin`,
                  )
                : "";
            entries = enrichSchemaEntriesFromAppcacheSchemaFile(
              entries,
              schemaBin,
            );
            let userBin = fp;
            const base = path.basename(userBin || "").toLowerCase();
            if (!base.startsWith("usergamestats_") || !base.endsWith(".bin")) {
              userBin = pickConfiguredSteamOfficialUserBin(
                statsDir,
                meta.appid || appid,
              );
            }
            if (entries.length && userBin && fs.existsSync(userBin)) {
              const kv = parseSteamKv(fs.readFileSync(userBin));
              const userStats = extractUserStats(kv.data);
              snapshot = buildSnapshotFromAppcache(entries, userStats);
            }
          } catch {}
        } else if (isGogOfficialMeta(meta)) {
          snapshot = loadAchievementsFromSaveFile(
            path.dirname(metaPath),
            lastSnapshot.get(snapKey) || {},
            {
              configMeta: meta,
              fullSchemaPath: resolveAchievementsSchemaPath(meta),
            },
          );
        } else if (isUbisoftOfficialMeta(meta)) {
          snapshot = loadAchievementsFromSaveFile(
            path.dirname(metaPath),
            lastSnapshot.get(snapKey) || {},
            {
              configMeta: meta,
              fullSchemaPath: resolveAchievementsSchemaPath(meta),
            },
          );
        } else if (isEaOfficialMeta(meta)) {
          snapshot = loadAchievementsFromSaveFile(
            path.dirname(metaPath),
            lastSnapshot.get(snapKey) || {},
            {
              configMeta: meta,
              fullSchemaPath: resolveAchievementsSchemaPath(meta),
            },
          );
        } else if (isMarkerPatchConfig(meta)) {
          const parsed = readMarkerPatchSnapshot(
            metaPath,
            lastSnapshot.get(snapKey) || {},
            meta,
          );
          snapshot = parsed.valid ? parsed.snapshot : null;
        } else if (isPs4Meta(meta)) {
          let trophyDir = meta?.save_path || "";
          try {
            const stat = fs.statSync(fp);
            if (stat.isDirectory()) {
              trophyDir = fp;
            } else if (isPs4ProgressXmlPath(fp)) {
              trophyDir = resolvePs4TrophyDirForMeta(meta);
            } else {
              // TROP.XML lives under <trophyDir>/Xml
              trophyDir = path.dirname(path.dirname(fp));
            }
          } catch {
            trophyDir = meta?.save_path || path.dirname(path.dirname(fp));
          }
          if (trophyDir) {
            try {
              if (isPs4ProgressXmlPath(fp)) {
                snapshot = buildSnapshotFromPs4ProgressFile(
                  fp,
                  lastSnapshot.get(snapKey) || {},
                );
              } else {
                const parsed = parsePs4TrophySetDir(trophyDir);
                parsed.appid = String(meta?.appid || parsed.appid || "");
                snapshot = buildSnapshotFromPs4(
                  parsed,
                  lastSnapshot.get(snapKey) || {},
                );
              }
            } catch (err) {
              watcherLogger.warn("ps4:seed:parse-failed", {
                appid,
                config: meta?.name || appid,
                file: fp,
                trophyDir,
                error: err?.message || String(err),
              });
            }
          }
        } else {
          const previousSnapshot = lastSnapshot.get(snapKey) || {};
          snapshot = loadAchievementsFromSaveFile(
            path.dirname(fp),
            previousSnapshot,
            {
              configMeta: meta,
              fullSchemaPath: resolveAchievementsSchemaPath(meta),
            },
          );
          if (snapshot === previousSnapshot) continue;
        }
        if (!snapshot) continue;

        for (const sourcePath of getRelatedCacheMetaSourcePaths(
          metaPath,
          orderedCandidates,
          meta,
        )) {
          const sourceMetaKey = getCacheMetaKey(meta, appid, sourcePath);
          const stat = readFileStatSyncSafe(sourcePath);
          if (stat) updateCacheMetaEntry(sourceMetaKey, stat, sourcePath);
        }

        lastSnapshot.set(snapKey, snapshot);
        const configName = meta?.name || appid;
        if (typeof onSeedCache === "function") {
          try {
            const skipBootSeed = isBootSnapshotIdentical(
              meta,
              appid,
              snapshot,
              {
                bootLike: bootLikeSeed,
                savePath: cacheSavePathForFp,
                filePath: fp,
              },
            );
            if (!skipBootSeed) {
              onSeedCache({
                appid,
                configName,
                platform: meta?.platform || null,
                savePath: cacheSavePathForFp,
                filePath: fp,
                snapshot,
              });
            } else {
              watcherLogger.info("seed:cache-skip-identical", {
                appid,
                config: configName,
                file: metaPath || fp,
                bootMode,
              });
            }
          } catch {}
        }
        if (initialFlag && !suppressInitialNotify) {
          pendingInitialNotify.add(configName);
          seededInitialConfigs.add(configName);
          watcherLogger.info("seed:pending-notify-set", {
            appid,
            config: configName,
            file: metaPath || fp,
            bootMode,
          });
        } else if (initialFlag) {
          seededInitialConfigs.add(configName);
          watcherLogger.info("seed:pending-notify-skip", {
            appid,
            config: configName,
            file: metaPath || fp,
            bootMode,
          });
        }
        seeded = true;
        break;
      } catch {}
    }

    if (!seeded && typeof getCachedSnapshot === "function") {
      const snapKey = makeSnapshotKey(meta, appid);
      const cached = getCachedSnapshot(
        meta?.name || appid,
        meta?.platform || null,
        {
          savePath: meta?.save_path || null,
          appid,
        },
      );
      if (cached && typeof cached === "object") {
        lastSnapshot.set(snapKey, cached);
      }
    }
  }

  function findFf7AchievementMetaForRoot(rootPath) {
    const rootKey = normalizeFf7AchievementPath(rootPath);
    if (!rootKey) return null;
    for (const metas of configIndex.values()) {
      for (const meta of metas || []) {
        if (!isFf7AchievementDatConfig(meta)) continue;
        if (
          normalizeFf7AchievementPath(getFf7AchievementGamePath(meta)) ===
          rootKey
        ) {
          return meta;
        }
      }
    }
    return null;
  }

  function stopFf7AchievementSaveWatcher(meta, reason) {
    if (!meta?.name || !meta?.appid) return false;
    const bucket = appidSaveWatchers.get(String(meta.appid));
    const watcher = bucket instanceof Map ? bucket.get(meta.name) : null;
    if (!watcher) return false;
    try {
      watcher.close();
    } catch {}
    bucket.delete(meta.name);
    if (bucket.size === 0) appidSaveWatchers.delete(String(meta.appid));
    watcherLogger.info("ff7-achievement-dat:unwatch-state", {
      config: meta.name,
      appid: String(meta.appid),
      reason: String(reason || "unavailable"),
    });
    return true;
  }

  function findMarkerPatchMetaForRoot(rootPath) {
    const rootKey = normalizeMarkerPatchPath(rootPath);
    if (!rootKey) return null;
    for (const metas of configIndex.values()) {
      for (const meta of metas || []) {
        if (!isMarkerPatchConfig(meta)) continue;
        if (
          normalizeMarkerPatchPath(getMarkerPatchGamePath(meta)) === rootKey
        ) {
          return meta;
        }
      }
    }
    return null;
  }

  function stopMarkerPatchSaveWatcher(meta, reason) {
    if (!meta?.name || !meta?.appid) return false;
    const bucket = appidSaveWatchers.get(String(meta.appid));
    const watcher = bucket instanceof Map ? bucket.get(meta.name) : null;
    if (!watcher) return false;
    try {
      watcher.close();
    } catch {}
    bucket.delete(meta.name);
    if (bucket.size === 0) appidSaveWatchers.delete(String(meta.appid));
    watcherLogger.info("markerpatch:unwatch-state", {
      config: meta.name,
      appid: String(meta.appid),
      reason: String(reason || "unavailable"),
    });
    return true;
  }

  function findMadnessPatchMetaForRoot(rootPath, detection = null) {
    const rootKeys = new Set();
    const addRootKey = (candidate) => {
      const key = normalizeMadnessPatchPath(candidate);
      if (key) rootKeys.add(key);
    };
    addRootKey(rootPath);
    addRootKey(detection?.root);
    try {
      for (const candidate of getMadnessPatchCandidateRoots(rootPath)) {
        addRootKey(candidate);
      }
    } catch {}
    if (!rootKeys.size) return null;
    for (const metas of configIndex.values()) {
      for (const meta of metas || []) {
        if (!isMadnessPatchConfig(meta)) continue;
        if (
          rootKeys.has(normalizeMadnessPatchPath(getMadnessPatchGamePath(meta)))
        ) {
          return meta;
        }
      }
    }
    return null;
  }

  function stopMadnessPatchSaveWatcher(meta, reason) {
    if (!meta?.name || !meta?.appid) return false;
    const bucket = appidSaveWatchers.get(String(meta.appid));
    const watcher = bucket instanceof Map ? bucket.get(meta.name) : null;
    if (!watcher) return false;
    Promise.resolve(watcher.close()).catch(() => {});
    bucket.delete(meta.name);
    if (bucket.size === 0) appidSaveWatchers.delete(String(meta.appid));
    watcherLogger.info("madnesspatch:unwatch-state", {
      config: meta.name,
      appid: String(meta.appid),
      reason: String(reason || "unavailable"),
    });
    return true;
  }

  function findXLiveLessNessMeta(titleId, rootPath, platform = XLIVELESSNESS_PLATFORM) {
    const targetTitleId = String(titleId || "").trim().toUpperCase();
    const rootKey = normalizeXLiveLessNessPath(rootPath);
    if (!targetTitleId) return null;
    for (const metas of configIndex.values()) {
      for (const meta of metas || []) {
        if (!localGfwl.isLocalGfwlConfig(meta) || meta.platform !== platform) continue;
        if (
          String(meta.xlln_title_id || meta.appid || "").toUpperCase() ===
            targetTitleId &&
          (!rootKey ||
            localGfwl.gamePaths(meta).some(
              (candidate) =>
                normalizeXLiveLessNessPath(candidate) === rootKey,
            ))
        ) {
          return meta;
        }
      }
    }
    return null;
  }

  function stopXLiveLessNessSaveWatcher(meta, reason) {
    if (!meta?.name || !meta?.appid) return false;
    const bucket = appidSaveWatchers.get(String(meta.appid));
    const watcher = bucket instanceof Map ? bucket.get(meta.name) : null;
    if (!watcher) return false;
    Promise.resolve(watcher.close()).catch(() => {});
    bucket.delete(meta.name);
    if (bucket.size === 0) appidSaveWatchers.delete(String(meta.appid));
    watcherLogger.info("xlivelessness:watch-stopped", {
      config: meta.name,
      appid: String(meta.appid),
      reason: String(reason || "unavailable"),
    });
    return true;
  }

  function shouldSkipXLiveLessNessDiscovery(rootPath) {
    if (
      getStrictRootProfile(rootPath) ||
      getSpecializedStrictRootProfile(rootPath) ||
      isShadPs4RuntimePath(rootPath)
    ) {
      return true;
    }
    const parts = splitPathLower(rootPath);
    return (
      parts.includes("rpcs3") ||
      parts.some((part) => part.includes("xenia")) ||
      (parts.includes("steam") && parts.includes("appcache"))
    );
  }

  function getXLiveLessNessOwnedRoots(rootPath, detection) {
    const root = normalizePrefPath(rootPath);
    if (!root || !detection?.detected) return [];
    const owned = new Set();
    const gameRootChildNames = new Set([
      "bin",
      "binaries",
      "engine",
      "game",
      "win32",
      "win64",
    ]);
    for (const game of detection.games || []) {
      const executable = String(game?.primaryExecutable || "").trim();
      if (!executable || !isPathInsideRoot(root, executable)) continue;
      const segments = getRelativeSegmentsFromRoot(root, executable);
      if (
        segments.length <= 1 ||
        gameRootChildNames.has(String(segments[0] || "").toLowerCase())
      ) {
        owned.add(root);
      } else {
        owned.add(normalizePrefPath(path.join(root, segments[0])));
      }
    }
    return Array.from(owned).filter(Boolean);
  }

  function getXLiveLessNessWatchMetadata(rootPath) {
    const root = normalizePrefPath(rootPath);
    const rootKey = normalizeXLiveLessNessPath(root);
    if (!root || !rootKey) {
      return {
        valid: false,
        entries: [],
        ownedRoots: [],
        ownsEntireRoot: false,
      };
    }
    if (xLiveLessNessMetadataFallbackRoots.has(rootKey)) {
      return {
        valid: false,
        entries: [],
        ownedRoots: [],
        ownsEntireRoot: false,
        fallbackReason: "known-executable-validation-failed",
      };
    }

    const entries = [];
    const entryKeys = new Set();
    const addEntry = (entry, meta) => {
      const executablePath = String(
        typeof entry === "string"
          ? entry
          : entry?.path || entry?.executable || "",
      ).trim();
      if (!executablePath || !isPathInsideRoot(root, executablePath)) return;
      const executableKey = normalizeXLiveLessNessPath(executablePath);
      if (!executableKey || entryKeys.has(executableKey)) return;
      const configPath = String(
        (typeof entry === "object" && entry?.title_config_path) ||
          meta?.xls_config_path || meta?.xlln_title_config_path ||
          `${executablePath}.cfg`,
      ).trim();
      const executableDirectory = path.dirname(executablePath);
      const xlivePath = path.join(executableDirectory, "xlive.dll");
      if (
        !fs.existsSync(executablePath) ||
        !fs.existsSync(configPath) ||
        !fs.existsSync(xlivePath)
      ) {
        return;
      }
      entryKeys.add(executableKey);
      entries.push({
        path: executablePath,
        process_name: String(entry?.process_name || "").trim(),
        title_config_path: configPath,
        game_path: String(entry?.game_path || meta?.xls_game_path || meta?.xlln_game_path || "").trim(),
        xlive_path: xlivePath,
        configName: meta?.name || "",
      });
    };

    for (const metas of configIndex.values()) {
      for (const meta of metas || []) {
        if (!localGfwl.isLocalGfwlConfig(meta)) continue;
        const gamePaths = localGfwl.gamePaths(meta);
        const executableEntries = Array.isArray(
          (xliveSteamworks.isConfig(meta) ? meta.xls_detected_executables : meta.xlln_detected_executables),
        )
          ? (xliveSteamworks.isConfig(meta) ? meta.xls_detected_executables : meta.xlln_detected_executables)
          : [];
        const relevant =
          gamePaths.some((candidate) => isPathInsideRoot(root, candidate)) ||
          executableEntries.some((entry) =>
            isPathInsideRoot(root, entry?.path || entry?.executable),
          ) ||
          isPathInsideRoot(root, meta.executable);
        if (!relevant) continue;
        executableEntries.forEach((entry) => addEntry(entry, meta));
        addEntry(
          {
            path: meta.executable,
            title_config_path: meta.xls_config_path || meta.xlln_title_config_path,
            game_path: meta.xls_game_path || meta.xlln_game_path,
          },
          meta,
        );
      }
    }

    const syntheticDetection = {
      detected: entries.length > 0,
      games: entries.map((entry) => ({
        primaryExecutable: entry.path,
        executables: [entry],
      })),
    };
    const ownedRoots = getXLiveLessNessOwnedRoots(
      root,
      syntheticDetection,
    );
    const ownsEntireRoot = ownedRoots.some(
      (candidate) => normalizeXLiveLessNessPath(candidate) === rootKey,
    );
    return {
      valid: entries.length > 0,
      entries,
      ownedRoots,
      ownsEntireRoot,
    };
  }

  function normalizeDiscoveryRelativePath(rootPath, candidatePath) {
    let relative = "";
    try {
      relative = path.relative(rootPath, candidatePath);
    } catch {
      return null;
    }
    if (
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      return null;
    }
    return relative
      .split(/[\\/]+/)
      .filter(Boolean)
      .join("/")
      .toLowerCase();
  }

  function createExactDiscoveryWatchPolicy(rootPath, options = {}) {
    const targetPaths = Array.from(
      new Set(
        (Array.isArray(options.targetPaths) ? options.targetPaths : [])
          .map((candidate) =>
            normalizeDiscoveryRelativePath(rootPath, candidate),
          )
          .filter((candidate) => candidate !== null),
      ),
    );
    const targetSubtrees = Array.from(
      new Set(
        (Array.isArray(options.targetSubtrees)
          ? options.targetSubtrees
          : []
        )
          .map((candidate) =>
            normalizeDiscoveryRelativePath(rootPath, candidate),
          )
          // Never treat the watched root itself as a subtree target. Doing so
          // would silently disable all pruning for a malformed/missing path.
          .filter(Boolean),
      ),
    );
    const allTargetPaths = Array.from(
      new Set([...targetPaths, ...targetSubtrees]),
    );
    const targetDirectories = new Set(
      (Array.isArray(options.targetDirectories)
        ? options.targetDirectories
        : []
      )
        .map((candidate) =>
          normalizeDiscoveryRelativePath(rootPath, candidate),
        )
        .filter((candidate) => candidate !== null),
    );
    const maxSegments = allTargetPaths.reduce(
      (max, candidate) =>
        Math.max(max, candidate ? candidate.split("/").length : 0),
      0,
    );
    const maxSubtreeSegments = targetSubtrees.reduce(
      (max, candidate) =>
        Math.max(max, candidate ? candidate.split("/").length + 1 : 0),
      0,
    );
    const allowXLiveLessNessDirectoryFiles =
      options.allowXLiveLessNessDirectoryFiles === true;

    return {
      mode: String(options.mode || "generic"),
      source: String(options.source || "detected-signature"),
      depth: Math.max(0, Math.min(7, Math.max(maxSegments, maxSubtreeSegments))),
      targetCount: allTargetPaths.length,
      preserveGenericDiscovery: false,
      shouldIgnore(candidatePath) {
        const relative = normalizeDiscoveryRelativePath(rootPath, candidatePath);
        if (relative === null) return true;
        if (!relative) return false;
        for (const target of allTargetPaths) {
          if (relative === target || target.startsWith(`${relative}/`)) {
            return false;
          }
        }
        for (const subtree of targetSubtrees) {
          if (relative.startsWith(`${subtree}/`)) return false;
        }
        if (allowXLiveLessNessDirectoryFiles) {
          const parent = relative.includes("/")
            ? relative.slice(0, relative.lastIndexOf("/"))
            : "";
          const base = relative.slice(relative.lastIndexOf("/") + 1);
          if (
            targetDirectories.has(parent) &&
            (base === "xlive.dll" ||
              base.endsWith(".exe.cfg") ||
              base.endsWith(".exe"))
          ) {
            return false;
          }
        }
        return true;
      },
    };
  }

  function createDedicatedInstallationWatchPolicy(rootPath, entry) {
    if (!entry || normalizePrefPath(entry.root) !== normalizePrefPath(rootPath)) return null;
    const platform = entry.platform;
    if (!["ps3recomp", "pcports", "x360recomp", "ps4recomp", "fh2-achievements"].includes(platform)) return null;
    const installRootField = {
      ps3recomp: "ps3_recomp_install_root", pcports: "pc_port_install_root", x360recomp: "x360_recomp_install_root", ps4recomp: "ps4_recomp_install_root",
    }[platform];
    const metas = Array.from(configIndex.values()).flat().filter((meta) =>
      meta.platform === platform && normalizePrefPath(meta[installRootField]) === normalizePrefPath(rootPath));
    const games = entry.discovery?.games || [];
    const directories = new Set([path.resolve(rootPath)]);
    const targetPaths = new Set();
    const signaturePaths = new Set();
    let ps4TrophyDirectory = "";
    let evacTrophyDirectories = [];
    const addPath = (file, signature = false) => {
      if (typeof file !== "string" || !file || !path.isAbsolute(file) || !isPathInsideRoot(rootPath, file)) return;
      targetPaths.add(file);
      directories.add(path.dirname(file));
      if (signature) signaturePaths.add(normalizePrefPath(file));
    };
    if (recompDiscovery.isEvacRoot(rootPath, { isBlocked: isPathBlocked })) {
      try {
        const locations = require("./ps4-recomp-evac").watchLocations(rootPath, { isBlocked: isPathBlocked });
        for (const file of locations.files) addPath(file, true);
        evacTrophyDirectories = locations.trophyDirectories.filter(folder => isPathInsideRoot(rootPath, folder));
        for (const folder of evacTrophyDirectories) directories.add(folder);
      } catch (error) { watcherLogger.warn("ps4recomp:evac:discovery-pending", { root: rootPath, error: error.message }); }
    }
    if (platform === "fh2-achievements") {
      addPath(path.join(rootPath, "azimuth.exe"), true);
      addPath(path.join(rootPath, "fh2-mods", "Achievements.dll"), true);
      directories.add(path.join(rootPath, "fh2-mods"));
      directories.add(path.join(rootPath, "fh2-mods", "Achievements"));
    } else if (platform === "ps3recomp") {
      for (const game of games) for (const file of game.settingsFiles || []) addPath(file, true);
      for (const meta of metas) for (const file of meta.ps3_recomp_settings_files || []) addPath(file, true);
    } else if (platform === "pcports") {
      if (require("./larp-achievements").isLauncherRoot(rootPath)) {
        for (const name of ["AmericasLauncher.exe", "vodka-launcher.exe", "larp-launcher.exe", "WingVIn.exe", "config.toml", "gui.json", "launcher-config.json", "vodka-portable.txt", "lmb.toml", "bin/version.json", "recomplauncher.json"]) addPath(path.join(rootPath, name), true);
        for (const game of games) for (const file of game.identityFiles || []) addPath(file, true);
      }
      for (const relative of ["Data/Languages", "Mods/Languages", "Data/Achievements"]) {
        directories.add(path.join(rootPath, relative));
      }
      for (const game of games) addPath(path.resolve(rootPath, game.executable), true);
      for (const meta of metas) addPath(meta.executable, true);
    } else if (platform === "ps4recomp") {
      addPath(path.join(rootPath, "run.py"), true);
      let port;
      try { port = ps4Recomp.installation(rootPath, { configs: metas }); } catch (error) {
        watcherLogger.warn("ps4recomp:discovery:pending", { root: rootPath, error: error.message });
      }
      if (port) {
        for (const relative of ps4Recomp.identityFiles(port)) addPath(path.join(rootPath, relative), true);
        if (port.launcher) addPath(path.join(rootPath, port.launcher));
      }
      const trophyDirectory = ps4Recomp.trophyDiscoveryDirectory(rootPath, { configs: metas });
      if (trophyDirectory && isPathInsideRoot(rootPath, trophyDirectory)) {
        ps4TrophyDirectory = trophyDirectory;
        // Only the two-level title/TSV layout is admitted, not game assets.
        addPath(trophyDirectory);
      }
      for (const game of games) for (const file of game.settingsFiles || [game.settingsFile]) addPath(file, true);
      for (const game of games) if (game.executable) addPath(path.resolve(rootPath, game.executable));
      for (const meta of metas) addPath(meta.executable, true);
    } else {
      // Watch metadata/configuration locations, never whole asset trees.
      // Pending saves and new profiles have their own discovery watchers.
      for (const relative of ["game", "base", "patched", "metadata", "game-info"]) {
        directories.add(path.join(rootPath, relative));
      }
      for (const game of games) {
        addPath(game.executable, true);
        addPath(game.xexPath);
        for (const file of [...(game.metadataPaths || []), ...(game.pathConfigFiles || [])]) addPath(file);
        for (const declaration of game.declarations || []) addPath(declaration.file);
      }
      for (const meta of metas) {
        addPath(meta.executable, true);
        addPath(meta.x360_recomp_xex_path);
        for (const file of meta.x360_recomp_metadata_paths || []) addPath(file);
      }
    }
    const relativeDirectories = new Set([...directories].map((directory) =>
      normalizeDiscoveryRelativePath(rootPath, directory)));
    const exact = createExactDiscoveryWatchPolicy(rootPath, {
      mode: `${platform}-installation`, source: "confirmed-installation",
      targetPaths: [...directories, ...targetPaths],
    });
    return {
      ...exact,
      // Root files are depth 0; each explicitly selected directory adds only
      // its relative depth. No recursive subtree is admitted by this policy.
      depth: Math.max(0, ...[...relativeDirectories].map((relative) => relative ? relative.split("/").length : 0),
        ps4TrophyDirectory ? path.relative(rootPath, ps4TrophyDirectory).split(path.sep).length + 1 : 0),
      dedicatedInstallation: true,
      targetDirectories: [...relativeDirectories],
      signaturePaths,
      shouldIgnore(candidatePath, stats) {
        if (evacTrophyDirectories.some(folder => isPathInsideRoot(folder, candidatePath))) {
          if (stats?.isSymbolicLink()) return true;
          if (evacTrophyDirectories.some(folder => normalizePrefPath(folder) === normalizePrefPath(candidatePath))) return false;
          return !evacTrophyDirectories.some(folder => normalizePrefPath(folder) === normalizePrefPath(path.dirname(candidatePath))) ||
            !/^trophy\d{2}\.trp$/i.test(path.basename(candidatePath)) || stats?.isDirectory() === true;
        }
        if (ps4TrophyDirectory && isPathInsideRoot(ps4TrophyDirectory, candidatePath)) {
          const relative = path.relative(ps4TrophyDirectory, candidatePath).split(path.sep).join("/");
          if (stats?.isSymbolicLink()) return true;
          if (!relative) return false;
          if (/^CUSA\d{5}$/.test(relative)) return stats ? !stats.isDirectory() : false;
          return !/^CUSA\d{5}\/trophies\.tsv$/.test(relative) || stats?.isDirectory() === true;
        }
        if (!exact.shouldIgnore(candidatePath)) return false;
        // Only direct files in the selected directories are allowed. A
        // similarly named directory must not enable recursive asset watching.
        if (stats?.isDirectory() || stats?.isSymbolicLink()) return true;
        const parent = normalizeDiscoveryRelativePath(rootPath, path.dirname(candidatePath));
        if (!relativeDirectories.has(parent)) return true;
        const name = path.basename(candidatePath);
        if (platform === "fh2-achievements") {
          return !(parent === "fh2-mods/achievements" && /^User_[a-f0-9]{1,80}\.ini$/i.test(name));
        }
        if (platform === "pcports") {
          return !(parent === "" ? /^(?:portable\.txt|Link['\u2019]?s Awakening DX HD\.exe|LADXHD\.exe)$/i.test(name)
            : /\.(?:lng|png)$/i.test(name));
        }
        if (platform === "ps3recomp" || platform === "ps4recomp") return true; // All required files are exact targets.
        return !(recompDiscovery.isDiscoveryMarker(candidatePath) || /\.cfg$/i.test(name));
      },
    };
  }

  function createRootDiscoveryWatchPolicy(
    rootPath,
    localPatchState,
    xLiveLessNessMetadata,
    fallbackDepth,
    gogTargetEvidence = null,
    dedicatedInstallation = null,
  ) {
    if (gogTargetEvidence?.detected === true) {
      return createExactDiscoveryWatchPolicy(rootPath, {
        mode: "gog-targeted",
        source: gogTargetEvidence.source || "detected-gog-marker",
        targetPaths: gogTargetEvidence.targetPaths,
      });
    }
    if (localPatchState?.type === "markerpatch") {
      const paths = localPatchState.markerPatchDetection?.paths || {};
      return createExactDiscoveryWatchPolicy(rootPath, {
        mode: "markerpatch",
        targetPaths: [
          paths.executable,
          paths.ini,
          paths.achievementsDir,
          paths.imagesDir,
          paths.textDir,
        ],
        targetSubtrees: [paths.imagesDir, paths.textDir],
      });
    }
    if (localPatchState?.type === "madnesspatch") {
      const paths = localPatchState.madnessPatchDetection?.paths || {};
      return createExactDiscoveryWatchPolicy(rootPath, {
        mode: "madnesspatch",
        targetPaths: [
          paths.executable,
          paths.ini,
          paths.proxy,
          paths.achievementsDir,
          paths.imagesDir,
          paths.textDir,
        ],
        targetSubtrees: [paths.imagesDir, paths.textDir],
      });
    }
    if (
      xLiveLessNessMetadata?.valid === true &&
      xLiveLessNessMetadata.ownsEntireRoot === true
    ) {
      const targetDirectories = xLiveLessNessMetadata.entries.map((entry) =>
        path.dirname(entry.path),
      );
      return createExactDiscoveryWatchPolicy(rootPath, {
        mode: "xlivelessness-owned",
        source: "config-metadata",
        targetDirectories,
        targetPaths: xLiveLessNessMetadata.entries.flatMap((entry) => [
          path.dirname(entry.path),
          entry.path,
          entry.title_config_path,
          entry.xlive_path,
        ]),
        allowXLiveLessNessDirectoryFiles: true,
      });
    }
    const dedicatedPolicy = createDedicatedInstallationWatchPolicy(rootPath, dedicatedInstallation);
    if (dedicatedPolicy) return dedicatedPolicy;
    const trophyDiscoveryPolicy = createTrophyDiscoveryWatchPolicy(rootPath, {
      fallbackDepth,
      metas: Array.from(configIndex.values()).flatMap((metas) => metas || []),
    });
    if (trophyDiscoveryPolicy) return trophyDiscoveryPolicy;
    return {
      mode:
        xLiveLessNessMetadata?.valid === true
          ? "xlivelessness-mixed"
          : "generic",
      source:
        xLiveLessNessMetadata?.valid === true
          ? "config-metadata"
          : "generic-root",
      depth: fallbackDepth,
      targetCount: 0,
      preserveGenericDiscovery: true,
      shouldIgnore: () => false,
    };
  }

  function createDedicatedDiscoveryScope() {
    const entries = [];
    const probes = new Map();
    const configs = Array.from(configIndex.values()).flat();
    const probe = async (directory) => {
      const owned = entries.find((entry) => isPathInsideRoot(entry.root, directory));
      if (owned) return owned;
      const key = normalizeRoot(directory);
      if (probes.has(key)) return probes.get(key);
      const pending = (async () => {
        if (isPathBlocked(directory) || fs.lstatSync(directory).isSymbolicLink()) return null;
        // Explicit XLiveLessNess evidence keeps mixed installations on their
        // existing path. A different platform must not claim that entire root.
        if (getXLiveLessNessWatchMetadata(directory).valid) return null;
        if (fh2Achievements.installation(directory, { isBlocked: isPathBlocked })) {
          const entry = { platform: "fh2-achievements", root: directory,
            discovery: { games: fh2Achievements.gamesAt(directory, { isBlocked: isPathBlocked }), roots: [directory], errors: [], truncated: false } };
          entries.push(entry); return entry;
        }
        const names = new Set(recompDiscovery.filesAt(directory).filter((entry) => entry.isFile()).map((entry) => entry.name.toLowerCase()));
        if (names.has("xlive.dll") && [...names].some((name) => name.endsWith(".exe.cfg"))) return null;
        const sourceContract = require("./recomp-source-contract").read(directory, { isBlocked: isPathBlocked });
        if (sourceContract.owned && !sourceContract.contexts.length) {
          const entry = { platform: sourceContract.platform || "recomp-source", root: directory, declaredSource: true,
            discovery: { games: [], errors: sourceContract.errors, truncated: false } };
          entries.push(entry); return entry;
        }
        // EVAC contains independent Xbox and PS4 games. Keep one collection
        // discovery boundary, without assigning all of its children to PS4.
        if (recompDiscovery.isEvacRoot(directory, { isBlocked: isPathBlocked })) {
          const discovery = await recompProgressDiscovery.discover(directory,
            configs.filter(meta => meta.platform === "x360recomp"), [...getBlockedFoldersSet()], false);
          const entry = { platform: "x360recomp", evacMixed: true, root: directory, discovery };
          entries.push(entry); return entry;
        }
        // A declared collection may mix backends. Its first detected game
        // must not claim the entire parent for just one platform.
        if (require("./recomp-launcher-installation").read(directory, { isBlocked: isPathBlocked }).collection) return null;
        let ps4Port, ps4Error;
        try {
          ps4Port = ps4Recomp.installation(directory, { configs, isBlocked: isPathBlocked });
          if (ps4Port) {
            await ps4Recomp.prepareInstallation(directory, { configs, isBlocked: isPathBlocked });
            ps4Port = ps4Recomp.installation(directory, { configs, isBlocked: isPathBlocked });
          }
        } catch (error) { ps4Error = error; }
        if (ps4Port || ps4Error) {
          let ps4Games = [], errors = [];
          try {
            if (ps4Error) throw ps4Error;
            ps4Games = ps4Recomp.detectGames(directory, { isBlocked: isPathBlocked, configs });
          }
          catch (error) { errors.push({ root: directory, error: error.message }); }
          const entry = { platform: "ps4recomp", root: directory, discovery: { games: ps4Games, errors: [], truncated: false } };
          entry.discovery.errors = errors;
          entries.push(entry); return entry;
        }
        const knownPs3 = !rescanInProgress.value ? configs.filter((meta) => meta.platform === "ps3recomp" &&
          ps3Recomp.samePath(meta.ps3_recomp_install_root, directory) && ps3Recomp.validSchema(meta)) : [];
        const ps3Games = knownPs3.length ? knownPs3.map(ps3Recomp.gameFromConfig) : ps3Recomp.detectGames(directory, { isBlocked: isPathBlocked });
        if (ps3Games.length) {
          const entry = { platform: "ps3recomp", root: directory,
            discovery: { games: ps3Games, errors: [], truncated: false } };
          entries.push(entry); return entry;
        }
        if (require("./larp-achievements").isLauncherRoot(directory)) {
          const discovery = { games: [], errors: [], roots: [directory], truncated: false };
          try {
            const found = require("./larp-achievements").discoverGames(directory, { isBlocked: isPathBlocked });
            discovery.games.push(...found.games); discovery.errors.push(...found.errors);
          }
          catch (error) { discovery.errors.push({ root: directory, code: String(error.code || "").startsWith("LARP_") ? error.code : "LARP_SETUP_PENDING", error: error.message }); }
          const entry = { platform: "pcports", root: directory, discovery };
          entries.push(entry); return entry;
        }
        const pcGame = pcPorts.detectGame(directory, { isBlocked: isPathBlocked });
        if (pcGame) {
          const entry = { platform: "pcports", root: pcGame.installRoot,
            discovery: { games: [pcGame], errors: [], truncated: false } };
          entries.push(entry);
          return entry;
        }
        const known = configs.find((meta) => meta.platform === "x360recomp" &&
          x360Recomp.samePath(meta.x360_recomp_install_root, directory) &&
          recompDiscovery.validateKnownInstallation(meta, { isBlocked: isPathBlocked }));
        if (known) {
          const entry = { platform: "x360recomp", root: directory, discovery: null };
          entries.push(entry);
          return entry;
        }
        if (!recompDiscovery.hasInstallationHint(directory, { isBlocked: isPathBlocked })) return null;
        const discovery = await recompProgressDiscovery.discover(directory,
          configs.filter((meta) => meta.platform === "x360recomp"), [...getBlockedFoldersSet()], false);
        // Only a confirmed installation owns its subtree, never a save-only
        // source or the parent library that happens to contain it.
        const games = discovery.games.filter((game) => !game.sourceOnly &&
          recompDiscovery.inside(directory, game.installRoot) && (game.installationConfirmed || game.executable || game.manifest));
        for (const root of new Set(games.map((game) => game.installRoot))) {
          entries.push({ platform: "x360recomp", root,
            discovery: { ...discovery, games: games.filter((game) => x360Recomp.samePath(game.installRoot, root)) } });
        }
        if (sourceContract.owned && !entries.some(entry => isPathInsideRoot(entry.root, directory))) {
          entries.push({ platform: sourceContract.platform, root: directory, declaredSource: true,
            discovery: { games: [], errors: [{ root: directory, error: "Declared port source is waiting for a supported native identity" }], truncated: false } });
        }
        return entries.find((entry) => isPathInsideRoot(entry.root, directory)) || null;
      })().catch((error) => {
        if (error.code !== "ENOENT") watcherLogger.warn("local-patch:dedicated-root-check-failed", { root: directory, error: error.message });
        return null; // An inconclusive check never suppresses generic discovery.
      });
      probes.set(key, pending);
      return pending;
    };
    return { entries, probe };
  }

  async function detectLocalPatchRootState(rootPath, options = {}) {
    const startedAt = Date.now();
    const madnessStartedAt = Date.now();
    const madnessPatchDetection = detectMadnessPatchRoot(rootPath);
    const madnessDetectionMs = Date.now() - madnessStartedAt;
    const markerStartedAt = Date.now();
    const markerPatchDetection = detectMarkerPatchRoot(rootPath);
    const markerDetectionMs = Date.now() - markerStartedAt;
    const gogTargetEvidence = Object.prototype.hasOwnProperty.call(
      options,
      "gogTargetEvidence",
    )
      ? options.gogTargetEvidence
      : await detectGogTargetedRoot(rootPath);
    const skipXLiveLessNessForRoot =
      gogTargetEvidence?.detected === true ||
      shouldSkipXLiveLessNessDiscovery(rootPath);
    const excludedRootProfile =
      getStrictRootProfile(rootPath) ||
      getSpecializedStrictRootProfile(rootPath);
    const detectedDedicatedPatch =
      madnessPatchDetection.detected === true ||
      markerPatchDetection.detected === true;
    // A complete dedicated-patch signature already owns this root and
    // scanRootOnce() will stop after its dedicated handler. Avoid traversing
    // the same game tree for XLiveLessNess during normal discovery. Forced
    // refreshes (manual rescan/signature changes) intentionally retain the
    // broad XLiveLessNess check so mixed or newly changed roots can recover.
    const skipXLiveLessNessForDedicatedPatch =
      detectedDedicatedPatch &&
      options.forceXLiveLessNessRefresh !== true;
    const dedicatedScope = options.dedicatedDiscoveryScope || createDedicatedDiscoveryScope();
    const dedicatedIdentificationStartedAt = Date.now();
    const dedicatedRoot = !skipXLiveLessNessForRoot && !skipXLiveLessNessForDedicatedPatch
      ? await dedicatedScope.probe(rootPath) : null;
    const dedicatedIdentificationMs = Date.now() - dedicatedIdentificationStartedAt;
    const skipXLiveLessNess =
      skipXLiveLessNessForRoot || skipXLiveLessNessForDedicatedPatch || !!dedicatedRoot;
    const xLiveLessNessStartedAt = Date.now();
    let xLiveLessNessFastPathAttempted = false;
    let xLiveLessNessFastPathFallback = false;
    let xLiveLessNessDetection = null;
    if (skipXLiveLessNess) {
      xLiveLessNessDetection = {
        detected: false,
        partial: false,
        root: normalizePrefPath(rootPath),
        games: [],
        skipped: true,
      };
    } else {
      const knownExecutables = Array.isArray(
        options.xLiveLessNessKnownExecutables,
      )
        ? options.xLiveLessNessKnownExecutables
        : [];
      if (
        knownExecutables.length > 0 &&
        options.forceXLiveLessNessRefresh !== true
      ) {
        xLiveLessNessFastPathAttempted = true;
        xLiveLessNessDetection =
          await detectXLiveLessNessKnownExecutablesAsync(
            rootPath,
            knownExecutables,
          );
        if (!xLiveLessNessDetection?.detected) {
          xLiveLessNessFastPathFallback = true;
          xLiveLessNessDetection = null;
        }
      }
      if (!xLiveLessNessDetection) {
        xLiveLessNessDetection = await detectXLiveLessNessRootAsync(rootPath, {
          forceRefresh: options.forceXLiveLessNessRefresh === true,
          discoveryScope: "dedicated-installations-v1",
          shouldSkipDirectory: async (directory) => !!(await dedicatedScope.probe(directory)),
        });
      }
    }
    const xLiveLessNessWallMs = Date.now() - xLiveLessNessStartedAt;
    const xLiveLessNessStorageRoot =
      skipXLiveLessNess || xLiveLessNessDetection.partial
        ? ""
        : findXLiveLessNessStorageRoot(rootPath);
    const xLiveLessNessOwnedRoots = getXLiveLessNessOwnedRoots(
      rootPath,
      xLiveLessNessDetection,
    );
    const type =
      xLiveLessNessDetection.detected || xLiveLessNessStorageRoot
      ? XLIVELESSNESS_PLATFORM
      : madnessPatchDetection.detected
        ? "madnesspatch"
        : markerPatchDetection.detected
          ? "markerpatch"
          : "";
    const durationMs = Date.now() - startedAt;
    if (
      bootMode ||
      durationMs >= 250 ||
      options.forceXLiveLessNessRefresh === true ||
      !!type
    ) {
      watcherLogger.info("local-patch:detect-timing", {
        root: normalizePrefPath(rootPath),
        durationMs,
        madnessDetectionMs,
        markerDetectionMs,
        dedicatedIdentificationMs,
        xlivelessnessWallMs: xLiveLessNessWallMs,
        xlivelessnessScanMs:
          Number(xLiveLessNessDetection?.scanDurationMs) || 0,
        xlivelessnessScannedDirectories:
          Number(xLiveLessNessDetection?.scannedDirectories) || 0,
        xlivelessnessDetected: xLiveLessNessDetection?.detected === true,
        xlivelessnessPartial: xLiveLessNessDetection?.partial === true,
        xlivelessnessSkipped: skipXLiveLessNess,
        xlivelessnessFastPathAttempted: xLiveLessNessFastPathAttempted,
        xlivelessnessFastPathUsed:
          xLiveLessNessDetection?.fastPath === true,
        xlivelessnessFastPathFallback: xLiveLessNessFastPathFallback,
        xlivelessnessExcludedRootProfile: excludedRootProfile?.key || null,
        xlivelessnessSkipReason: skipXLiveLessNessForRoot
          ? gogTargetEvidence?.detected === true
            ? "gog-targeted"
            : "excluded-root"
          : skipXLiveLessNessForDedicatedPatch
            ? madnessPatchDetection.detected === true
              ? "madnesspatch-detected"
              : "markerpatch-detected"
            : dedicatedRoot ? `dedicated-${dedicatedRoot.platform}` : null,
        xlivelessnessExcludedInstallations: dedicatedScope.entries.map(({ platform, root }) => ({ platform, root })),
        detectedType: type || null,
        forceRefresh: options.forceXLiveLessNessRefresh === true,
        bootMode,
      });
    }
    const rootKey = normalizeXLiveLessNessPath(rootPath);
    if (xLiveLessNessFastPathFallback && rootKey) {
      xLiveLessNessMetadataFallbackRoots.add(rootKey);
    } else if (xLiveLessNessDetection?.fastPath === true && rootKey) {
      xLiveLessNessMetadataFallbackRoots.delete(rootKey);
    }
    return {
      type,
      active: !!type,
      madnessPatchDetection,
      markerPatchDetection,
      xLiveLessNessDetection,
      xLiveLessNessStorageRoot,
      xLiveLessNessOwnedRoots,
      dedicatedGameDiscoveries: dedicatedScope.entries,
    };
  }

  function createPendingLocalPatchRootState(
    rootPath,
    xLiveLessNessMetadata = null,
  ) {
    const madnessPatchDetection = detectMadnessPatchRoot(rootPath);
    const markerPatchDetection = detectMarkerPatchRoot(rootPath);
    const type = madnessPatchDetection.detected
      ? "madnesspatch"
      : markerPatchDetection.detected
        ? "markerpatch"
        : xLiveLessNessMetadata?.valid === true &&
            xLiveLessNessMetadata.ownsEntireRoot === true
          ? XLIVELESSNESS_PLATFORM
          : "";
    return {
      type,
      active: !!type,
      madnessPatchDetection,
      markerPatchDetection,
      xLiveLessNessDetection: {
        detected: false,
        partial: false,
        root: normalizePrefPath(rootPath),
        games: [],
        pending: true,
      },
      xLiveLessNessStorageRoot: "",
      xLiveLessNessOwnedRoots:
        type === XLIVELESSNESS_PLATFORM
          ? xLiveLessNessMetadata.ownedRoots || []
          : [],
    };
  }

  function isLocalPatchSignatureEvent(rootPath, eventPath) {
    if (!rootPath || !eventPath) return false;
    let relative = "";
    try {
      relative = path.relative(rootPath, eventPath);
    } catch {
      return false;
    }
    if (
      !relative ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      return false;
    }
    const normalized = relative
      .split(/[\\/]+/)
      .join("/")
      .toLowerCase();
    if (
      normalized === "xlive_steamworks.json" ||
      normalized.endsWith("/xlive_steamworks.json") ||
      normalized === "xlive.dll" ||
      normalized.endsWith("/xlive.dll") ||
      normalized.endsWith(".exe.cfg") ||
      normalized === "profile" ||
      normalized === "profile/title" ||
      /^profile\/title\/[0-9a-f]{8}$/i.test(normalized)
    ) {
      return true;
    }
    const markerSignatures = new Set([
      "deadspace2.exe",
      "markerpatch.ini",
      "achievements",
      "achievements/img",
      "achievements/txt",
    ]);
    if (markerSignatures.has(normalized)) return true;

    const madnessCandidatePrefixes = [
      "",
      "binaries/win32",
      "alice2/binaries/win32",
      "game/alice2/binaries/win32",
    ];
    const madnessSignatures = [
      "alicemadnessreturns.exe",
      "madnesspatch.ini",
      "dinput8.dll",
      "achievements",
      "achievements/img",
      "achievements/txt",
    ];
    return madnessCandidatePrefixes.some((prefix) =>
      madnessSignatures.some(
        (signature) =>
          normalized === (prefix ? `${prefix}/${signature}` : signature),
      ),
    );
  }

  function isXLiveLessNessExecutableEvent(localPatchState, eventPath) {
    if (
      localPatchState?.type !== XLIVELESSNESS_PLATFORM ||
      !eventPath ||
      path.extname(eventPath).toLowerCase() !== ".exe"
    ) {
      return false;
    }
    const eventKey = normalizeXLiveLessNessPath(eventPath);
    return (
      !!eventKey &&
      (localPatchState.xLiveLessNessDetection?.games || []).some((game) =>
        (game?.executables || []).some(
          (entry) => normalizeXLiveLessNessPath(entry?.path) === eventKey,
        ),
      )
    );
  }

  async function handleXLiveLessNessRoot(rootPath, opts = {}) {
    const detection =
      opts.xLiveLessNessDetection ||
      (await detectXLiveLessNessRootAsync(rootPath));
    if (!detection.detected) {
      const storageRoot = detection.partial
        ? ""
        : findXLiveLessNessStorageRoot(rootPath);
      if (storageRoot) {
        const storageTask = { appid: "", itemName: "XLiveLessNess" };
        const storageProgress = createGenerationBatchReporter([storageTask], {
          fallbackItemName: "XLiveLessNess",
          defaultDetail: "",
          usePhaseOnlyDetails: true,
          useAggregateProgressOverrides: false,
          deferStartUntilVisible: true,
        });
        storageProgress.start();
        try {
          const linked = [];
          const changed = [];
          let linkFailed = false;
          const rootKey = normalizeXLiveLessNessPath(storageRoot);
          const blacklistState = getBlacklistState();
          for (const metas of configIndex.values()) {
            for (const meta of metas || []) {
              if (!isXLiveLessNessConfig(meta) || !meta?.name) continue;
              if (
                isAppIdBlacklisted(
                  String(meta.appid || meta.xlln_title_id || ""),
                  meta.platform || XLIVELESSNESS_PLATFORM,
                  blacklistState,
                ) ||
                configDeletionGuard.isSuppressed(
                  String(meta.appid || meta.xlln_title_id || ""),
                  {
                    platform: meta.platform || XLIVELESSNESS_PLATFORM,
                    configName: meta.name,
                  },
                )
              ) {
                continue;
              }
              const roots = Array.isArray(meta.xlln_storage_roots)
                ? meta.xlln_storage_roots.slice()
                : [];
              if (
                roots.some(
                  (candidate) =>
                    normalizeXLiveLessNessPath(candidate) === rootKey,
                )
              ) {
                linked.push(meta.name);
                continue;
              }
              roots.push(storageRoot);
              try {
                storageProgress.updateTask(storageTask, 0, {
                  itemName: "XLiveLessNess", phase: "finalizing", detail: "", percent: 15,
                });
                const cfgPath = path.join(configsDir, `${meta.name}.json`);
                const config = JSON.parse(await fsp.readFile(cfgPath, "utf8"));
                config.xlln_storage_roots = roots;
                config.achievement_source = {
                  ...(config.achievement_source || {}),
                  storage_roots: roots,
                };
                await writeJsonAtomic(cfgPath, config, { backup: true });
                linked.push(meta.name);
                changed.push(meta.name);
              } catch (error) {
                linkFailed = true;
                watcherLogger.warn("xlivelessness:storage-root-save-failed", {
                  root: storageRoot,
                  config: meta.name,
                  error: error?.message || String(error),
                });
              }
            }
          }
          if (changed.length) {
            await indexExistingConfigsSync({ forceAsync: true });
            for (const metas of configIndex.values()) {
              for (const meta of metas || []) {
                if (!changed.includes(meta?.name)) continue;
                stopXLiveLessNessSaveWatcher(meta, "storage-root-updated");
                attachWatcherForMeta(meta, {
                  suppressInitialNotify: true,
                  deferInitialSeed: rescanInProgress.value,
                });
              }
            }
            broadcastAll("configs:changed");
          }
          watcherLogger.info("xlivelessness:storage-root-detected", {
            root: storageRoot,
            configs: linked,
          });
          storageProgress.settleTask(storageTask, 0, linkFailed ? { failed: true, reason: "storage-link-failed" }
            : changed.length ? { configUpdated: true } : { reason: "unchanged" });
          storageProgress.finish(linkFailed ? "failed" : "success", "");
          return {
            handled: true,
            available: true,
            storageRoot,
            linkedConfigs: linked,
          };
        } catch (error) {
          storageProgress.finish("failed", "");
          throw error;
        }
      }
      let stale = false;
      for (const metas of configIndex.values()) {
        for (const meta of metas || []) {
          if (!localGfwl.isLocalGfwlConfig(meta)) continue;
          if (
            !localGfwl.gamePaths(meta).some(
              (candidate) =>
                normalizeXLiveLessNessPath(candidate) ===
                normalizeXLiveLessNessPath(rootPath),
            )
          ) {
            continue;
          }
          stale = true;
          let hasAnotherDetectedInstall = false;
          for (const candidate of localGfwl.gamePaths(meta)) {
            if (
              normalizeXLiveLessNessPath(candidate) ===
              normalizeXLiveLessNessPath(rootPath)
            ) {
              continue;
            }
            if ((await detectXLiveLessNessRootAsync(candidate)).detected) {
              hasAnotherDetectedInstall = true;
              break;
            }
          }
          if (!hasAnotherDetectedInstall) {
            stopXLiveLessNessSaveWatcher(meta, "signature-missing");
          }
        }
      }
      if (detection.partial && Array.isArray(detection.rejected)) {
        watcherLogger.warn("xlivelessness:signature-incomplete", {
          root: normalizePrefPath(rootPath),
          rejected: detection.rejected,
          scannedDirectories: detection.scannedDirectories || 0,
          limitReached: detection.limitReached === true,
        });
      }
      return stale
        ? { handled: false, staleLocalPatch: true, available: false }
        : { handled: false };
    }

    const prefs = readPrefsSafe();
    const schemaLanguages = Array.isArray(prefs?.schemaLanguages)
      ? prefs.schemaLanguages.length
        ? prefs.schemaLanguages
        : ["english"]
      : undefined;
    const blacklistState = getBlacklistState();
    const results = [];
    const progressTasks = detection.games.map((game, index) => ({
      appid: String(game.titleId || ""),
      itemName:
        path.basename(String(game.root || "")) ||
        path.basename(String(game.primaryExecutable || ""), ".exe") ||
        String(game.titleId || "XLiveLessNess"),
      __taskIndex: index,
    }));
    const generationProgress = createGenerationBatchReporter(progressTasks, {
      fallbackItemName: "XLiveLessNess",
      defaultDetail: "",
      usePhaseOnlyDetails: true,
      useAggregateProgressOverrides: false,
      deferStartUntilVisible: true,
    });
    let generationFailed = false;
    generationProgress.start();
    try {
      for (
        let gameIndex = 0;
        gameIndex < detection.games.length;
        gameIndex += 1
      ) {
        const game = detection.games[gameIndex];
        const gamePlatform = game.provider || XLIVELESSNESS_PLATFORM;
        const progressTask = progressTasks[gameIndex];
        const generationStartedAt = Date.now();
      if (
        isAppIdBlacklisted(
          game.titleId,
          gamePlatform,
          blacklistState,
        )
      ) {
        const existingMeta = findXLiveLessNessMeta(game.titleId, game.root, gamePlatform);
        if (existingMeta) stopXLiveLessNessSaveWatcher(existingMeta, "blacklisted");
        watcherLogger.info(`${gamePlatform}:skip-blacklisted`, {
          root: detection.root,
          appid: game.titleId,
        });
        results.push({
          appid: game.titleId,
          gameRoot: game.root,
          blacklisted: true,
        });
        generationProgress.updateTask(progressTask, gameIndex, {
          appid: game.titleId,
          itemName: progressTask.itemName,
          phase: "skipped",
          detail: "",
          percent: 100,
        });
        continue;
      }
      if (
        configDeletionGuard.isSuppressed(game.titleId, {
          platform: gamePlatform,
        })
      ) {
        watcherLogger.info(`${gamePlatform}:skip-config-deleting`, {
          root: detection.root,
          appid: game.titleId,
        });
        results.push({
          appid: game.titleId,
          gameRoot: game.root,
          configDeleting: true,
        });
        generationProgress.updateTask(progressTask, gameIndex, {
          appid: game.titleId,
          itemName: progressTask.itemName,
          phase: "skipped",
          detail: "",
          percent: 100,
        });
        continue;
      }
      const finishGeneration = configDeletionGuard.tryStartGeneration(
        game.titleId,
        { platform: gamePlatform },
      );
      if (!finishGeneration) {
        results.push({
          appid: game.titleId,
          gameRoot: game.root,
          configDeleting: true,
        });
        generationProgress.updateTask(progressTask, gameIndex, {
          appid: game.titleId,
          itemName: progressTask.itemName,
          phase: "skipped",
          detail: "",
          percent: 100,
        });
        continue;
      }
      try {
        generationProgress.updateTask(progressTask, gameIndex, {
          appid: game.titleId,
          itemName: progressTask.itemName,
          phase: "preparing",
          detail: "",
          percent: 5,
        });
        const generate = gamePlatform === xliveSteamworks.PLATFORM ? xliveSteamworks.ensureConfig : ensureXLiveLessNessConfig;
        const result = await generate({
          game,
          configsDir,
          bootMode,
          localAppData: process.env.LOCALAPPDATA || "",
          schemaLanguages,
          forceSchemaRefresh: rescanInProgress.value || opts.forceLocalPatchRefresh === true,
          onSchemaRefresh: () => generationProgress.updateTask(progressTask, gameIndex, {
            appid: game.titleId, itemName: progressTask.itemName, phase: "generatingSchema", detail: "", percent: 15,
          }),
        });
        for (const warning of result.metadataWarnings || []) watcherLogger.warn(`${gamePlatform}:metadata-warning`, {
          appid: game.titleId, config: result.name, warning,
        });
        results.push({ ...result, gameRoot: game.root });
        if (result.updated && !result.schemaUpdated) generationProgress.updateTask(progressTask, gameIndex, {
          appid: game.titleId, itemName: result.name || progressTask.itemName, phase: "finalizing", detail: "", percent: 90,
        });
        generationProgress.settleTask(progressTask, gameIndex,
          result.created || result.updated || result.schemaUpdated
            ? { created: result.created, configUpdated: result.updated, schemaUpdated: result.schemaUpdated }
            : { reason: "unchanged" });
        watcherLogger.info(`${gamePlatform}:scan-complete`, {
          root: detection.root,
          appid: game.titleId,
          config: result.name,
          executable: result.config?.executable || null,
          processName: result.config?.process_name || null,
          storageRoots: localGfwl.sourceFor(result.config).storageRoots(result.config),
          activeStateFile: result.activeStateFile || null,
          profiles: new Set(result.stateFiles.map((entry) => entry.profile)).size,
          achievements: result.achievementCount ?? game.spa?.achievements?.length ?? 0,
          scannedDirectories: detection.scannedDirectories || 0,
          scanLimitReached: detection.limitReached === true,
          detectionMs: Number(detection.scanDurationMs) || 0,
          generationMs: Date.now() - generationStartedAt,
          created: result.created,
          updated: result.updated,
          schemaUpdated: result.schemaUpdated,
          unchanged: result.unchanged,
        });
      } catch (error) {
        generationFailed = true;
        generationProgress.updateTask(progressTask, gameIndex, {
          appid: game.titleId,
          itemName: progressTask.itemName,
          phase: "failed",
          detail: "",
          percent: 100,
        });
        watcherLogger.error(`${gamePlatform}:scan-failed`, {
          root: detection.root,
          appid: game.titleId,
          error: error?.message || String(error),
        });
        notifyWarn(
          `${gamePlatform} scan failed for "${detection.root}": ${
            error?.message || String(error)
          }`,
        );
        results.push({ appid: game.titleId, gameRoot: game.root, error });
      } finally {
        finishGeneration();
      }
      }

      await indexExistingConfigsSync({ forceAsync: true });
      const currentBlacklistState = getBlacklistState();
      for (const game of detection.games) {
        const gamePlatform = game.provider || XLIVELESSNESS_PLATFORM;
        const meta = findXLiveLessNessMeta(game.titleId, game.root, gamePlatform);
        if (meta) {
          const generationResult = results.find(
            (result) =>
              String(
                result?.config?.appid || result?.appid || "",
              ).toUpperCase() === String(game.titleId).toUpperCase() &&
              (!result?.config || integrationPlatform(result.config) === gamePlatform) &&
              normalizeXLiveLessNessPath(result?.gameRoot) ===
                normalizeXLiveLessNessPath(game.root),
          );
          const unavailable =
            !generationResult ||
            generationResult.blacklisted === true ||
            generationResult.configDeleting === true ||
            !!generationResult.error ||
            isAppIdBlacklisted(
              game.titleId,
              gamePlatform,
              currentBlacklistState,
            ) ||
            configDeletionGuard.isSuppressed(game.titleId, {
              platform: gamePlatform,
              configName: meta.name,
            });
          if (unavailable) {
            stopXLiveLessNessSaveWatcher(
              meta,
              generationResult?.blacklisted
                ? "blacklisted"
                : generationResult?.configDeleting
                  ? "config-deleting"
                  : generationResult?.error
                    ? "scan-error"
                    : "attach-ineligible",
            );
            continue;
          }
          knownAppIds.add(game.titleId);
          if (generationResult?.updated) {
            stopXLiveLessNessSaveWatcher(meta, "config-updated");
          }
          attachWatcherForMeta(meta, {
            suppressInitialNotify: opts.suppressInitialNotify !== false,
            deferInitialSeed: rescanInProgress.value,
          });
        }
      }
      if (
        results.some(
          (result) => result.created || result.updated || result.schemaUpdated,
        )
      ) {
        await invalidateDashboardSummaryForSchemaResults(
          results,
          "xlivelessness-schema-updated",
        );
        broadcastAll("configs:changed");
        broadcastAll("refresh-achievements-table");
        emitDashboardRefresh({
          mode: "summary",
          reason: "xlivelessness-configs-changed",
        });
      }
      generationProgress.finish(
        generationFailed ? "failed" : "success",
        "",
      );
      return { handled: true, available: true, results };
    } catch (error) {
      generationProgress.finish("failed", "");
      throw error;
    }
  }

  async function handleFf7AchievementDatRoot(rootPath, opts = {}) {
    const detection =
      opts.ff7AchievementDetection || detectFf7AchievementDatRoot(rootPath);
    const existingMeta = findFf7AchievementMetaForRoot(rootPath);
    if (!detection.detected) {
      if (!existingMeta) return { handled: false };
      if (stopFf7AchievementSaveWatcher(existingMeta, "signature-missing")) {
        watcherLogger.warn("ff7-achievement-dat:signature-missing", {
          root: normalizePrefPath(rootPath),
          config: existingMeta.name,
          signals: detection.signals || null,
        });
      }
      return {
        handled: false,
        staleLocalSource: true,
        available: false,
        configName: existingMeta.name,
      };
    }

    const blacklistState = getBlacklistState();
    if (
      isAppIdBlacklisted(
        FF7_ACHIEVEMENT_APP_ID,
        "steam",
        blacklistState,
      )
    ) {
      if (existingMeta) {
        stopFf7AchievementSaveWatcher(existingMeta, "blacklisted");
      }
      watcherLogger.info("ff7-achievement-dat:skip-blacklisted", {
        root: detection.root,
        appid: FF7_ACHIEVEMENT_APP_ID,
      });
      return { handled: true, blacklisted: true };
    }

    if (
      configDeletionGuard.isSuppressed(FF7_ACHIEVEMENT_APP_ID, {
        platform: "steam",
      })
    ) {
      watcherLogger.info("ff7-achievement-dat:skip-config-deleting", {
        root: detection.root,
        appid: FF7_ACHIEVEMENT_APP_ID,
      });
      return { handled: true, configDeleting: true };
    }
    const finishGeneration = configDeletionGuard.tryStartGeneration(
      FF7_ACHIEVEMENT_APP_ID,
      { platform: "steam" },
    );
    if (!finishGeneration) return { handled: true, configDeleting: true };

    const progressTask = {
      appid: FF7_ACHIEVEMENT_APP_ID,
      itemName: FF7_ACHIEVEMENT_CONFIG_NAME,
    };
    const generationProgress = createGenerationBatchReporter([progressTask], {
      fallbackItemName: FF7_ACHIEVEMENT_CONFIG_NAME,
      defaultDetail: "",
      usePhaseOnlyDetails: true,
      useAggregateProgressOverrides: false,
    });
    generationProgress.start();

    try {
      generationProgress.updateTask(progressTask, 0, {
        appid: FF7_ACHIEVEMENT_APP_ID,
        itemName: FF7_ACHIEVEMENT_CONFIG_NAME,
        phase: "generatingSchema",
        detail: "",
        percent: 15,
      });
      const prefs = readPrefsSafe();
      const schemaLanguages = Array.isArray(prefs?.schemaLanguages)
        ? prefs.schemaLanguages.length
          ? prefs.schemaLanguages
          : ["english"]
        : undefined;
      const result = await ensureFf7AchievementDatConfig({
        rootPath: detection.root,
        configsDir,
        generateConfigForAppId,
        schemaLanguages,
      });
      await indexExistingConfigsSync({ forceAsync: true });
      knownAppIds.add(FF7_ACHIEVEMENT_APP_ID);
      const meta = findFf7AchievementMetaForRoot(detection.root);
      if (meta) {
        attachWatcherForMeta(meta, {
          suppressInitialNotify: opts.suppressInitialNotify !== false,
          deferInitialSeed: rescanInProgress.value,
        });
      }
      if (result.created && !result.stateFileExists && onSeedCache) {
        onSeedCache({
          appid: FF7_ACHIEVEMENT_APP_ID,
          configName: result.name,
          platform: "steam",
          savePath: detection.root,
          snapshot: buildEmptyFf7AchievementSnapshot(),
        });
      }
      if (result.created || result.updated || result.schemaUpdated) {
        await invalidateDashboardSummaryForSchemaResults(
          result,
          "ff7-achievement-dat-schema-updated",
        );
        broadcastAll("configs:changed");
        broadcastAll("refresh-achievements-table");
        emitDashboardRefresh({
          mode: "summary",
          reason: "ff7-achievement-dat-config-changed",
        });
      }
      watcherLogger.info("ff7-achievement-dat:scan-complete", {
        root: detection.root,
        config: result.name,
        stateFile: result.stateFile,
        stateFileExists: result.stateFileExists,
        created: result.created,
        updated: result.updated,
        schemaUpdated: result.schemaUpdated,
        unchanged: result.unchanged,
      });
      generationProgress.updateTask(progressTask, 0, {
        appid: FF7_ACHIEVEMENT_APP_ID,
        itemName: result.config?.displayName || result.name,
        phase: "completed",
        detail: "",
        percent: 100,
      });
      generationProgress.finish("success", "");
      return { handled: true, available: true, ...result };
    } catch (error) {
      generationProgress.updateTask(progressTask, 0, {
        appid: FF7_ACHIEVEMENT_APP_ID,
        itemName: FF7_ACHIEVEMENT_CONFIG_NAME,
        phase: "failed",
        detail: "",
        percent: 100,
      });
      generationProgress.finish("failed", "");
      watcherLogger.error("ff7-achievement-dat:scan-failed", {
        root: detection.root || normalizePrefPath(rootPath),
        error: error?.message || String(error),
      });
      notifyWarn(
        `FINAL FANTASY VII achievement.dat scan failed for "${
          detection.root || rootPath
        }": ${error?.message || String(error)}`,
      );
      return { handled: true, available: false, error };
    } finally {
      finishGeneration();
    }
  }

  async function handleMadnessPatchRoot(rootPath, opts = {}) {
    const detection =
      opts.madnessPatchDetection || detectMadnessPatchRoot(rootPath);
    const existingMeta = findMadnessPatchMetaForRoot(rootPath, detection);
    if (!detection.detected) {
      if (!existingMeta) return { handled: false };
      if (stopMadnessPatchSaveWatcher(existingMeta, "signature-missing")) {
        watcherLogger.warn("madnesspatch:signature-missing", {
          root: normalizePrefPath(rootPath),
          config: existingMeta.name,
          signals: detection.signals || null,
        });
      }
      return {
        handled: false,
        staleLocalPatch: true,
        available: false,
        configName: existingMeta.name,
      };
    }

    const blacklistState = getBlacklistState();
    if (
      isAppIdBlacklisted(MADNESSPATCH_APP_ID, "madnesspatch", blacklistState)
    ) {
      if (existingMeta) {
        stopMadnessPatchSaveWatcher(existingMeta, "blacklisted");
      }
      watcherLogger.info("madnesspatch:skip-blacklisted", {
        root: detection.root,
        appid: MADNESSPATCH_APP_ID,
      });
      return { handled: true, blacklisted: true };
    }

    if (
      configDeletionGuard.isSuppressed(MADNESSPATCH_APP_ID, {
        platform: "madnesspatch",
      })
    ) {
      watcherLogger.info("madnesspatch:skip-config-deleting", {
        root: detection.root,
        appid: MADNESSPATCH_APP_ID,
      });
      return { handled: true, configDeleting: true };
    }
    const finishGeneration = configDeletionGuard.tryStartGeneration(
      MADNESSPATCH_APP_ID,
      { platform: "madnesspatch" },
    );
    if (!finishGeneration) return { handled: true, configDeleting: true };
    const progressTask = {
      appid: MADNESSPATCH_APP_ID,
      itemName: MADNESSPATCH_CONFIG_NAME,
    };
    const generationProgress = createGenerationBatchReporter([progressTask], {
      fallbackItemName: MADNESSPATCH_CONFIG_NAME,
      defaultDetail: "",
      usePhaseOnlyDetails: true,
      useAggregateProgressOverrides: false,
    });
    generationProgress.start();

    try {
      generationProgress.updateTask(progressTask, 0, {
        appid: MADNESSPATCH_APP_ID,
        itemName: MADNESSPATCH_CONFIG_NAME,
        phase: "generatingSchema",
        detail: "",
        percent: 15,
      });
      const documentsPath = (() => {
        try {
          return app?.getPath?.("documents") || "";
        } catch {
          return "";
        }
      })();
      const prefs = readPrefsSafe();
      const schemaLanguages = Array.isArray(prefs?.schemaLanguages)
        ? prefs.schemaLanguages.length
          ? prefs.schemaLanguages
          : ["english"]
        : undefined;
      const result = ensureMadnessPatchConfig({
        rootPath: detection.root,
        configsDir,
        documentsPath,
        userProfile: process.env.USERPROFILE || "",
        schemaLanguages,
      });
      await indexExistingConfigsSync();
      knownAppIds.add(MADNESSPATCH_APP_ID);
      const meta = findMadnessPatchMetaForRoot(detection.root, detection);
      if (meta) {
        attachWatcherForMeta(meta, {
          suppressInitialNotify: opts.suppressInitialNotify !== false,
          deferInitialSeed: rescanInProgress.value,
        });
      }
      if (result.created || result.updated || result.schemaUpdated) {
        await invalidateDashboardSummaryForSchemaResults(
          result,
          "madnesspatch-schema-updated",
        );
        broadcastAll("configs:changed");
        broadcastAll("refresh-achievements-table");
        emitDashboardRefresh({
          mode: "summary",
          reason: "madnesspatch-config-changed",
        });
      }
      const stateFiles = listMadnessPatchStateFiles(result.checkpointRoot);
      watcherLogger.info("madnesspatch:scan-complete", {
        root: detection.root,
        config: result.name,
        checkpointRoot: result.checkpointRoot || null,
        achievementCount: result.config.achievement_source.achievement_count,
        checkpointRootExists:
          !!result.checkpointRoot && fs.existsSync(result.checkpointRoot),
        profiles: stateFiles.length,
        created: result.created,
        updated: result.updated,
        schemaUpdated: result.schemaUpdated,
        unchanged: result.unchanged,
      });
      generationProgress.updateTask(progressTask, 0, {
        appid: MADNESSPATCH_APP_ID,
        itemName:
          result.config?.displayName || result.name || MADNESSPATCH_CONFIG_NAME,
        phase: "completed",
        detail: "",
        percent: 100,
      });
      generationProgress.finish("success", "");
      return { handled: true, available: true, ...result };
    } catch (error) {
      generationProgress.updateTask(progressTask, 0, {
        appid: MADNESSPATCH_APP_ID,
        itemName: MADNESSPATCH_CONFIG_NAME,
        phase: "failed",
        detail: "",
        percent: 100,
      });
      generationProgress.finish("failed", "");
      watcherLogger.error("madnesspatch:scan-failed", {
        root: detection.root || normalizePrefPath(rootPath),
        error: error?.message || String(error),
      });
      notifyWarn(
        `MadnessPatch scan failed for "${detection.root || rootPath}": ${
          error?.message || String(error)
        }`,
      );
      return { handled: true, available: false, error };
    } finally {
      finishGeneration();
    }
  }

  async function handleMarkerPatchRoot(rootPath, opts = {}) {
    const detection =
      opts.markerPatchDetection || detectMarkerPatchRoot(rootPath);
    const existingMeta = findMarkerPatchMetaForRoot(rootPath);
    if (!detection.detected) {
      if (!existingMeta) return { handled: false };
      if (stopMarkerPatchSaveWatcher(existingMeta, "signature-missing")) {
        watcherLogger.warn("markerpatch:signature-missing", {
          root: normalizePrefPath(rootPath),
          config: existingMeta.name,
          signals: detection.signals || null,
        });
      }
      return {
        handled: false,
        staleLocalPatch: true,
        available: false,
        configName: existingMeta.name,
      };
    }

    const blacklistState = getBlacklistState();
    if (isAppIdBlacklisted(MARKERPATCH_APP_ID, "markerpatch", blacklistState)) {
      if (existingMeta) stopMarkerPatchSaveWatcher(existingMeta, "blacklisted");
      watcherLogger.info("markerpatch:skip-blacklisted", {
        root: detection.root,
        appid: MARKERPATCH_APP_ID,
      });
      return { handled: true, blacklisted: true };
    }

    if (
      configDeletionGuard.isSuppressed(MARKERPATCH_APP_ID, {
        platform: "markerpatch",
      })
    ) {
      watcherLogger.info("markerpatch:skip-config-deleting", {
        root: detection.root,
        appid: MARKERPATCH_APP_ID,
      });
      return { handled: true, configDeleting: true };
    }
    const finishGeneration = configDeletionGuard.tryStartGeneration(
      MARKERPATCH_APP_ID,
      { platform: "markerpatch" },
    );
    if (!finishGeneration) {
      return { handled: true, configDeleting: true };
    }
    const progressTask = {
      appid: MARKERPATCH_APP_ID,
      itemName: MARKERPATCH_CONFIG_NAME,
    };
    const generationProgress = createGenerationBatchReporter([progressTask], {
      fallbackItemName: MARKERPATCH_CONFIG_NAME,
      defaultDetail: "",
      usePhaseOnlyDetails: true,
      useAggregateProgressOverrides: false,
    });
    generationProgress.start();

    try {
      generationProgress.updateTask(progressTask, 0, {
        appid: MARKERPATCH_APP_ID,
        itemName: MARKERPATCH_CONFIG_NAME,
        phase: "generatingSchema",
        detail: "",
        percent: 15,
      });
      const appData = (() => {
        try {
          return app?.getPath?.("appData") || "";
        } catch {
          return "";
        }
      })();
      const markerPrefs = readPrefsSafe();
      const schemaLanguages = Array.isArray(markerPrefs?.schemaLanguages)
        ? markerPrefs.schemaLanguages.length
          ? markerPrefs.schemaLanguages
          : ["english"]
        : undefined;
      const result = ensureMarkerPatchConfig({
        rootPath: detection.root,
        configsDir,
        localAppData: process.env.LOCALAPPDATA || "",
        appData,
        schemaLanguages,
      });
      await indexExistingConfigsSync();
      knownAppIds.add(MARKERPATCH_APP_ID);
      const meta = findMarkerPatchMetaForRoot(detection.root);
      if (meta) {
        attachWatcherForMeta(meta, {
          suppressInitialNotify: opts.suppressInitialNotify !== false,
          deferInitialSeed: rescanInProgress.value,
        });
      }

      if (result.created || result.updated || result.schemaUpdated) {
        await invalidateDashboardSummaryForSchemaResults(
          result,
          "markerpatch-schema-updated",
        );
        broadcastAll("configs:changed");
        broadcastAll("refresh-achievements-table");
        emitDashboardRefresh({
          mode: "summary",
          reason: "markerpatch-config-changed",
        });
      }
      watcherLogger.info("markerpatch:scan-complete", {
        root: detection.root,
        config: result.name,
        stateFile: result.stateFile || null,
        achievementCount: result.config.achievement_source.achievement_count,
        stateFileExists: !!result.stateFile && fs.existsSync(result.stateFile),
        created: result.created,
        updated: result.updated,
        schemaUpdated: result.schemaUpdated,
        unchanged: result.unchanged,
      });
      generationProgress.updateTask(progressTask, 0, {
        appid: MARKERPATCH_APP_ID,
        itemName:
          result.config?.displayName || result.name || MARKERPATCH_CONFIG_NAME,
        phase: "completed",
        detail: "",
        percent: 100,
      });
      generationProgress.finish("success", "");
      return { handled: true, available: true, ...result };
    } catch (error) {
      generationProgress.updateTask(progressTask, 0, {
        appid: MARKERPATCH_APP_ID,
        itemName: MARKERPATCH_CONFIG_NAME,
        phase: "failed",
        detail: "",
        percent: 100,
      });
      generationProgress.finish("failed", "");
      watcherLogger.error("markerpatch:scan-failed", {
        root: detection.root || normalizePrefPath(rootPath),
        error: error?.message || String(error),
      });
      notifyWarn(
        `MarkerPatch scan failed for "${detection.root || rootPath}": ${
          error?.message || String(error)
        }`,
      );
      return { handled: true, available: false, error };
    } finally {
      finishGeneration();
    }
  }

  function getKytyExcludedInstallations() {
    const fields = { ps4recomp: "ps4_recomp_install_root", x360recomp: "x360_recomp_install_root", pcports: "pc_port_install_root", ps3recomp: "ps3_recomp_install_root" };
    return [...new Set([...configIndex.values()].flat().flatMap((meta) => {
      const source = meta[fields[normalizePlatform(meta.platform)]];
      return typeof source === "string" && path.isAbsolute(source) ? [source] : [];
    }))];
  }

  async function scanKytyRoot(inputRoot, { reuseDiscovery = false, retryGamePaths = null, isRetry = false } = {}) {
    const root = kytyDiscovery.emulatorRootForFolder(inputRoot);
    const key = normalizeRoot(root);
    if (kytyScans.has(key)) return kytyScans.get(key);
    let generationProgress = null;
    let activeProgressTask = null;
    let activeProgressIndex = -1;
    let progressFailed = false;
    const operation = (async () => {
      try {
        const initialState = folderWatchers.get(normalizeRoot(inputRoot));
        clearTimeout(initialState?.pendingTimer);
        if (initialState && !isRetry) initialState.pendingRetryAttempt = 0;
        let retryPaths = retryGamePaths == null ? null : new Set(retryGamePaths.map(normalizeRoot));
        const cancelled = () => initialState?.stopped || isPathBlocked(inputRoot);
        const trophyTitles = await kytyDiscovery.listTrophyTitles(root);
        const saveDataTitles = await kytyDiscovery.listSaveDataTitles(root);
        const titleIds = [...new Set([...trophyTitles, ...saveDataTitles]
          .map((title) => title.toUpperCase()))];
        const settings = kytyDiscovery.readSettings(root);
        const sourceOptions = { excludedRoots: getKytyExcludedInstallations() };
        let settingsStamp = settings.filePath + ":" + JSON.stringify(sourceOptions.excludedRoots.slice().sort());
        try {
          const stat = fs.statSync(settings.filePath);
          settingsStamp += `:${stat.size}:${stat.mtimeMs}`;
        } catch {}
        const cachedDiscovery = kytyGameDiscovery.get(key);
        // A settings/source ownership change applies to every game, even if
        // observed just before its filesystem event reaches the scheduler.
        if (cachedDiscovery && cachedDiscovery.settingsStamp !== settingsStamp) retryPaths = null;
        let discovered = cachedDiscovery?.discovered;
        if (!reuseDiscovery || !discovered || cachedDiscovery.settingsStamp !== settingsStamp ||
            titleIds.some((titleId) => !discovered.games.has(titleId) && !cachedDiscovery.runtimeTitleIds.has(titleId))) {
          discovered = await kytyDiscovery.discoverGames(root, isPathBlocked, sourceOptions);
          // A runtime-only title is not a reason to rediscover the library on
          // every progress event. Metadata/settings events and Rescan still
          // explicitly refresh discovery; a newly seen runtime title does too.
          kytyGameDiscovery.set(key, { discovered, settingsStamp, runtimeTitleIds: new Set(titleIds) });
        }
        if (cancelled()) return { handled: true, platform: "kytyps5", processed: 0 };
        const preservedSources = new Set();
        const metasByPreference = [...configIndex.values()].flat().sort((a, b) =>
          Number(isConfigActive?.(b.name) === true) - Number(isConfigActive?.(a.name) === true) ||
          Number(b.kytyps5_format_version === 2) - Number(a.kytyps5_format_version === 2));
        for (const meta of metasByPreference) {
            if (meta.platform === "kytyps5" && normalizeRoot(meta.kytyps5_emulator_root) === key &&
                meta.kytyps5_game_path && (!retryPaths || retryPaths.has(normalizeRoot(meta.kytyps5_game_path))) &&
                !isPathBlocked(meta.kytyps5_game_path) &&
                kytyDiscovery.isGameSourceActive(root, settings, meta.kytyps5_game_path, sourceOptions)) {
              try {
                const game = kytyTrophy.readGameIdentity(meta.kytyps5_game_path);
                if (!preservedSources.has(game.titleId)) {
                  discovered.games.set(game.titleId, game);
                  preservedSources.add(game.titleId);
                }
              } catch {}
            }
        }
        const changed = [];
        const missingTitles = titleIds.filter((titleId) => !discovered.games.has(titleId));
        let pending = missingTitles.length > 0 || discovered.errors.length > 0 || !settings.valid;
        // Missing metadata waits for source events. Read/generation failures
        // keep a recovery timer, scoped to their sources when settings are valid.
        const retrySources = new Set(discovered.errors.map((error) => error.gamePath));
        const retryDiscovery = !settings.valid || discovered.errors.length > 0;
        if (!settings.valid) watcherLogger.warn("kytyps5:settings:pending", { root, error: settings.error });
        for (const error of discovered.errors) watcherLogger.warn("kytyps5:discovery:pending", error);
        await initialState?.updateGameSources?.(discovered.games, settings);
        const missingKinds = kytyDiscovery.classifyMissingTitles(missingTitles, discovered);
        const missingSignature = JSON.stringify([missingKinds, settings.valid, discovered.errors.length > 0]);
        if (missingTitles.length && initialState?.missingTitles !== missingSignature) {
          const details = { root, settingsPath: discovered.filePath, gameRoots: discovered.gameRoots,
            retry: retryDiscovery ? "scoped-recovery" : "source-events" };
          if (missingKinds.activeIncomplete.length) watcherLogger.warn("kytyps5:discovery:metadata-missing", {
            ...details, titleIds: missingKinds.activeIncomplete, status: "active-installation-incomplete", reason: "trophy-packages-missing" });
          if (missingKinds.unresolvedRuntime.length) {
            const readable = settings.valid && discovered.errors.length === 0;
            watcherLogger[readable ? "info" : "warn"]("kytyps5:discovery:runtime-title-unresolved", {
              ...details, titleIds: missingKinds.unresolvedRuntime,
              status: readable ? "no-active-installation-found" : "discovery-incomplete",
              historicalPossible: readable, sourceErrors: discovered.errors.length });
          }
        }
        const resolvedTitles = (initialState?.missingTitleIds || []).filter(id => discovered.games.has(id));
        if (resolvedTitles.length) watcherLogger.info("kytyps5:discovery:metadata-resolved", { root, titleIds: resolvedTitles });
        if (initialState) { initialState.missingTitles = missingSignature; initialState.missingTitleIds = missingTitles; }
        const games = [...discovered.games.values()].filter((game) =>
          !retryPaths || retryPaths.has(normalizeRoot(game.gamePath)));
        const progressTasks = games.map((game) => ({ appid: game.titleId, itemName: game.title }));
        generationProgress = createGenerationBatchReporter(progressTasks, {
          fallbackItemName: "KytyPS5",
          defaultDetail: "",
          usePhaseOnlyDetails: true,
          useAggregateProgressOverrides: false,
          // Ordinary progress events reuse cached data. Reveal the rail only
          // when generation actually runs, not on every unlock/profile scan.
          deferStartUntilVisible: true,
        });
        generationProgress.start();
        for (const [gameIndex, game] of games.entries()) {
          activeProgressTask = progressTasks[gameIndex];
          activeProgressIndex = gameIndex;
          const settleProgress = (result) => generationProgress.settleTask(activeProgressTask, gameIndex, result);
          if (isPathBlocked(game.gamePath) || !settings.valid) {
            settleProgress({ reason: "unavailable-source" });
            continue;
          }
          let packages = [];
          try { packages = kytyGameSource.listTrophyPackages(game.gamePath); } catch (error) {
            retrySources.add(game.gamePath);
            pending = true;
            progressFailed = true;
            settleProgress({ failed: true, reason: "trophy-packages-unreadable" });
            watcherLogger.warn("kytyps5:discovery:pending", { gamePath: game.gamePath, error: error.message });
            continue;
          }
          const userId = kytyDiscovery.resolveGameUserId(settings, game.gamePath);
          const restoreExistingWatchers = async () => {
            await indexExistingConfigsSync();
            for (const oldMeta of [...configIndex.values()].flat()) {
              if (oldMeta.platform === "kytyps5" &&
                  String(oldMeta.kytyps5_title_id || String(oldMeta.appid).split("-s")[0]) === game.titleId &&
                  normalizeRoot(oldMeta.kytyps5_emulator_root) === key) {
                attachWatcherForMeta(oldMeta, { suppressInitialNotify: true });
                await onKytyConfigChanged?.({ ...oldMeta, configUpdated: true });
              }
            }
          };
          if (cancelled()) {
            progressFailed = true;
            settleProgress({ reason: "cancelled" });
            return { handled: true, platform: "kytyps5", processed: changed.length };
          }
          const appid = game.titleId;
          if (isAppIdBlacklisted(appid, "kytyps5")) {
            settleProgress({ reason: "blacklisted" });
            continue;
          }
          const existing = getConfigMetas(appid).find((meta) => meta.platform === "kytyps5" &&
            normalizeRoot(meta.kytyps5_emulator_root) === key && meta.kytyps5_format_version === 2);
          if (configDeletionGuard.isSuppressed(appid, { platform: "kytyps5", configName: existing?.name })) {
            settleProgress({ reason: "config-deleting" });
            continue;
          }
          try {
            const previousConfigs = findKytyGameConfigs(configsDir, appid, root);
            const savedConfig = previousConfigs.length === 1 ? previousConfigs[0].data : null;
            const watchingMeta = appidSaveWatchers.get(appid)?.get(existing?.name)?.meta;
            const savedTargets = savedConfig ? kytyTrophy.resolveProgressPaths(savedConfig) : [];
            const watchedTargets = watchingMeta ? kytyTrophy.resolveProgressPaths(watchingMeta) : [];
            const watchTargetsUnchanged = !watchingMeta || savedConfig &&
              sameKytyPath(watchingMeta.config_path, savedConfig.config_path) &&
              watchedTargets.length === savedTargets.length &&
              watchedTargets.every((file, index) => sameKytyPath(file, savedTargets[index]));
            if (existing && savedConfig && watchTargetsUnchanged && canReuseKytyConfig(savedConfig, game, {
                emulatorRoot: root, userId, packages, schemaRoot: path.join(configsDir, "schema"),
              })) {
              attachWatcherForMeta({ ...savedConfig, name: existing.name }, { suppressInitialNotify: true });
              watcherLogger.info("kytyps5:config:unchanged", { appid, config: existing.name, userId, bootMode,
                reason: "stored-packages-unchanged", configUpdated: false, schemaUpdated: false });
              settleProgress({ reason: "unchanged" });
              continue;
            }
            // Drain old operations before migration or profile/schema retargeting.
            if (previousConfigs.length) await onKytyConfigChanging?.(previousConfigs);
            for (const entry of previousConfigs) {
              const bucket = appidSaveWatchers.get(String(entry.data.appid));
              const activeWatcher = bucket?.get(entry.name);
              if (activeWatcher) { await activeWatcher.close(); bucket.delete(entry.name); }
            }
            const result = generateConfigFromKytyGame(game.gamePath, configsDir, {
              emulatorRoot: root, userId, packages, bootMode,
              schemaRoot: path.join(configsDir, "schema"),
              isConfigActive, migrateCaches: migrateKytyCaches,
              onGenerationProgress: (progress) => generationProgress.updateTask(progressTasks[gameIndex], gameIndex, progress),
            });
            if (!result || result.skipped) {
              retrySources.add(game.gamePath);
              pending = true;
              settleProgress({ pendingSchema: true });
              await restoreExistingWatchers();
              continue;
            }
            if (result.pending?.length) {
              retrySources.add(game.gamePath);
              pending = true;
            }
            await indexExistingConfigsSync();
            const meta = getConfigMetas(appid).find((candidate) => candidate.name === result.name);
            if (meta) attachWatcherForMeta(meta, { suppressInitialNotify: true });
            if (result.created || result.configUpdated || result.schemaUpdated) await onKytyConfigChanged?.(result);
            // Optional online enrichment runs after local monitoring is restored.
            // A source failure never makes a valid UCP import pending or disables unlocks.
            if (!bootMode && !cancelled()) {
              try {
                const rarity = await refreshKytySchemaRarity(result, {
                  onlyMissing: true, logger: kytySchemaLogger, isCancelled: cancelled,
                });
                if (rarity.updated) {
                  result.schemaUpdated = true;
                  await onKytyConfigChanged?.(result);
                }
              } catch (error) {
                kytySchemaLogger.warn("kytyps5:exophase:failed", { appid, error: error.message });
              }
            }
            if (result.created || result.configUpdated || result.schemaUpdated) changed.push(result);
            settleProgress(result.pending?.length ? { pendingSchema: true } :
              result.created || result.configUpdated || result.schemaUpdated ? result : { reason: "unchanged" });
          } catch (error) {
            retrySources.add(game.gamePath);
            pending = true;
            progressFailed = true;
            settleProgress({ failed: true, reason: "generation-failed" });
            watcherLogger.warn("kytyps5:discovery:pending", {
              titleId: game.titleId, userId, gamePath: game.gamePath, error: error.message,
            });
            // A failed update must not leave the old valid config unmonitored.
            await restoreExistingWatchers();
          }
        }
        if (changed.length) {
          await invalidateDashboardSummaryForSchemaResults(changed, "kytyps5-schema-updated");
          broadcastAll("configs:changed");
          broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "full", reason: "kytyps5-configs" });
        }
        const state = folderWatchers.get(normalizeRoot(inputRoot));
        if (state?.kyty) {
          clearTimeout(state.pendingTimer);
          if ((!settings.valid || retrySources.size) && !state.stopped) {
            const attempt = state.pendingRetryAttempt || 0;
            const delay = Math.min(120000, 15000 * 2 ** Math.min(attempt, 3));
            state.pendingRetryAttempt = attempt + 1;
            state.pendingTimer = setTimeout(() => {
              if (!state.stopped) state.scheduleRescan({
                refreshDiscovery: retryDiscovery, isRetry: true,
                retryGamePaths: settings.valid ? [...retrySources] : null,
              }).catch(() => {});
            }, delay);
            state.pendingTimer.unref?.();
          } else {
            state.pendingRetryAttempt = 0;
          }
        }
        return { handled: true, platform: "kytyps5", processed: changed.length, pending };
      } catch (error) {
        progressFailed = true;
        if (activeProgressTask) generationProgress?.settleTask(activeProgressTask, activeProgressIndex,
          { failed: true, reason: "generation-failed" });
        throw error;
      } finally {
        generationProgress?.finish(progressFailed ? "failed" : "success", "");
      }
    })();
    kytyScans.set(key, operation);
    try { return await operation; } finally { kytyScans.delete(key); }
  }

  async function bindDiscoveredRecompSource({ configName, item, live, since }) {
    const operation = recompBindingQueue.catch(() => {}).then(async () => {
      if (isPathBlocked(item.file) || configDeletionGuard.isSuppressed(item.id, { platform: "x360recomp", configName })) return;
      const current = getConfigMetas(item.id).find((meta) => meta.platform === "x360recomp" && meta.name === configName);
      if (!current || isPathBlocked(current.x360_recomp_install_root)) return;
      if (!getWatchedFolders().some((root) => recompDiscovery.inside(root, current.x360_recomp_install_root))) return;
      if (Object.values(current.x360_recomp_progress || {}).some((entry) => entry.file && x360Recomp.samePath(entry.file, item.file) &&
          (entry.confirmed || entry.source === "observed-state" || entry.source === "existing-state"))) return;
      const bucket = appidSaveWatchers.get(item.id), previous = bucket?.get(configName);
      if (previous) { await previous.close(); bucket.delete(configName); }
      if (configDeletionGuard.isSuppressed(item.id, { platform: "x360recomp", configName })) return;
      const result = bindRecompProgressConfig(configsDir, configName, item);
      await indexExistingConfigsSync({ recompConfigName: configName });
      const meta = getConfigMetas(item.id).find((entry) => entry.name === configName && entry.platform === "x360recomp");
      if (!meta) return;
      // A scan running meanwhile may have attached the placeholder of the config
      // that had no progress file yet. It would keep the real watcher out.
      const attached = appidSaveWatchers.get(item.id), stale = attached?.get(configName);
      if (stale && !x360Recomp.hasConfirmedProgress(stale.meta)) attached.delete(configName);
      attachWatcherForMeta(meta, { suppressInitialNotify: true, recompDiscoveredFile: live && !bootMode ? item.file : null,
        recompNotifySince: live && !bootMode ? since : 0 });
      await onRecompConfigChanged?.(result);
      broadcastAll("configs:changed"); broadcastAll("refresh-achievements-table");
      emitDashboardRefresh({ mode: "summary", reason: "x360recomp-source-confirmed", configName });
      watcherLogger.info("x360recomp:progress:source-confirmed", { config: configName, appid: item.id,
        profile: item.profile, file: item.file, live: live && !bootMode, schemaUpdated: false });
    });
    recompBindingQueue = operation;
    return operation;
  }

  async function scanRecompRoot(rootPath, options = {}) {
    const key = normalizeRoot(rootPath);
    if (recompScans.has(key)) {
      const running = recompScans.get(key);
      if (!options.forceRecompSchema) return running;
      // A manual rebuild must not be absorbed by an automatic progress scan.
      await running.catch(() => {});
      return scanRecompRoot(rootPath, options);
    }
    // Overlapping watched folders can discover the same installation. Serialize
    // the recomp scans so config naming, schema writes and watcher replacement
    // cannot race each other, while other platforms retain their own scheduling.
    const operation = recompScanQueue.catch(() => {}).then(async () => {
      const folderState = folderWatchers.get(key);
      if (folderState?.stopped || !fs.existsSync(rootPath)) return [];
      const knownInstallations = [...configIndex.values()].flat().filter((meta) => meta.platform === "x360recomp" &&
        meta.x360_recomp_install_root && recompDiscovery.inside(rootPath, meta.x360_recomp_install_root));
      for (const meta of knownInstallations) {
        try { attachWatcherForMeta(meta, { suppressInitialNotify: true }); }
        catch (error) { watcherLogger.warn("x360recomp:watch:pending", { config: meta.name, error: error.message }); }
      }
      const established = [...configIndex.values()].flat().filter((meta) => meta.platform === "x360recomp" &&
        x360Recomp.samePath(meta.x360_recomp_install_root, rootPath));
      if (established.length && !options.forceRecompSchema && !established.some(meta => meta.x360_recomp_adapter === "evac") && !recompDiscovery.isEvacRoot(rootPath, { isBlocked: isPathBlocked })) {
        recompSourcesByRoot.set(key, established.map((meta) => meta.x360_recomp_install_root));
        for (const meta of established) {
          recompSourceRoots.add(normalizePrefPath(meta.x360_recomp_install_root));
          const result = updateRecompProgressConfig({ titleId: meta.appid, installRoot: meta.x360_recomp_install_root,
            profiles: meta.x360_recomp_profiles, progress: meta.x360_recomp_progress,
            searchRoots: meta.x360_recomp_discovery_roots || [] }, configsDir, meta.name);
          if (result.configUpdated) {
            const bucket = appidSaveWatchers.get(meta.appid), previous = bucket?.get(meta.name);
            if (previous) { await previous.close(); bucket.delete(meta.name); }
            await indexExistingConfigsSync({ recompConfigName: result.name });
            await onRecompConfigChanged?.(result);
          }
          attachWatcherForMeta(result, { suppressInitialNotify: true });
        }
        return established;
      }
      const excluded = [...getBlockedFoldersSet(), ...(options.excludedScanRoots || []).filter((excluded) =>
        !options.scanScopeRoot || !isPathInsideRoot(excluded, options.scanScopeRoot))];
      const reusable = (options.dedicatedGameDiscoveries || []).filter((entry) => entry.platform === "x360recomp" &&
        entry.discovery && recompDiscovery.inside(rootPath, entry.root) &&
        !excluded.some((blocked) => recompDiscovery.inside(blocked, entry.root)));
      const discovery = await recompProgressDiscovery.discover(rootPath, [...configIndex.values()].flat().filter((meta) => meta.platform === "x360recomp"),
        [...excluded, ...reusable.map((entry) => entry.root)], !options.forceRecompSchema);
      for (const entry of reusable) {
        discovery.games.push(...entry.discovery.games);
        discovery.errors.push(...entry.discovery.errors);
        discovery.truncated ||= entry.discovery.truncated;
      }
      if (folderState?.stopped || !fs.existsSync(rootPath) || isPathBlocked(rootPath)) return [];
      if (discovery.truncated) watcherLogger.warn("x360recomp:discovery:bounded", { root: rootPath });
      for (const error of discovery.errors) watcherLogger.warn("x360recomp:discovery:pending", error);
      // Save-only files in Documents belong to an imported installation. They
      // must not create another config, even if Documents is a generic root.
      discovery.games = discovery.games.filter((game) => !game.sourceOnly && recompDiscovery.inside(rootPath, game.installRoot));
      if (!discovery.truncated) {
        recompSourcesByRoot.set(key, [...knownInstallations.map((meta) => meta.x360_recomp_install_root),
          ...discovery.games.flatMap((game) => [game.installRoot, ...Object.values(game.profiles)])]);
        recompSourceRoots.clear();
        for (const sources of recompSourcesByRoot.values()) for (const source of sources) recompSourceRoots.add(normalizePrefPath(source));
      }
      const tasks = discovery.games.filter((game) => !isRecompGameBlacklisted(game, "x360recomp"));
      if (!tasks.length) return discovery.games;
      const progress = createGenerationBatchReporter(tasks, { rootLabel: path.basename(rootPath),
        fallbackItemName: "Xbox 360 Recomp", deferStartUntilVisible: true });
      const changed = [];
      let failed = false;
      progress.start();
      try {
        for (const [index, game] of tasks.entries()) {
          recompSourceRoots.add(normalizePrefPath(game.installRoot));
          for (const userRoot of Object.values(game.profiles)) recompSourceRoots.add(normalizePrefPath(userRoot));
          const existing = getConfigMetas(game.titleId).find((meta) => meta.platform === "x360recomp" &&
            x360Recomp.samePath(meta.x360_recomp_install_root, game.installRoot));
          if (configDeletionGuard.isSuppressed(game.titleId, { platform: "x360recomp", configName: existing?.name })) {
            progress.settleTask(game, index, { reason: "config-deleting" }); continue;
          }
          try {
            const identity = `${normalizePrefPath(game.installRoot)}::${game.titleId}`;
            // Existing schemas are owned by the initial import and manual Rescan.
            // Runtime settings and new player profiles only update monitoring.
            const fingerprint = JSON.stringify([game.profiles, game.progress, game.searchRoots]);
            if (existing && !options.forceRecompSchema && !fs.existsSync(path.join(existing.config_path, "achievements.json"))) {
              if (recompFingerprints.get(identity) !== "missing-schema") watcherLogger.warn("x360recomp:schema:manual-rescan-required", {
                appid: game.titleId, config: existing.name, reason: "missing-schema" });
              recompFingerprints.set(identity, "missing-schema");
              progress.settleTask(game, index, { reason: "manual-rescan-required" }); continue;
            }
            const result = existing && !options.forceRecompSchema && !(["cogbox", "evac"].includes(game.adapter) && existing.x360_recomp_adapter !== game.adapter)
              ? updateRecompProgressConfig(game, configsDir, existing.name)
              : await generateRecompConfig(game, configsDir, {
                forceXexRefresh: options.forceRecompSchema === true,
                bootMode,
                isCancelled: () => folderState?.stopped || !fs.existsSync(rootPath) || isPathBlocked(rootPath) || isPathBlocked(game.installRoot) ||
                  configDeletionGuard.isSuppressed(game.titleId, { platform: "x360recomp", configName: existing?.name }),
                onProgress: (update) => progress.updateTask(game, index, update),
              });
            let recompNotifySince = 0;
            if (result.configUpdated || result.schemaUpdated || result.created) {
              const bucket = appidSaveWatchers.get(game.titleId), entry = bucket?.get(result.name);
              if (entry) {
                await entry.close(); bucket.delete(result.name);
                const oldPath = x360Recomp.progressPath(entry.meta);
                const nextPath = x360Recomp.progressPath(result);
                if (!bootMode && nextPath && x360Recomp.cacheScope(entry.meta) === x360Recomp.cacheScope(result) &&
                    !x360Recomp.samePath(oldPath, nextPath) && (!oldPath || !fs.existsSync(oldPath))) recompNotifySince = entry.observeSince || 0;
              }
              changed.push(result);
            }
            if (result.configUpdated || result.created || result.schemaUpdated) await indexExistingConfigsSync({ recompConfigName: result.name });
            const meta = getConfigMetas(game.titleId).find((entry) => entry.name === result.name);
            if (meta) attachWatcherForMeta(meta, { suppressInitialNotify: true, recompNotifySince });
            if (result.progressOnly && (result.configUpdated || recompFingerprints.get(identity) !== fingerprint)) {
              watcherLogger.info(result.configUpdated ? "x360recomp:progress:updated" : "x360recomp:config:unchanged", {
                appid: game.titleId, config: result.name, bootMode, reason: "manual-schema-policy",
                profile: result.x360_recomp_profile, file: result.save_path || null,
                configUpdated: result.configUpdated, schemaUpdated: false });
            }
            recompFingerprints.set(identity, fingerprint);
            const optional = (result.pending || []).filter((entry) => ["catalog", "catalog-supplement", "icons"].includes(entry.source));
            if (optional.length) {
              watcherLogger.info("x360recomp:optional:manual-rescan-required", { appid: game.titleId, sources: optional.map((entry) => entry.source) });
            }
            if (result.created || result.configUpdated || result.schemaUpdated) await onRecompConfigChanged?.(result);
            progress.settleTask(game, index, result.progressPending ? result :
              result.created || result.configUpdated || result.schemaUpdated ? result : { reason: "unchanged" });
          } catch (error) {
            failed = true;
            watcherLogger.warn("x360recomp:generate:pending", { appid: game.titleId, root: game.installRoot, error: error.message });
            progress.settleTask(game, index, { failed: true, reason: error.message });
          }
        }
        if (changed.length) {
          await invalidateDashboardSummaryForSchemaResults(changed, "x360recomp-schema-updated");
          broadcastAll("configs:changed"); broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "full", reason: "x360recomp-configs" });
        }
      } finally { progress.finish(failed ? "failed" : "success", failed ? "Recomp metadata is pending" : ""); }
      return discovery.games;
    });
    recompScanQueue = operation;
    recompScans.set(key, operation);
    try { return await operation; } finally { recompScans.delete(key); }
  }

  async function scanPs4RecompRoot(rootPath, options = {}) {
    const key = normalizeRoot(rootPath);
    if (ps4RecompScans.has(key)) return ps4RecompScans.get(key);
    const operation = ps4RecompScanQueue.catch(() => {}).then(async () => {
      const folderState = folderWatchers.get(key);
      const isBlocked = (candidate) => isPathBlocked(candidate) || (options.excludedScanRoots || []).some((excluded) =>
        (!options.scanScopeRoot || !isPathInsideRoot(excluded, options.scanScopeRoot)) && isPathInsideRoot(excluded, candidate));
      if (folderState?.stopped || !fs.existsSync(rootPath) || isBlocked(rootPath)) return;
      if (options.sourceRefresh && !getWatchedFolders().some((root) => ps4Recomp.inside(root, rootPath))) return;
      // Reuse the shared early discovery rather than traversing every generic
      // Steam/GOG save tree again for a platform that has no launcher there.
      const knownRoots = [...new Set([
        rootPath,
        ...(options.ps4NewInstall ? [options.ps4NewInstall] : []),
        ...(options.dedicatedGameDiscoveries || []).filter((entry) => entry.platform === "ps4recomp" || entry.evacMixed).map((entry) => entry.root),
        ...Array.from(configIndex.values()).flat().filter((meta) => meta.platform === "ps4recomp" &&
          ps4Recomp.inside(rootPath, meta.ps4_recomp_install_root)).map((meta) => meta.ps4_recomp_install_root),
      ])];
      const existingPs4Configs = Array.from(configIndex.values()).flat().filter((meta) => meta.platform === "ps4recomp");
      for (const candidate of knownRoots) if (!isBlocked(candidate) && fs.existsSync(candidate)) {
        await ps4Recomp.prepareInstallation(candidate, { configs: existingPs4Configs, isBlocked,
          force: rescanInProgress.value && !options.sourceRefresh });
      }
      const discovery = rescanInProgress.value
        ? await ps4Recomp.discoverGames(rootPath, { isBlocked, configs: existingPs4Configs }) : { games: [], errors: [], truncated: false };
      const ownedRoots = knownRoots.filter((candidate) => {
        if (isBlocked(candidate)) return false;
        try { return !!ps4Recomp.installation(candidate, { configs: existingPs4Configs }); }
        catch { return true; } // A recognised runtime with invalid settings stays scoped to PS4 Recomp.
      });
      if (!rescanInProgress.value) for (const candidate of knownRoots) {
        if (isBlocked(candidate) || !fs.existsSync(candidate)) continue;
        try { discovery.games.push(...ps4Recomp.detectGames(candidate, { isBlocked, configs: existingPs4Configs, onError: error => discovery.errors.push(error) })); }
        catch (error) { discovery.errors.push({ root: candidate, error: error.message }); }
      }
      if (!discovery.truncated && !options.sourceRefresh) {
        ps4RecompRootsByFolder.set(key, [...new Set([...ownedRoots, ...discovery.games.map((game) => game.installRoot)])]);
        ps4RecompRoots.clear();
        for (const roots of ps4RecompRootsByFolder.values()) for (const root of roots) ps4RecompRoots.add(normalizePrefPath(root));
      }
      for (const error of discovery.errors) watcherLogger.warn("ps4recomp:discovery:pending", error);
      const tasks = discovery.games.map((game) => ps4Recomp.reuseGameIdentity(game, existingPs4Configs)).filter((game) => !isRecompGameBlacklisted(game, "ps4recomp") &&
        !configDeletionGuard.isSuppressed(game.appid, { platform: "ps4recomp" }));
      for (const bucket of appidSaveWatchers.values()) for (const entry of bucket.values()) {
        if (entry.meta?.platform !== "ps4recomp" || !knownRoots.some((root) => ps4Recomp.samePath(root, entry.meta.ps4_recomp_install_root))) continue;
        if (!tasks.some((game) => game.appid === entry.meta.appid && ps4Recomp.samePath(game.installRoot, entry.meta.ps4_recomp_install_root))) {
          try { entry.meta.__ps4RecompSourcePending = !ps4Recomp.validSchema(entry.meta) || !ps4Recomp.currentInstallationMatches(entry.meta); }
          catch { entry.meta.__ps4RecompSourcePending = true; }
        }
      }
      if (!tasks.length) return;
      const progress = createGenerationBatchReporter(tasks, { rootLabel: path.basename(rootPath), fallbackItemName: "PS4 Recomp", deferStartUntilVisible: true });
      let failed = false;
      const changed = [];
      try {
        for (const [index, game] of tasks.entries()) {
          try {
            const existing = getConfigMetas(game.appid).find((meta) => meta.platform === "ps4recomp" && ps4Recomp.samePath(meta.ps4_recomp_install_root, game.installRoot));
            const force = rescanInProgress.value || options.forceLocalPatchRefresh;
            if (existing && ps4Recomp.validSchema(existing) && !force && ps4Recomp.sameProgressConfig(existing, game) &&
                existing.ps4_recomp_game_root === game.gameRoot) {
              existing.__ps4RecompSourcePending = false;
              const active = appidSaveWatchers.get(game.appid)?.get(existing.name);
              if (active?.meta) active.meta.__ps4RecompSourcePending = false;
              attachWatcherForMeta(existing, { suppressInitialNotify: true });
              progress.settleTask(game, index, { reason: "unchanged" }); continue;
            }
            progress.start();
            const result = await ps4Recomp.generateConfig(game, configsDir, { force, isBlocked, bootMode,
              isCancelled: () => folderState?.stopped || isBlocked(game.installRoot) || !fs.existsSync(game.installRoot) ||
                configDeletionGuard.isSuppressed(game.appid, { platform: "ps4recomp", configName: existing?.name }),
              onProgress: (update) => progress.updateTask(game, index, update) });
            if (result.configUpdated || result.schemaUpdated) {
              const bucket = appidSaveWatchers.get(game.appid), entry = bucket?.get(result.name);
              if (entry) { await entry.close(); bucket.delete(result.name); }
              changed.push(result);
            }
            await indexExistingConfigsSync();
            const meta = getConfigMetas(game.appid).find((entry) => entry.name === result.name);
            if (meta) attachWatcherForMeta(meta, { suppressInitialNotify: true });
            await onPs4RecompConfigChanged?.(result);
            progress.settleTask(game, index, result);
            watcherLogger.info("ps4recomp:import:ready", { config: result.name, appid: game.appid, source: result.save_path, created: result.created });
          } catch (error) {
            failed = true;
            watcherLogger.warn("ps4recomp:import:pending", { appid: game.appid, root: game.installRoot, error: error.message });
            progress.settleTask(game, index, { failed: true, reason: error.message });
          }
        }
        if (changed.length) {
          await invalidateDashboardSummaryForSchemaResults(changed, "ps4recomp-schema-updated");
          broadcastAll("configs:changed"); broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "full", reason: "ps4recomp-configs" });
        }
      } finally { progress.finish(failed ? "failed" : "success", ""); }
    });
    ps4RecompScanQueue = operation;
    ps4RecompScans.set(key, operation);
    try { return await operation; } finally { ps4RecompScans.delete(key); }
  }

  async function scanPs3RecompRoot(rootPath, options = {}) {
    const key = normalizeRoot(rootPath);
    if (ps3RecompScans.has(key)) return ps3RecompScans.get(key);
    const operation = (async () => {
      const folderState = folderWatchers.get(key);
      const foreign = (options.dedicatedGameDiscoveries || []).filter((e) => e.platform !== "ps3recomp");
      const isBlocked = (file) => isPathBlocked(file) || foreign.some((e) => ps3Recomp.inside(e.root, file)) || (options.excludedScanRoots || []).some((excluded) =>
        (!options.scanScopeRoot || !isPathInsideRoot(excluded, options.scanScopeRoot)) && isPathInsideRoot(excluded, file));
      if (folderState?.stopped || isBlocked(rootPath)) return;
      const reusable = (options.dedicatedGameDiscoveries || []).filter((e) => e.platform === "ps3recomp" &&
        e.discovery && ps3Recomp.inside(rootPath, e.root) && !isBlocked(e.root));
      const discovery = await ps3Recomp.discoverGames(rootPath, { isBlocked: (file) => isBlocked(file) || reusable.some((e) => ps3Recomp.inside(e.root, file)) });
      for (const e of reusable) discovery.games.push(...e.discovery.games);
      for (const error of discovery.errors) watcherLogger.warn("ps3recomp:discovery:pending", error);
      if (!discovery.truncated) {
        ps3RecompRootsByFolder.set(key, discovery.games.map((game) => game.installRoot));
        ps3RecompRoots.clear();
        for (const roots of ps3RecompRootsByFolder.values()) for (const root of roots) ps3RecompRoots.add(normalizePrefPath(root));
      }
      const tasks = discovery.games.filter((game) => !isAppIdBlacklisted(game.appid, "ps3recomp") &&
        !configDeletionGuard.isSuppressed(game.appid, { platform: "ps3recomp" }));
      if (!tasks.length) return;
      const progress = createGenerationBatchReporter(tasks, { rootLabel: path.basename(rootPath), fallbackItemName: "PS3 Recomp", deferStartUntilVisible: true });
      const changed = []; let failed = false;
      progress.start();
      try {
        for (const [index, game] of tasks.entries()) {
          try {
            const result = await ps3Recomp.generateConfig(game, configsDir, {
              bootMode,
              force: rescanInProgress.value || options.forceRecompSchema === true,
              isCancelled: () => folderState?.stopped || !fs.existsSync(rootPath) || isBlocked(game.installRoot) ||
                configDeletionGuard.isSuppressed(game.appid, { platform: "ps3recomp" }),
              onProgress: (update) => progress.updateTask(game, index, update),
            });
            if (result.created || result.configUpdated || result.schemaUpdated) {
              const bucket = appidSaveWatchers.get(game.appid), watcher = bucket?.get(result.name);
              if (watcher) { await watcher.close(); bucket.delete(result.name); }
              changed.push(result);
            }
            await indexExistingConfigsSync();
            const meta = getConfigMetas(game.appid).find((entry) => entry.name === result.name && entry.platform === "ps3recomp");
            if (meta) attachWatcherForMeta(meta, { suppressInitialNotify: true });
            if (result.created || result.configUpdated || result.schemaUpdated) await onPs3RecompConfigChanged?.(result);
            watcherLogger.info("ps3recomp:import:ready", { config: result.name, appid: game.appid, source: result.save_path, created: result.created });
            progress.settleTask(game, index, result.created || result.configUpdated || result.schemaUpdated ? result : { reason: "unchanged" });
          } catch (error) {
            failed = true; watcherLogger.warn("ps3recomp:import:pending", { appid: game.appid, error: error.message });
            progress.settleTask(game, index, { failed: true, reason: error.message });
          }
        }
        if (changed.length) {
          await invalidateDashboardSummaryForSchemaResults(changed, "ps3recomp-schema-updated");
          broadcastAll("configs:changed"); broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "full", reason: "ps3recomp-configs" });
        }
      } finally { progress.finish(failed ? "failed" : "success", ""); }
    })();
    ps3RecompScans.set(key, operation);
    try { return await operation; } finally { ps3RecompScans.delete(key); }
  }

  async function scanPcPortRoot(rootPath, options = {}) {
    const key = normalizeRoot(rootPath);
    if (pcPortScans.has(key)) return pcPortScans.get(key);
    const operation = pcPortScanQueue.catch(() => {}).then(async () => {
      const folderState = folderWatchers.get(key);
      const isBlocked = (candidate) => isPathBlocked(candidate) || (options.excludedScanRoots || []).some((excluded) =>
        (!options.scanScopeRoot || !isPathInsideRoot(excluded, options.scanScopeRoot)) && isPathInsideRoot(excluded, candidate));
      if (folderState?.stopped || !fs.existsSync(rootPath) || isBlocked(rootPath)) return;
      const reusable = (options.dedicatedGameDiscoveries || []).filter((entry) => entry.platform === "pcports" &&
        entry.discovery && pcPorts.inside(rootPath, entry.root) && !isBlocked(entry.root));
      const discovery = await pcPorts.discoverGames(rootPath, { isBlocked: (candidate) => isBlocked(candidate) ||
        reusable.some((entry) => pcPorts.inside(entry.root, candidate)) });
      for (const entry of reusable) {
        discovery.games.push(...entry.discovery.games);
        discovery.errors.push(...entry.discovery.errors);
        discovery.roots.push(...(entry.discovery.roots || []));
        discovery.truncated ||= entry.discovery.truncated;
      }
      for (const error of discovery.errors) watcherLogger.warn("pcports:discovery:pending", error);
      if (!bootMode) for (const issue of discovery.errors.filter(error => String(error.code || "").startsWith("LARP_"))) {
        await onPcPortConfigChanged?.({ discoveryIssue: issue });
      }
      if (discovery.truncated) watcherLogger.warn("pcports:discovery:bounded", { root: rootPath });
      if (!discovery.truncated) {
        pcPortRootsByFolder.set(key, [...new Set([...discovery.roots,
          ...discovery.games.flatMap((game) => [game.discoveryRoot || game.installRoot, game.installRoot])])]);
        pcPortRoots.clear();
        for (const roots of pcPortRootsByFolder.values()) for (const root of roots) pcPortRoots.add(normalizePrefPath(root));
      }
      const tasks = discovery.games.filter((game) => !isAppIdBlacklisted(game.appid, "pcports"));
      if (!tasks.length) return;
      const progress = createGenerationBatchReporter(tasks, { rootLabel: path.basename(rootPath), fallbackItemName: "PC Ports", deferStartUntilVisible: true });
      let failed = false;
      const changed = [];
      progress.start();
      try {
        for (const [index, game] of tasks.entries()) {
          const existing = getConfigMetas(game.appid).find((meta) => meta.platform === "pcports" &&
            (pcPorts.samePath(pcPorts.progressPath(meta), game.progressFile) || game.provider !== "larp-achievements" && pcPorts.samePath(meta.pc_port_install_root, game.installRoot)));
          if (existing && !pcPorts.samePath(existing.pc_port_install_root, game.installRoot) &&
              fs.existsSync(existing.pc_port_install_root) && configMetaHasValidSchema(existing) &&
              pcPorts.samePath(pcPorts.progressPath(existing), game.progressFile)) {
            attachWatcherForMeta(existing, { suppressInitialNotify: true });
            progress.settleTask(game, index, { reason: "shared-progress-source" }); continue;
          }
          if (configDeletionGuard.isSuppressed(game.appid, { platform: "pcports", configName: existing?.name })) {
            progress.settleTask(game, index, { reason: "config-deleting" }); continue;
          }
          try {
            const fingerprint = pcPorts.fingerprint(game), identity = game.provider === "larp-achievements"
              ? `larp:${normalizePrefPath(game.progressFile)}` : normalizePrefPath(game.installRoot);
            if (!rescanInProgress.value && existing && pcPortFingerprints.get(identity) === fingerprint && configMetaHasValidSchema(existing)) {
              attachWatcherForMeta(existing, { suppressInitialNotify: true });
              progress.settleTask(game, index, { reason: "unchanged" }); continue;
            }
            const result = await pcPorts.generateConfig(game, configsDir, { isBlocked,
              isCancelled: () => folderState?.stopped || !fs.existsSync(rootPath) || isBlocked(game.installRoot) ||
                configDeletionGuard.isSuppressed(game.appid, { platform: "pcports", configName: existing?.name }),
              onProgress: (update) => progress.updateTask(game, index, update) });
            if (result.created || result.configUpdated || result.schemaUpdated) {
              const bucket = appidSaveWatchers.get(game.appid), entry = bucket?.get(result.name);
              if (entry) { await entry.close(); bucket.delete(result.name); }
              changed.push(result);
            }
            await indexExistingConfigsSync();
            const meta = getConfigMetas(game.appid).find((entry) => entry.name === result.name);
            if (meta) attachWatcherForMeta(meta, { suppressInitialNotify: true });
            pcPortFingerprints.set(identity, fingerprint);
            await onPcPortConfigChanged?.(result);
            // As with KytyPS5, local monitoring is attached before optional
            // online rarity enrichment. Source failures do not fail the import.
            const cancelled = () => folderState?.stopped || !fs.existsSync(rootPath) ||
              isBlocked(game.installRoot) || isBlocked(game.progressFile) ||
              isAppIdBlacklisted(game.appid, "pcports") ||
              configDeletionGuard.isSuppressed(game.appid, { platform: "pcports", configName: result.name }) ||
              !fs.existsSync(path.join(configsDir, `${result.name}.json`));
            if (game.provider === "larp-achievements") {
              // Local generation and the exact-file watcher are ready first.
              // Main owns the asynchronous language/Platinum enrichment chain.
              if (!bootMode && !cancelled() && (result.created || result.schemaUpdated || rescanInProgress.value)) {
                await onPcPortConfigChanged?.({ ...result, enrichmentRequested: true });
              }
            } else if (!bootMode && !cancelled()) {
              try {
                const rarity = await refreshPcPortSchemaRarity(result, {
                  onlyMissing: true, logger: watcherLogger, isCancelled: cancelled,
                });
                if (rarity.updated) {
                  result.schemaUpdated = true;
                  if (!changed.includes(result)) changed.push(result);
                  await onPcPortConfigChanged?.({ ...result, rarityOnly: true });
                }
              } catch (error) {
                watcherLogger.warn("pcports:exophase:failed", { appid: game.appid, error: error.message });
              }
            }
            progress.settleTask(game, index, result.created || result.configUpdated || result.schemaUpdated ? result : { reason: "unchanged" });
          } catch (error) {
            failed = true;
            watcherLogger.warn("pcports:generate:pending", { appid: game.appid, root: game.installRoot, error: error.message });
            progress.settleTask(game, index, { failed: true, reason: error.message });
          }
        }
        if (changed.length) {
          await invalidateDashboardSummaryForSchemaResults(changed, "pcports-schema-updated");
          broadcastAll("configs:changed"); broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "full", reason: "pcports-configs" });
        }
      } finally { progress.finish(failed ? "failed" : "success", ""); }
    });
    pcPortScanQueue = operation; pcPortScans.set(key, operation);
    try { return await operation; } finally { pcPortScans.delete(key); }
  }

  async function scanFh2Root(rootPath, options = {}) {
    const key = normalizeRoot(rootPath);
    const operation = fh2ScanQueue.catch(() => {}).then(async () => {
      const state = folderWatchers.get(key);
      const isBlocked = candidate => isPathBlocked(candidate) || (options.excludedScanRoots || []).some(excluded =>
        (!options.scanScopeRoot || !isPathInsideRoot(excluded, options.scanScopeRoot)) && isPathInsideRoot(excluded, candidate));
      if (state?.stopped || !fs.existsSync(rootPath) || isBlocked(rootPath)) return;
      const discovery = await fh2Achievements.discoverGames(rootPath, { isBlocked });
      for (const error of discovery.errors) watcherLogger.warn("fh2:discovery:pending", error);
      if (discovery.truncated) watcherLogger.warn("fh2:discovery:bounded", { root: rootPath });
      else {
        fh2RootsByFolder.set(key, discovery.roots);
        fh2Roots.clear();
        for (const roots of fh2RootsByFolder.values()) for (const root of roots) fh2Roots.add(normalizePrefPath(root));
      }
      if (discovery.roots.length && !discovery.games.length) watcherLogger.info("fh2:waiting-profile", { root: rootPath });
      const tasks = discovery.games.filter(game => !isAppIdBlacklisted(game.appid, "xbox-pc"));
      if (!tasks.length) return;
      const progress = createGenerationBatchReporter(tasks, { rootLabel: path.basename(rootPath), fallbackItemName: "Forza Horizon 2", deferStartUntilVisible: true });
      const changed = [];
      let failed = false;
      progress.start();
      try {
        for (const [index, game] of tasks.entries()) {
          const existing = getConfigMetas(game.appid).find(meta => fh2Achievements.isConfig(meta) &&
            fh2Achievements.samePath(fh2Achievements.progressPath(meta), game.progressFile));
          const cancelled = () => state?.stopped || !fs.existsSync(rootPath) || isBlocked(game.progressFile) ||
            isAppIdBlacklisted(game.appid, "xbox-pc") ||
            configDeletionGuard.isSuppressed(game.appid, { platform: "xbox-pc", configName: existing?.name });
          if (cancelled()) { progress.settleTask(game, index, { reason: "cancelled" }); continue; }
          if (existing && configMetaHasValidSchema(existing)) attachWatcherForMeta(existing, { suppressInitialNotify: true });
          try {
            const result = await fh2Achievements.generateConfig(game, configsDir, { isBlocked, isCancelled: cancelled, bootMode,
              force: rescanInProgress.value || options.forceRecompSchema === true,
              onProgress: update => progress.updateTask(game, index, update) });
            if (result.created || result.configUpdated || result.schemaUpdated) {
              const bucket = appidSaveWatchers.get(game.appid), entry = bucket?.get(result.name);
              if (entry) { await entry.close(); bucket.delete(result.name); }
              changed.push(result);
            }
            await indexExistingConfigsSync();
            const meta = getConfigMetas(game.appid).find(entry => entry.name === result.name);
            if (meta) attachWatcherForMeta(meta, { suppressInitialNotify: true });
            watcherLogger.info("fh2:schema:ready", { config: result.name, profile: game.profile, source: game.progressFile,
              count: (readJsonSafe(path.join(result.config_path, "achievements.json")) || []).length });
            progress.settleTask(game, index, changed.includes(result) ? result : { reason: "unchanged" });
          } catch (error) {
            failed = true;
            watcherLogger.warn("fh2:generate:pending", { root: game.installRoot, profile: game.profile, error: error.message });
            progress.settleTask(game, index, { failed: true, reason: error.message });
          }
        }
        if (changed.length) {
          await invalidateDashboardSummaryForSchemaResults(changed, "fh2-schema-updated");
          broadcastAll("configs:changed"); broadcastAll("refresh-achievements-table");
          emitDashboardRefresh({ mode: "full", reason: "fh2-configs" });
        }
      } finally { progress.finish(failed ? "failed" : "success", ""); }
    });
    fh2ScanQueue = operation;
    return operation;
  }

  async function scanRootOnce(rootPath, opts = {}) {
    if (rootPath && !isPathBlocked(rootPath) && kytyDiscovery.isKytyRoot(rootPath)) {
      return scanKytyRoot(rootPath);
    }
    if (rootPath && fs.existsSync(rootPath) && !isPathBlocked(rootPath)) {
      const launcherCollection = require("./recomp-launcher-installation").read(rootPath, { isBlocked: isPathBlocked }).collection;
      const state = folderWatchers.get(normalizeRoot(rootPath));
      // Reuse early identification performed while preparing this watcher.
      // Manual rescans validate current files rather than reusing boot data.
      if (!rescanInProgress.value && !opts.forceLocalPatchRefresh && !opts.forceRecompSchema && state?.localPatchStatePromise) {
        const localPatchState = opts.localPatchState || await state.localPatchStatePromise;
        opts = { ...opts, localPatchState,
          dedicatedGameDiscoveries: localPatchState?.dedicatedGameDiscoveries || [] };
        // Identification data is a one-scan snapshot, not a persistent cache.
        if (localPatchState) localPatchState.dedicatedGameDiscoveries = [];
      }
      await scanFh2Root(rootPath, opts);
      if ([...fh2Roots].some(source => source === normalizePrefPath(rootPath))) return { handled: true, platform: "xbox-pc" };
      await scanPs3RecompRoot(rootPath, opts);
      if (!launcherCollection && [...ps3RecompRoots].some((source) => source === normalizePrefPath(rootPath))) return { handled: true, platform: "ps3recomp" };
      await scanPs4RecompRoot(rootPath, opts);
      if (recompDiscovery.isEvacRoot(rootPath, { isBlocked: isPathBlocked })) {
        await scanRecompRoot(rootPath, opts);
        return { handled: true, platform: "evac" };
      }
      if (!launcherCollection && [...ps4RecompRoots].some((source) => source === normalizePrefPath(rootPath))) return { handled: true, platform: "ps4recomp" };
      await scanPcPortRoot(rootPath, opts);
      if (!launcherCollection && [...pcPortRoots].some((source) => source === normalizePrefPath(rootPath))) return { handled: true, platform: "pcports" };
      await scanRecompRoot(rootPath, opts);
      if ([...recompSourceRoots].some((source) => source === normalizePrefPath(rootPath))) return { handled: true, platform: "x360recomp" };
      if (launcherCollection && [ps3RecompRoots, ps4RecompRoots, pcPortRoots].some(roots => roots.has(normalizePrefPath(rootPath)))) return { handled: true, platform: "native-collection" };
      const sourceContract = require("./recomp-source-contract").read(rootPath, { isBlocked: isPathBlocked });
      if (sourceContract.owned) {
        watcherLogger.warn("recomp:source:pending", { root: rootPath, platform: sourceContract.platform, errors: sourceContract.errors });
        return { handled: true, platform: sourceContract.platform || "recomp-source", pending: true };
      }
      if (isQuiverOnlyRoot(rootPath)) return { handled: true, platform: "recomp-source", pending: true };
    }
    const scanStartedAt = Date.now();
    const scanTelemetry = {
      outcome: "skipped",
      handledBy: "standard",
      discovered: 0,
      generationTasks: 0,
      localPatchStateSource: null,
    };
    const suppressInitialNotify = opts.suppressInitialNotify === true;
    const promoteSingleGeneratedInitialNotify =
      opts.promoteSingleGeneratedInitialNotify === true;
    const promoteInitialNotifyAppIds = new Set(
      (Array.isArray(opts.promoteInitialNotifyAppIds)
        ? opts.promoteInitialNotifyAppIds
        : [opts.promoteInitialNotifyAppIds]
      )
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    );
    let rootBatchProgress = null;
    const scanGenerationTasks = [];
    const scanPollOwner = Symbol("scan-poll-owner");
    const scanGenerationId = `scan-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      if (!rootPath || !fs.existsSync(rootPath)) return;
      const blockedFolders = getBlockedFoldersSet();
      if (isPathBlocked(rootPath, blockedFolders)) return;
      scanTelemetry.outcome = "completed";
      const watchedRootState = folderWatchers.get(normalizeRoot(rootPath));
      const gogTargetEvidence = Object.prototype.hasOwnProperty.call(
        opts,
        "gogTargetEvidence",
      )
        ? opts.gogTargetEvidence
        : watchedRootState
          ? watchedRootState.gogTargetEvidence
          : await detectGogTargetedRoot(rootPath);
      const forceLocalPatchRefresh =
        opts.forceLocalPatchRefresh === true || rescanInProgress.value;
      let localPatchState = opts.localPatchState || null;
      if (localPatchState) scanTelemetry.localPatchStateSource = "provided";
      if (
        !localPatchState &&
        !forceLocalPatchRefresh &&
        watchedRootState?.localPatchStatePromise
      ) {
        // startFolderWatcher() already began this potentially expensive
        // discovery. Reuse it for boot and runtime folder additions instead
        // of traversing the root twice.
        localPatchState = await watchedRootState.localPatchStatePromise;
        if (localPatchState) {
          scanTelemetry.localPatchStateSource = "watcher-promise";
        }
      }
      if (!localPatchState || forceLocalPatchRefresh) {
        localPatchState = await detectLocalPatchRootState(rootPath, {
          forceXLiveLessNessRefresh: forceLocalPatchRefresh,
          gogTargetEvidence,
        });
        scanTelemetry.localPatchStateSource = forceLocalPatchRefresh
          ? "forced-refresh"
          : "fresh-detection";
      }
      if (watchedRootState) watchedRootState.localPatchState = localPatchState;
      const xLiveLessNessResult = await handleXLiveLessNessRoot(rootPath, {
        ...opts,
        xLiveLessNessDetection: localPatchState.xLiveLessNessDetection,
      });
      const xLiveLessNessOwnedRoots = Array.isArray(
        localPatchState.xLiveLessNessOwnedRoots,
      )
        ? localPatchState.xLiveLessNessOwnedRoots
        : [];
      if (xLiveLessNessResult.handled) {
        const normalizedRootPath = normalizePrefPath(rootPath);
        const ownsEntireRoot = xLiveLessNessOwnedRoots.some(
          (candidate) =>
            normalizePrefPath(candidate).toLowerCase() ===
            normalizedRootPath.toLowerCase(),
        );
        if (xLiveLessNessResult.storageRoot || ownsEntireRoot) {
          scanTelemetry.handledBy = "xlivelessness";
          return xLiveLessNessResult;
        }
        scanTelemetry.handledBy = "xlivelessness-mixed";
        watcherLogger.info("xlivelessness:mixed-root-continue", {
          root: normalizedRootPath,
          excludedRoots: xLiveLessNessOwnedRoots,
        });
      }
      const ff7AchievementResult = await handleFf7AchievementDatRoot(
        rootPath,
        opts,
      );
      if (ff7AchievementResult.handled) {
        scanTelemetry.handledBy = "ff7-achievement-dat";
        return ff7AchievementResult;
      }
      const madnessPatchResult = await handleMadnessPatchRoot(rootPath, {
        ...opts,
        madnessPatchDetection: localPatchState.madnessPatchDetection,
      });
      if (madnessPatchResult.handled) {
        scanTelemetry.handledBy = "madnesspatch";
        return madnessPatchResult;
      }
      const markerPatchResult = await handleMarkerPatchRoot(rootPath, {
        ...opts,
        markerPatchDetection: localPatchState.markerPatchDetection,
      });
      if (markerPatchResult.handled) {
        scanTelemetry.handledBy = "markerpatch";
        return markerPatchResult;
      }
      const scanScopeRoot = opts.scanScopeRoot
        ? normalizePrefPath(opts.scanScopeRoot)
        : null;
      const excludedScanRoots = new Set(
        [
          ...(Array.isArray(opts.excludedScanRoots)
            ? opts.excludedScanRoots
            : []),
          ...xLiveLessNessOwnedRoots,
        ]
          .map(normalizePrefPath)
          .filter(
            (candidate) =>
              candidate &&
              (!scanScopeRoot || !isPathInsideRoot(candidate, scanScopeRoot)),
          ),
      );
      const shouldSkipPath = (candidatePath) => {
        const candidate = normalizePrefPath(candidatePath);
        if (!candidate) return true;
        if (isNormalizedPathBlocked(candidate, blockedFolders)) return true;
        if (recompProgressDiscovery.ownsFile(candidate) || recompProgressDiscovery.ownsDirectory(candidate)) return true;
        if ((localPatchState.dedicatedGameDiscoveries || []).some(entry => entry.declaredSource && isPathInsideRoot(entry.root, candidate))) return true;
        if ([...fh2Roots, ...ps3RecompRoots, ...ps4RecompRoots, ...pcPortRoots, ...recompSourceRoots].some((source) => isPathInsideRoot(source, candidate))) return true;
        if (
          scanScopeRoot &&
          !isPathInsideRoot(scanScopeRoot, candidate) &&
          !isPathInsideRoot(candidate, scanScopeRoot)
        ) {
          return true;
        }
        for (const excludedRoot of excludedScanRoots) {
          if (isPathInsideRoot(excludedRoot, candidate)) return true;
        }
        return false;
      };
      const base = path.basename(rootPath);
      const scanBase = isAppIdName(base) ? path.dirname(rootPath) : rootPath;

      const blacklistState = getBlacklistState();
      const yieldIfNeeded = createTimeSlicer(BOOT_SCAN_SLICE_MS);
      const strictRootProfile = getStrictRootProfile(scanBase);
      const specializedRootProfile = getSpecializedStrictRootProfile(scanBase);
      const runeUplayRootInfo = resolveRuneUplayRootInfo(scanBase);
      const strictRootPlatform =
        normalizePlatform(strictRootProfile?.platform) ||
        (runeUplayRootInfo ? "uplay" : null);
      const isShadPs4ScanRoot = isShadPs4RuntimePath(scanBase);
      const attachSeedOptions = rescanInProgress.value
        ? { deferInitialSeed: true }
        : {};

      const generationTasks = scanGenerationTasks;
      const brandNewIds = [];
      const xeniaAppIds = new Set();
      const xeniaSchemaResults = [];
      let gogInfoFound = null;
      let discoveredMap = null;
      let discovered = [];
      let tenokeFound = null;
      let nemirtingasDiscoveryPlatform = null;
      const nemirtingasRootInfo = resolveNemirtingasBaseInfo(rootPath);
      const isNemirtingasRoot = nemirtingasRootInfo !== null;
      let runeUplayDiscoveredCount = 0;

      if (runeUplayRootInfo) {
        scanTelemetry.handledBy = "rune-uplay";
        const runeEntries = await discoverRuneUplayEntries(
          scanBase,
          shouldSkipPath,
        );
        runeUplayDiscoveredCount = runeEntries.length;
        for (const entry of runeEntries) {
          const id = String(entry.appid || "").trim();
          if (!id || isAppIdBlacklisted(id, "uplay", blacklistState)) continue;
          const normalizedPath = normalizeObservedPath(entry.appDir, id);
          const exactMeta = getConfigMetas(id).find(
            (meta) =>
              normalizePlatform(meta?.platform) === "uplay" &&
              getMetaNormalizedSavePath(meta) === normalizedPath,
          );
          if (exactMeta && isRuneUplayConfig(exactMeta)) {
            knownAppIds.add(id);
            if (normalizedPath) recordExistingSavePath(id, normalizedPath);
            continue;
          }
          generationTasks.push({
            appid: id,
            forcePlatform: "uplay",
            appDir: entry.appDir,
            normalizedPath,
            __savePathOverride: entry.appDir,
            __emu: RUNE_UPLAY_EMU,
            allowExistingVariant: hasPlatformVariant(id, "uplay"),
          });
          if (normalizedPath) markPendingSavePath(id, normalizedPath);
        }
      } else if (gogTargetEvidence?.detected === true) {
        scanTelemetry.handledBy = "gog-targeted";
        gogInfoFound = gogTargetEvidence.hasGogInfo
          ? await findGogInfoAppId(
              scanBase,
              6,
              yieldIfNeeded,
              shouldSkipPath,
            ).catch(() => null)
          : null;
        const universeFound = gogTargetEvidence.hasUniverseLan
          ? await findUniverseLanAppId(
              scanBase,
              6,
              yieldIfNeeded,
              shouldSkipPath,
            ).catch(() => null)
          : null;
        const selected = gogInfoFound || universeFound;
        const selectedId = String(selected?.appid || "").trim();
        if (selectedId && !isAppIdBlacklisted(selectedId, "gog", blacklistState)) {
          const shippingDir = await findShippingExeDir(
            scanBase,
            6,
            shouldSkipPath,
          );
          const saveRoot = shippingDir || selected.baseDir || scanBase;
          const normalizedPath = normalizeObservedPath(saveRoot, selectedId);
          generationTasks.push({
            appid: selectedId,
            forcePlatform: "gog",
            appDir: selected.baseDir || scanBase,
            normalizedPath,
            __savePathOverride: saveRoot,
            __gogName: gogInfoFound?.name || null,
            __gogLaunchMetadata: gogInfoFound?.launchMetadata || null,
          });
          if (normalizedPath) markPendingSavePath(selectedId, normalizedPath);
        }
      } else if (isNemirtingasRoot) {
        // Nemirtingas has a provider-owned <user>/<appid> layout. Route it
        // directly to its dedicated discovery instead of traversing the same
        // root through every generic emulator detector first.
        scanTelemetry.handledBy = nemirtingasRootInfo.key;
        discoveredMap =
          (await discoverNemirtingasAppIds(rootPath, shouldSkipPath)) ||
          new Map();
        discovered = Array.from(discoveredMap.keys()).map((id) => String(id));
        nemirtingasDiscoveryPlatform = nemirtingasRootInfo.platform;
      } else if (!strictRootProfile) {
        const gpdFiles = await discoverGpdFilesUnder(
          scanBase,
          6,
          yieldIfNeeded,
          shouldSkipPath,
        );
        if (gpdFiles.length) {
          const schemaRoot = path.join(configsDir, "schema");
          const xeniaTasks = gpdFiles.map((gpdPath, taskIndex) => ({
            gpdPath,
            appid: path.basename(gpdPath, path.extname(gpdPath)),
            __taskIndex: taskIndex,
          }));
          const xeniaBatchProgress = createGenerationBatchReporter(xeniaTasks, {
            rootLabel: path.basename(rootPath || scanBase || "") || "",
            fallbackItemName: "Xenia",
            defaultDetail: "Parsing Xenia achievements",
            deferStartUntilVisible: bootMode === true,
          });
          xeniaBatchProgress.start();
          const handleGpd = async (task, taskIndex) => {
            const resolvedTaskIndex = Number.isInteger(taskIndex)
              ? taskIndex
              : Number.isInteger(task?.__taskIndex)
                ? task.__taskIndex
                : -1;
            const gpdPath = task?.gpdPath || "";
            const appid = String(
              task?.appid || path.basename(gpdPath, path.extname(gpdPath)),
            ).trim();
            if (
              !appid ||
              isAppIdBlacklisted(appid, "xenia", blacklistState) ||
              xeniaAppIds.has(appid)
            ) {
              xeniaBatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: appid,
                phase: "skipped",
                detail: "Config generation skipped",
                percent: 100,
              });
              return;
            }
            try {
              xeniaBatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: appid,
                phase: bootMode ? "preparing" : "generatingSchema",
                detail: bootMode
                  ? "Checking Xenia achievements"
                  : "Parsing Xenia achievements",
                percent: bootMode ? 5 : 15,
              });
              const result = generateConfigFromGpd(gpdPath, configsDir, {
                schemaRoot,
                bootMode,
              });
              if (!result || result.skipped) {
                xeniaBatchProgress.updateTask(task, resolvedTaskIndex, {
                  appid,
                  itemName: result?.name || appid,
                  phase: "skipped",
                  detail: "Config generation skipped",
                  percent: 100,
                });
                return;
              }
              if (
                (result.created || result.schemaUpdated) &&
                bootMode &&
                typeof onSeedCache === "function"
              ) {
                const snapshot = result.snapshot;
                if (snapshot && Object.keys(snapshot).length) {
                  try {
                    onSeedCache({
                      appid: String(result.appid),
                      configName: result.name || String(result.appid),
                      platform: result.platform || "xenia",
                      savePath: result.save_path || null,
                      snapshot,
                    });
                  } catch {}
                }
              }
              xeniaAppIds.add(String(result.appid));
              knownAppIds.add(String(result.appid));
              xeniaSchemaResults.push(result);
              const xeniaChanged =
                result?.created === true ||
                result?.schemaUpdated === true ||
                result?.configUpdated === true;
              xeniaBatchProgress.updateTask(task, resolvedTaskIndex, {
                appid: String(result.appid || appid),
                itemName: result?.name || result?.displayName || appid,
                phase: xeniaChanged ? "completed" : "skipped",
                detail:
                  result?.created === true
                    ? "Config created"
                    : xeniaChanged
                      ? "Config updated"
                      : "Config generation skipped",
                percent: 100,
              });
            } catch (err) {
              xeniaBatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: appid,
                phase: "failed",
                detail: err?.message || "Config generation failed",
                percent: 100,
              });
              notifyWarn(`Xenia GPD parse failed "${gpdPath}": ${err.message}`);
            }
          };
          if (bootMode) {
            await runWithConcurrency(
              xeniaTasks,
              BOOT_SCAN_CONCURRENCY,
              handleGpd,
            );
          } else {
            for (
              let taskIndex = 0;
              taskIndex < xeniaTasks.length;
              taskIndex += 1
            ) {
              await handleGpd(xeniaTasks[taskIndex], taskIndex);
            }
          }
          if (xeniaAppIds.size) {
            await indexExistingConfigsSync();
            await invalidateDashboardSummaryForSchemaResults(
              xeniaSchemaResults,
              "xenia-schema-updated",
            );
            if (bootMode) {
              await attachSaveWatchersBatched(xeniaAppIds, {
                suppressInitialNotify,
                ...attachSeedOptions,
              });
            } else {
              await attachSaveWatchersBatched(xeniaAppIds, {
                suppressInitialNotify,
                batchDelayMs: BOOT_ATTACH_DELAY_MS,
                ...attachSeedOptions,
              });
            }
            broadcastAll("configs:changed");
            broadcastAll("refresh-achievements-table");
          }
          xeniaBatchProgress.finish("success", "Config generation completed");
          // GPD roots are handled by Xenia flow only (avoid auto-config conflicts).
          return;
        }

        const trophyDirs = await discoverRpcs3TrophyDirsUnder(
          scanBase,
          6,
          yieldIfNeeded,
          shouldSkipPath,
        );
        if (trophyDirs.length) {
          scanTelemetry.handledBy = "rpcs3";
          scanTelemetry.discovered = trophyDirs.length;
          const rpcs3Stats = scanTelemetry.rpcs3 = {
            checked: 0, created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0,
            schemaUpdated: 0, configUpdated: 0,
          };
          const rpcs3GenerationTasks = new Set();
          const markRpcs3Generation = (taskIndex) => {
            rpcs3GenerationTasks.add(taskIndex);
            scanTelemetry.generationTasks = rpcs3GenerationTasks.size;
          };
          const schemaRoot = path.join(configsDir, "schema");
          const rpcs3AppIds = new Set();
          let rpcs3Changed = false;
          const rpcs3SchemaResults = [];
          const rpcs3Tasks = trophyDirs.map((trophyDir, taskIndex) => ({
            trophyDir,
            appid: path.basename(trophyDir),
            __taskIndex: taskIndex,
          }));
          const rpcs3BatchProgress = createGenerationBatchReporter(rpcs3Tasks, {
            rootLabel: path.basename(rootPath || scanBase || "") || "",
            fallbackItemName: "RPCS3",
            defaultDetail: "Parsing RPCS3 trophies",
            deferStartUntilVisible: true,
          });
          rpcs3BatchProgress.start();
          const handleTrophyDir = async (task, taskIndex) => {
            const resolvedTaskIndex = Number.isInteger(taskIndex)
              ? taskIndex
              : Number.isInteger(task?.__taskIndex)
                ? task.__taskIndex
                : -1;
            const trophyDir = task?.trophyDir || "";
            const appid = String(
              task?.appid || path.basename(trophyDir),
            ).trim();
            rpcs3Stats.checked++;
            if (
              !appid ||
              isAppIdBlacklisted(appid, "rpcs3", blacklistState) ||
              rpcs3AppIds.has(appid)
            ) {
              rpcs3Stats.skipped++;
              rpcs3BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: appid,
                phase: "skipped",
                detail: "Config generation skipped",
                percent: 100,
              });
              return;
            }
            try {
              rpcs3BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: appid,
                phase: "preparing",
                detail: "Checking RPCS3 trophies",
                percent: 5,
              });
              const result = await generateConfigFromTrophyDir(
                trophyDir,
                configsDir,
                {
                  schemaRoot,
                  bootMode,
                  onGenerationProgress: (progress) => {
                    markRpcs3Generation(resolvedTaskIndex);
                    rpcs3BatchProgress.updateTask(task, resolvedTaskIndex, progress);
                  },
                },
              );
              if (!result || result.skipped) {
                rpcs3Stats.skipped++;
                rpcs3BatchProgress.updateTask(task, resolvedTaskIndex, {
                  appid,
                  itemName: result?.name || appid,
                  phase: "skipped",
                  detail: "Config generation skipped",
                  percent: 100,
                });
                return;
              }
              const rpcs3ResultChanged =
                result?.created === true ||
                result?.schemaUpdated === true ||
                result?.configUpdated === true;
              if (rpcs3ResultChanged) {
                rpcs3Changed = true;
                markRpcs3Generation(resolvedTaskIndex);
              }
              if (result.created === true) rpcs3Stats.created++;
              else if (rpcs3ResultChanged) rpcs3Stats.updated++;
              else rpcs3Stats.unchanged++;
              if (result.schemaUpdated === true) rpcs3Stats.schemaUpdated++;
              if (result.configUpdated === true) rpcs3Stats.configUpdated++;
              rpcs3SchemaResults.push(result);
              if (
                (result.created || result.schemaUpdated) &&
                bootMode &&
                typeof onSeedCache === "function"
              ) {
                const snapshot = result.snapshot;
                if (snapshot && Object.keys(snapshot).length) {
                  try {
                    onSeedCache({
                      appid: String(result.appid),
                      configName: result.name || String(result.appid),
                      platform: result.platform || null,
                      savePath: result.save_path || null,
                      snapshot,
                    });
                  } catch {}
                }
              }
              rpcs3AppIds.add(String(result.appid));
              knownAppIds.add(String(result.appid));
              rpcs3BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid: String(result.appid || appid),
                itemName: result?.name || result?.displayName || appid,
                phase: rpcs3ResultChanged ? "completed" : "skipped",
                detail:
                  result?.created === true
                    ? "Config created"
                    : rpcs3ResultChanged
                      ? "Config updated"
                      : "Config generation skipped",
                percent: 100,
              });
            } catch (err) {
              rpcs3Stats.failed++;
              rpcs3BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: appid,
                phase: "failed",
                detail: err?.message || "Config generation failed",
                percent: 100,
              });
              notifyWarn(
                `RPCS3 trophy parse failed "${trophyDir}": ${err.message}`,
              );
            }
          };
          if (bootMode) {
            await runWithConcurrency(
              rpcs3Tasks,
              BOOT_SCAN_CONCURRENCY,
              handleTrophyDir,
            );
          } else {
            for (
              let taskIndex = 0;
              taskIndex < rpcs3Tasks.length;
              taskIndex += 1
            ) {
              await handleTrophyDir(rpcs3Tasks[taskIndex], taskIndex);
            }
          }
          if (rpcs3AppIds.size) {
            await indexExistingConfigsSync();
            await invalidateDashboardSummaryForSchemaResults(
              rpcs3SchemaResults,
              "rpcs3-schema-updated",
            );
            if (bootMode) {
              await attachSaveWatchersBatched(rpcs3AppIds, {
                suppressInitialNotify,
                ...attachSeedOptions,
              });
            } else {
              await attachSaveWatchersBatched(rpcs3AppIds, {
                suppressInitialNotify,
                batchDelayMs: BOOT_ATTACH_DELAY_MS,
                ...attachSeedOptions,
              });
            }
            if (rpcs3Changed) {
              broadcastAll("configs:changed");
              broadcastAll("refresh-achievements-table");
            }
          }
          rpcs3BatchProgress.finish(
            rpcs3Stats.failed > 0 ? "failed" : "success",
            rpcs3Stats.failed > 0 ? "RPCS3 trophy processing failed" : "Config generation completed",
          );
          // Trophy roots are handled by RPCS3 flow only (avoid auto-config conflicts).
          return;
        }

        const modernPs4ProcessedAppIds = new Set();
        const modernPs4ProcessedNpCommIds = new Set();
        const modernPs4Sets = await discoverModernPs4TrophySetsUnder(
          scanBase,
          yieldIfNeeded,
        );
        if (modernPs4Sets.length) {
          const schemaRoot = path.join(configsDir, "schema");
          const ps4AppIds = new Set();
          let ps4Changed = false;
          const ps4SchemaResults = [];
          const ps4Tasks = modernPs4Sets.map((entry, taskIndex) => ({
            ...entry,
            __taskIndex: taskIndex,
          }));
          const ps4BatchProgress = createGenerationBatchReporter(ps4Tasks, {
            rootLabel: path.basename(rootPath || scanBase || "") || "",
            fallbackItemName: "PS4",
            defaultDetail: "Parsing shadPS4 trophies",
            deferStartUntilVisible: bootMode === true,
          });
          ps4BatchProgress.start();
          const handleModernPs4Set = async (task, taskIndex) => {
            const resolvedTaskIndex = Number.isInteger(taskIndex)
              ? taskIndex
              : Number.isInteger(task?.__taskIndex)
                ? task.__taskIndex
                : -1;
            const npcommid = String(task?.npcommid || "").trim();
            const appid = String(task?.appid || npcommid).trim();
            const progress =
              Array.isArray(task?.progressFiles) && task.progressFiles.length
                ? task.progressFiles[0]
                : null;
            if (
              !npcommid ||
              !appid ||
              isAppIdBlacklisted(appid, "shadps4", blacklistState) ||
              ps4AppIds.has(appid)
            ) {
              ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: task?.title || appid || npcommid,
                phase: "skipped",
                detail: "Config generation skipped",
                percent: 100,
              });
              return;
            }
            try {
              ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: task?.title || appid,
                phase: bootMode ? "preparing" : "generatingSchema",
                detail: bootMode
                  ? "Checking shadPS4 trophies"
                  : "Parsing shadPS4 trophies",
                percent: bootMode ? 5 : 15,
              });
              const result = await generateConfigFromPs4Dir(
                task.schemaDir,
                configsDir,
                {
                  schemaRoot,
                  appid,
                  npcommid,
                  progressPath: progress?.progressPath || "",
                  userId: progress?.userId || "",
                  bootMode,
                },
              );
              if (!result || result.skipped) {
                ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                  appid,
                  itemName: task?.title || appid,
                  phase: "skipped",
                  detail: "Config generation skipped",
                  percent: 100,
                });
                return;
              }
              const ps4ResultChanged =
                result?.created === true ||
                result?.schemaUpdated === true ||
                result?.configUpdated === true;
              if (ps4ResultChanged) ps4Changed = true;
              ps4SchemaResults.push(result);
              if (bootMode && typeof onSeedCache === "function") {
                const progressFiles = Array.isArray(task?.progressFiles)
                  ? task.progressFiles
                  : [];
                const seededProgressPaths = new Set();
                for (const progressFile of progressFiles) {
                  const progressPath = progressFile?.progressPath || "";
                  if (!progressPath || !fs.existsSync(progressPath)) continue;
                  const key = path.normalize(progressPath).toLowerCase();
                  if (seededProgressPaths.has(key)) continue;
                  seededProgressPaths.add(key);
                  try {
                    const snapshot = buildSnapshotFromPs4ProgressFile(
                      progressPath,
                      {},
                    );
                    if (snapshot && Object.keys(snapshot).length) {
                      onSeedCache({
                        appid: String(result.appid),
                        configName: result.name || String(result.appid),
                        platform: result.platform || null,
                        savePath: progressPath,
                        snapshot,
                      });
                    }
                  } catch {}
                }
                if (!seededProgressPaths.size) {
                  const snapshot = result.snapshot;
                  if (snapshot && Object.keys(snapshot).length) {
                    try {
                      onSeedCache({
                        appid: String(result.appid),
                        configName: result.name || String(result.appid),
                        platform: result.platform || null,
                        savePath: result.save_path || null,
                        snapshot,
                      });
                    } catch {}
                  }
                }
              }
              ps4AppIds.add(String(result.appid));
              modernPs4ProcessedAppIds.add(String(result.appid));
              if (npcommid) {
                modernPs4ProcessedNpCommIds.add(npcommid.toLowerCase());
              }
              knownAppIds.add(String(result.appid));
              ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid: String(result.appid || appid),
                itemName:
                  result?.name || result?.displayName || task?.title || appid,
                phase: ps4ResultChanged ? "completed" : "skipped",
                detail:
                  result?.created === true
                    ? "Config created"
                    : ps4ResultChanged
                      ? "Config updated"
                      : "Config generation skipped",
                percent: 100,
              });
            } catch (err) {
              ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: task?.title || appid || npcommid,
                phase: "failed",
                detail: err?.message || "Config generation failed",
                percent: 100,
              });
              notifyWarn(
                `PS4 trophy parse failed "${task?.schemaDir || npcommid}": ${err.message}`,
              );
            }
          };
          if (bootMode) {
            await runWithConcurrency(
              ps4Tasks,
              BOOT_SCAN_CONCURRENCY,
              handleModernPs4Set,
            );
          } else {
            for (
              let taskIndex = 0;
              taskIndex < ps4Tasks.length;
              taskIndex += 1
            ) {
              await handleModernPs4Set(ps4Tasks[taskIndex], taskIndex);
            }
          }
          if (ps4AppIds.size) {
            await indexExistingConfigsSync();
            await invalidateDashboardSummaryForSchemaResults(
              ps4SchemaResults,
              "shadps4-schema-updated",
            );
            if (bootMode) {
              await attachSaveWatchersBatched(ps4AppIds, {
                suppressInitialNotify,
                ...attachSeedOptions,
              });
            } else {
              await attachSaveWatchersBatched(ps4AppIds, {
                suppressInitialNotify,
                batchDelayMs: BOOT_ATTACH_DELAY_MS,
                ...attachSeedOptions,
              });
            }
            if (ps4Changed) {
              broadcastAll("configs:changed");
              broadcastAll("refresh-achievements-table");
            }
          }
          ps4BatchProgress.finish("success", "Config generation completed");
        }

        const ps4Dirs = await discoverPs4TrophyDirsUnder(
          scanBase,
          6,
          yieldIfNeeded,
          shouldSkipPath,
        );
        if (ps4Dirs.length) {
          const schemaRoot = path.join(configsDir, "schema");
          const ps4AppIds = new Set();
          let ps4Changed = false;
          const ps4SchemaResults = [];
          const ps4Tasks = ps4Dirs.map((trophyDir, taskIndex) => ({
            trophyDir,
            appid:
              getLegacyPs4AppIdFromTrophyDir(trophyDir) ||
              path.basename(path.dirname(path.dirname(trophyDir))),
            npcommid: readPs4NpCommIdFromTrophyDir(trophyDir),
            __taskIndex: taskIndex,
          }));
          const ps4BatchProgress = createGenerationBatchReporter(ps4Tasks, {
            rootLabel: path.basename(rootPath || scanBase || "") || "",
            fallbackItemName: "PS4",
            defaultDetail: "Parsing PS4 trophies",
            deferStartUntilVisible: bootMode === true,
          });
          ps4BatchProgress.start();
          const handlePs4Dir = async (task, taskIndex) => {
            const resolvedTaskIndex = Number.isInteger(taskIndex)
              ? taskIndex
              : Number.isInteger(task?.__taskIndex)
                ? task.__taskIndex
                : -1;
            const trophyDir = task?.trophyDir || "";
            const appid = String(
              task?.appid ||
                getLegacyPs4AppIdFromTrophyDir(trophyDir) ||
                path.basename(path.dirname(path.dirname(trophyDir))),
            ).trim();
            const npcommid = String(task?.npcommid || "").trim();
            if (
              !appid ||
              isAppIdBlacklisted(appid, "shadps4", blacklistState) ||
              ps4AppIds.has(appid) ||
              modernPs4ProcessedAppIds.has(appid) ||
              (npcommid &&
                modernPs4ProcessedNpCommIds.has(npcommid.toLowerCase()))
            ) {
              ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: appid,
                phase: "skipped",
                detail: "Config generation skipped",
                percent: 100,
              });
              return;
            }
            try {
              ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: appid,
                phase: bootMode ? "preparing" : "generatingSchema",
                detail: bootMode
                  ? "Checking PS4 trophies"
                  : "Parsing PS4 trophies",
                percent: bootMode ? 5 : 15,
              });
              const result = await generateConfigFromPs4Dir(
                trophyDir,
                configsDir,
                {
                  schemaRoot,
                  appid,
                  npcommid,
                  bootMode,
                },
              );
              if (!result || result.skipped) {
                ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                  appid,
                  itemName: result?.name || appid,
                  phase: "skipped",
                  detail: "Config generation skipped",
                  percent: 100,
                });
                return;
              }
              const ps4ResultChanged =
                result?.created === true ||
                result?.schemaUpdated === true ||
                result?.configUpdated === true;
              if (ps4ResultChanged) ps4Changed = true;
              ps4SchemaResults.push(result);
              if (
                (result.created || result.schemaUpdated) &&
                bootMode &&
                typeof onSeedCache === "function"
              ) {
                const snapshot = result.snapshot;
                if (snapshot && Object.keys(snapshot).length) {
                  try {
                    onSeedCache({
                      appid: String(result.appid),
                      configName: result.name || String(result.appid),
                      platform: result.platform || null,
                      savePath: result.save_path || null,
                      snapshot,
                    });
                  } catch {}
                }
              }
              ps4AppIds.add(String(result.appid));
              knownAppIds.add(String(result.appid));
              ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid: String(result.appid || appid),
                itemName: result?.name || result?.displayName || appid,
                phase: ps4ResultChanged ? "completed" : "skipped",
                detail:
                  result?.created === true
                    ? "Config created"
                    : ps4ResultChanged
                      ? "Config updated"
                      : "Config generation skipped",
                percent: 100,
              });
            } catch (err) {
              ps4BatchProgress.updateTask(task, resolvedTaskIndex, {
                appid,
                itemName: appid,
                phase: "failed",
                detail: err?.message || "Config generation failed",
                percent: 100,
              });
              notifyWarn(
                `PS4 trophy parse failed "${trophyDir}": ${err.message}`,
              );
            }
          };
          if (bootMode) {
            await runWithConcurrency(
              ps4Tasks,
              BOOT_SCAN_CONCURRENCY,
              handlePs4Dir,
            );
          } else {
            for (
              let taskIndex = 0;
              taskIndex < ps4Tasks.length;
              taskIndex += 1
            ) {
              await handlePs4Dir(ps4Tasks[taskIndex], taskIndex);
            }
          }
          if (ps4AppIds.size) {
            await indexExistingConfigsSync();
            await invalidateDashboardSummaryForSchemaResults(
              ps4SchemaResults,
              "shadps4-schema-updated",
            );
            if (bootMode) {
              await attachSaveWatchersBatched(ps4AppIds, {
                suppressInitialNotify,
                ...attachSeedOptions,
              });
            } else {
              await attachSaveWatchersBatched(ps4AppIds, {
                suppressInitialNotify,
                batchDelayMs: BOOT_ATTACH_DELAY_MS,
                ...attachSeedOptions,
              });
            }
            if (ps4Changed) {
              broadcastAll("configs:changed");
              broadcastAll("refresh-achievements-table");
            }
          }
          ps4BatchProgress.finish("success", "Config generation completed");
          return;
        }

        if (isShadPs4ScanRoot) {
          // shadPS4 roots contain numeric user folders under home/<userId>.
          // Do not let the generic Steam/GOG numeric fallback treat them as app IDs.
          return;
        }

        // Steam official appcache (UserGameStatsSchema_*.bin)
        try {
          const normScanBase = String(scanBase)
            .replace(/[\\/]+/g, path.sep)
            .toLowerCase();
          const steamStatsSuffix = `${path.sep}steam${path.sep}appcache${path.sep}stats`;
          const steamRootSuffix = `${path.sep}steam`;
          const isSteamStatsRoot =
            specializedRootProfile?.key === "steam-official" ||
            normScanBase.endsWith(steamStatsSuffix);
          const isSteamRoot = normScanBase.endsWith(steamRootSuffix);
          const isSteamCacheRoot =
            isSteamRoot ||
            normScanBase.includes(
              `${path.sep}steam${path.sep}appcache${path.sep}`,
            );
          const steamStatsRoot = isSteamStatsRoot
            ? scanBase
            : isSteamRoot
              ? path.join(scanBase, "appcache", "stats")
              : null;

          if (
            isSteamCacheRoot &&
            (!steamStatsRoot || !fs.existsSync(steamStatsRoot))
          ) {
            // Only accept Steam official schema bins from appcache/stats
            return;
          }

          const steamScanBase = steamStatsRoot || scanBase;
          const entries = await fsp.readdir(steamScanBase);
          const schemaBins = entries.filter(
            (f) =>
              /^UserGameStatsSchema_\d+\.bin$/i.test(f) &&
              !shouldSkipPath(path.join(steamScanBase, f)),
          );
          if (schemaBins.length) {
            const steamIds = new Set();
            let steamChanged = false;
            let steamBatchFailed = false;
            const steamSchemaResults = [];
            const steamTasks = schemaBins.map((bin, index) => {
              const schemaBinPath = path.join(steamScanBase, bin);
              const schemaInfo = parseSteamOfficialBinInfo(schemaBinPath);
              return {
                index,
                bin,
                appid: schemaInfo?.appid ? String(schemaInfo.appid) : "",
                forcePlatform: "steam-official",
                schemaBinPath,
                schemaInfo,
              };
            });
            const steamBatchProgress = createGenerationBatchReporter(
              steamTasks,
              {
                rootLabel: path.basename(steamScanBase || "") || "",
                fallbackItemName: path.basename(steamScanBase || "") || "",
                deferStartUntilVisible: true,
                usePhaseOnlyDetails: true,
              },
            );
            const handleSchemaBin = async (task) => {
              const schemaBinPath = task.schemaBinPath;
              const schemaInfo = task.schemaInfo;
              const appidFromBin = schemaInfo?.appid
                ? String(schemaInfo.appid)
                : "";
              if (
                appidFromBin &&
                isAppIdBlacklisted(
                  appidFromBin,
                  "steam-official",
                  blacklistState,
                )
              ) {
                pendingSteamOfficial.delete(appidFromBin);
                watcherLogger.info("steam-official:skip-blacklisted", {
                  appid: appidFromBin,
                  source: "root-scan",
                });
                steamBatchProgress.updateTask(task, task.index, {
                  appid: appidFromBin,
                  itemName: appidFromBin,
                  phase: "skipped",
                  detail: "blacklisted",
                });
                return;
              }
              if (
                bootMode &&
                appidFromBin &&
                shouldSkipSteamOfficialGeneration(appidFromBin)
              ) {
                steamIds.add(appidFromBin);
                knownAppIds.add(appidFromBin);
                return;
              }
              let result = null;
              try {
                result = await generateConfigFromAppcacheBin(
                  steamScanBase,
                  schemaBinPath,
                  configsDir,
                  {
                    bootMode,
                    preferredAccountId: getPreferredSteamOfficialAccountId(),
                    shouldSkipAppId: (candidateAppId) =>
                      isAppIdBlacklisted(candidateAppId, "steam-official"),
                    onGenerationProgress: (progress = {}) => {
                      steamBatchProgress.updateTask(task, task.index, progress);
                    },
                  },
                );
              } catch (err) {
                steamBatchFailed = true;
                steamBatchProgress.finish("failed", err?.message || "");
                throw err;
              }
              if (!result) return;
              if (result.skipped) {
                steamBatchProgress.updateTask(task, task.index, {
                  appid: appidFromBin || result.appid || "",
                  itemName: appidFromBin || result.appid || task.bin,
                  phase: "skipped",
                  detail: result.reason || "blacklisted",
                });
                return;
              }
              const resultAppId = String(result.appid);
              if (
                isAppIdBlacklisted(
                  resultAppId,
                  "steam-official",
                  blacklistState,
                )
              ) {
                return;
              }
              if (
                result.created ||
                result.schemaUpdated ||
                result.configUpdated
              ) {
                steamBatchProgress.settleTask(task, task.index, result);
              }
              steamIds.add(resultAppId);
              knownAppIds.add(resultAppId);
              steamSchemaResults.push(result);
              if (
                result.created ||
                result.schemaUpdated ||
                result.configUpdated
              ) {
                steamChanged = true;
              }
              if (
                bootMode &&
                (result.created || result.schemaUpdated) &&
                typeof onSeedCache === "function"
              ) {
                const snapshot = result.snapshot;
                if (snapshot && Object.keys(snapshot).length) {
                  try {
                    onSeedCache({
                      appid: resultAppId,
                      configName: result.name || resultAppId,
                      platform: result.platform || null,
                      savePath: result.save_path || null,
                      snapshot,
                    });
                  } catch {}
                }
              }
            };
            if (bootMode) {
              await runWithConcurrency(
                steamTasks,
                BOOT_SCAN_CONCURRENCY,
                handleSchemaBin,
              );
            } else {
              for (const task of steamTasks) {
                await handleSchemaBin(task);
              }
            }
            if (!steamBatchFailed) {
              steamBatchProgress.finish("success", "");
            }
            if (steamIds.size) {
              await indexExistingConfigsSync();
              await invalidateDashboardSummaryForSchemaResults(
                steamSchemaResults,
                "steam-official-schema-updated",
              );
              if (bootMode) {
                await attachSaveWatchersBatched(steamIds, {
                  suppressInitialNotify,
                  ...attachSeedOptions,
                });
              } else {
                await attachSaveWatchersBatched(steamIds, {
                  suppressInitialNotify,
                  batchDelayMs: BOOT_ATTACH_DELAY_MS,
                  ...attachSeedOptions,
                });
              }
              if (steamChanged) {
                broadcastAll("configs:changed");
                broadcastAll("refresh-achievements-table");
              }
            }
            // handled; avoid falling into generic numeric scan to prevent double-generate
            return;
          }
        } catch {}

        const eaLogsRoots = resolveEaOfficialLogsRoots(scanBase);
        if (eaLogsRoots.length) {
          let achievementSets = [];
          const seenAchievementSets = new Set();
          for (const logsRoot of eaLogsRoots) {
            try {
              const entries = listEaOfficialAchievementSets(logsRoot, { sourceContexts });
              for (const entry of entries) {
                const key = `${String(entry?.appid || "")}:${String(
                  entry?.achievementSet || "",
                )}`.toLowerCase();
                if (!key || seenAchievementSets.has(key)) continue;
                seenAchievementSets.add(key);
                achievementSets.push(entry);
              }
            } catch (err) {
              watcherLogger.warn("ea-official:scan-failed", {
                root: logsRoot,
                error: err?.message || String(err),
              });
            }
          }

          const entriesByAppId = new Map();
          for (const entry of achievementSets) {
            const productId = String(entry?.appid || "").trim();
            if (
              !productId ||
              isAppIdBlacklisted(productId, "ea-official", blacklistState)
            ) {
              continue;
            }
            const existingOfficial =
              getConfigMetas(productId).find((meta) =>
                isEaOfficialMeta(meta),
              ) || null;
            const current =
              existingOfficial &&
              String(existingOfficial.ea_achievement_set || "").trim() ===
                String(entry.achievementSet || "").trim();
            const previous = entriesByAppId.get(productId);
            if (
              !previous ||
              current ||
              Number(entry.order || 0) > Number(previous.order || 0)
            ) {
              entriesByAppId.set(productId, entry);
            }
          }

          for (const entry of entriesByAppId.values()) {
            const productId = String(entry.appid || "").trim();
            const logsRoot =
              entry.logsRoot || path.dirname(entry.logFilePath || "");
            const normalizedPath = normalizeObservedPath(logsRoot, productId);
            const pendingSet = pendingSavePathIndex.get(productId);
            const knownPaths = configSavePathIndex.get(productId);
            const alreadyTracked =
              normalizedPath &&
              ((knownPaths && knownPaths.has(normalizedPath)) ||
                (pendingSet && pendingSet.has(normalizedPath)));
            const hasOfficialVariant = hasPlatformVariant(
              productId,
              "ea-official",
            );
            knownAppIds.add(productId);
            if (alreadyTracked && hasOfficialVariant) continue;

            generationTasks.push({
              appid: productId,
              forcePlatform: "ea-official",
              appDir: logsRoot,
              normalizedPath,
              allowExistingVariant: hasOfficialVariant,
              __savePathOverride: logsRoot,
              __eaAchievementSet: entry.achievementSet || null,
              __eaLogFile: entry.logFilePath || null,
              __eaGameName: entry.gameName || null,
            });
            if (normalizedPath) markPendingSavePath(productId, normalizedPath);
          }

          if (generationTasks.length === 0) {
            return;
          }
        }

        const ubisoftSpoolRoots = resolveUbisoftSpoolRoots(scanBase);
        if (!eaLogsRoots.length && ubisoftSpoolRoots.length) {
          let spoolEntries = [];
          const seenSpoolFiles = new Set();
          for (const spoolRoot of ubisoftSpoolRoots) {
            try {
              const entries = listUbisoftOfficialSpoolEntries(spoolRoot);
              for (const entry of entries) {
                const key = String(entry?.spoolFilePath || "").toLowerCase();
                if (!key || seenSpoolFiles.has(key)) continue;
                seenSpoolFiles.add(key);
                spoolEntries.push(entry);
              }
            } catch (err) {
              watcherLogger.warn("ubisoft-official:scan-failed", {
                root: spoolRoot,
                error: err?.message || String(err),
              });
            }
          }

          const entriesByAppId = new Map();
          for (const entry of spoolEntries) {
            const productId = String(entry?.appid || "").trim();
            if (
              !productId ||
              isAppIdBlacklisted(productId, "ubisoft-official", blacklistState)
            ) {
              continue;
            }
            const existingOfficial =
              getConfigMetas(productId).find((meta) =>
                isUbisoftOfficialMeta(meta),
              ) || null;
            const current =
              existingOfficial &&
              existingOfficial.ubisoft_user_id === entry.userId;
            if (!entriesByAppId.has(productId) || current) {
              entriesByAppId.set(productId, entry);
            }
          }

          for (const entry of entriesByAppId.values()) {
            const productId = String(entry.appid || "").trim();
            const normalizedPath = normalizeObservedPath(
              entry.spoolDir,
              productId,
            );
            const pendingSet = pendingSavePathIndex.get(productId);
            const knownPaths = configSavePathIndex.get(productId);
            const alreadyTracked =
              normalizedPath &&
              ((knownPaths && knownPaths.has(normalizedPath)) ||
                (pendingSet && pendingSet.has(normalizedPath)));
            const hasOfficialVariant = hasPlatformVariant(
              productId,
              "ubisoft-official",
            );
            knownAppIds.add(productId);
            if (alreadyTracked && hasOfficialVariant) continue;

            generationTasks.push({
              appid: productId,
              forcePlatform: "ubisoft-official",
              appDir: entry.spoolDir,
              normalizedPath,
              allowExistingVariant: hasOfficialVariant,
              __savePathOverride: entry.spoolDir,
              __ubisoftUserId: entry.userId || null,
              __ubisoftSpoolFile: entry.spoolFilePath || null,
            });
            if (normalizedPath) markPendingSavePath(productId, normalizedPath);
          }

          if (generationTasks.length === 0) {
            return;
          }
        }

        if (!eaLogsRoots.length && !ubisoftSpoolRoots.length) {
          const gogGalaxyApplicationRoots =
            resolveGogGalaxyApplicationsRoots(scanBase);
          if (gogGalaxyApplicationRoots.length) {
            let gameplayEntries = [];
            const seenGameplayDb = new Set();
            for (const applicationsRoot of gogGalaxyApplicationRoots) {
              try {
                const entries =
                  listGogOfficialGameplayEntries(applicationsRoot, { sourceContexts });
                for (const entry of entries) {
                  const dbPath = String(entry?.gameplayDbPath || "");
                  const key = process.platform === "win32" ? dbPath.toLowerCase() : dbPath;
                  if (!key || seenGameplayDb.has(key)) continue;
                  seenGameplayDb.add(key);
                  gameplayEntries.push(entry);
                }
              } catch (err) {
                watcherLogger.warn("gog-official:scan-failed", {
                  root: applicationsRoot,
                  error: err?.message || String(err),
                });
              }
            }

            const entriesByProduct = new Map();
            for (const entry of gameplayEntries) {
              const productId = String(entry?.productId || "").trim();
              if (
                !productId ||
                isAppIdBlacklisted(productId, "gog-official", blacklistState)
              ) {
                continue;
              }
              const existingOfficial =
                getConfigMetas(productId).find((meta) =>
                  isGogOfficialMeta(meta),
                ) || null;
              const current =
                existingOfficial &&
                existingOfficial.gog_client_id === entry.clientId &&
                existingOfficial.gog_user_id === entry.userId;
              if (!entriesByProduct.has(productId) || current) {
                entriesByProduct.set(productId, entry);
              }
            }

            for (const entry of entriesByProduct.values()) {
              const productId = String(entry.productId || "").trim();
              const normalizedPath = normalizeObservedPath(
                entry.gameplayDir,
                productId,
              );
              const pendingSet = pendingSavePathIndex.get(productId);
              const knownPaths = configSavePathIndex.get(productId);
              const alreadyTracked =
                normalizedPath &&
                ((knownPaths && knownPaths.has(normalizedPath)) ||
                  (pendingSet && pendingSet.has(normalizedPath)));
              const hasOfficialVariant = hasPlatformVariant(
                productId,
                "gog-official",
              );
              knownAppIds.add(productId);
              if (alreadyTracked && hasOfficialVariant) continue;

              generationTasks.push({
                appid: productId,
                forcePlatform: "gog-official",
                appDir: path.dirname(entry.gameplayDir),
                normalizedPath,
                allowExistingVariant: hasOfficialVariant,
                __savePathOverride: entry.gameplayDir,
                __gogName: entry.title || null,
                __gogClientId: entry.clientId || null,
                __gogUserId: entry.userId || null,
                __gogGameplayDbPath: entry.gameplayDbPath || null,
                __sourceContext: entry.sourceContext || null,
              });
              if (normalizedPath)
                markPendingSavePath(productId, normalizedPath);
            }

            if (generationTasks.length === 0) {
              return;
            }
          } else {
            // Prefer GOG .info detection: if found, ignore other numeric folders under this root
            gogInfoFound = await findGogInfoAppId(
              scanBase,
              6,
              yieldIfNeeded,
              shouldSkipPath,
            ).catch(() => null);
            if (gogInfoFound) {
              const gogId = String(gogInfoFound.appid || "").trim();
              if (gogId && !isAppIdBlacklisted(gogId, "gog", blacklistState)) {
                const shippingDir = await findShippingExeDir(
                  scanBase,
                  6,
                  shouldSkipPath,
                );
                const saveRoot =
                  shippingDir || gogInfoFound.baseDir || scanBase;
                const normalizedPath = normalizeObservedPath(saveRoot, gogId);
                generationTasks.push({
                  appid: gogId,
                  forcePlatform: "gog",
                  appDir: gogInfoFound.baseDir || scanBase,
                  normalizedPath,
                  __savePathOverride: saveRoot,
                  __gogName: gogInfoFound.name || null,
                  __gogLaunchMetadata: gogInfoFound.launchMetadata || null,
                });
                if (normalizedPath) markPendingSavePath(gogId, normalizedPath);
              }
            }

            // If no GOG .info, fall back to numeric discovery (with Epic container handling)
            const nemirtingasInfo = resolveNemirtingasBaseInfo(rootPath);
            const nemirtingasDiscoveredMap =
              !gogInfoFound &&
              (await discoverNemirtingasAppIds(rootPath, shouldSkipPath));
            const shouldFallbackNemirtingas =
              nemirtingasDiscoveredMap instanceof Map &&
              nemirtingasDiscoveredMap.size === 0;
            nemirtingasDiscoveryPlatform =
              nemirtingasDiscoveredMap instanceof Map &&
              nemirtingasDiscoveredMap.size > 0
                ? nemirtingasInfo?.platform || null
                : null;
            discoveredMap =
              nemirtingasDiscoveredMap !== null &&
              !shouldFallbackNemirtingas
                ? nemirtingasDiscoveredMap
                : !gogInfoFound
                  ? await discoverAppIdsUnder(
                      scanBase,
                      6,
                      yieldIfNeeded,
                      shouldSkipPath,
                    )
                  : null;
            discovered = discoveredMap
              ? Array.from(discoveredMap.keys()).map((id) => String(id))
              : [];
          }
        }
      } else {
        discoveredMap = await discoverImmediateAppIdsUnder(
          scanBase,
          yieldIfNeeded,
          shouldSkipPath,
        );
        discovered = Array.from(discoveredMap.keys()).map((id) => String(id));
        watcherLogger.info("scan-root:strict-mode", {
          root: scanBase,
          profile: strictRootProfile.key,
          discovered: discovered.length,
        });
      }

      if (gogInfoFound && generationTasks.length === 0) {
        scanTelemetry.discovered = discovered.length;
        // GOG detected but blacklisted or invalid ID; skip further processing
        return;
      }

      scanTelemetry.discovered = runeUplayRootInfo
        ? runeUplayDiscoveredCount
        : discovered.length;

      for (const id of discovered) {
        try {
          if (shouldIgnoreDiscoveredId(id)) continue;
          const appDir = discoveredMap.get(id) || null;
          if (appDir && shouldSkipPath(appDir)) continue;
          const normalizedDir = normalizeObservedPath(appDir, id);
          const pendingSet = pendingSavePathIndex.get(id);
          const knownPaths = configSavePathIndex.get(id);
          const alreadyTracked =
            normalizedDir &&
            ((knownPaths && knownPaths.has(normalizedDir)) ||
              (pendingSet && pendingSet.has(normalizedDir)));

          if (!existingConfigIds.has(id)) {
            const discoveredPlatform =
              nemirtingasDiscoveryPlatform || strictRootPlatform;
            const autoInflightKey = `${String(id)}:${discoveredPlatform || "auto"}`;
            if (
              inflightAppIds.has(autoInflightKey) ||
              wasObservedGenerationVariantRecent(id, discoveredPlatform)
            ) {
              continue;
            }
            const blacklistDecision = getGenerationBlacklistPreflight(id, discoveredPlatform, blacklistState);
            if (blacklistDecision.skip) {
              watcherLogger.info("watcher:scan-skip-blacklisted", { ...blacklistDecision.result, root: rootPath, path: appDir });
              continue;
            }
            if (alreadyTracked) continue;
            brandNewIds.push(id);
            generationTasks.push({
              appid: id,
              forcePlatform: discoveredPlatform,
              appDir,
              normalizedPath: normalizedDir,
            });
            if (normalizedDir) markPendingSavePath(id, normalizedDir);
            continue;
          }

          const targetPlatform =
            nemirtingasDiscoveryPlatform ||
            strictRootPlatform ||
            determineAlternatePlatform(id);
          const targetPlatformAlreadyTracked = strictRootPlatform
            ? getConfigMetas(id).some(
                (meta) =>
                  (normalizePlatform(meta?.platform) || "steam") ===
                    strictRootPlatform &&
                  getMetaNormalizedSavePath(meta) === normalizedDir,
              )
            : alreadyTracked;
          if (
            !normalizedDir ||
            targetPlatformAlreadyTracked ||
            !targetPlatform
          ) {
            continue;
          }
          if (isAppIdBlacklisted(id, targetPlatform, blacklistState)) continue;
          const targetInflightKey = `${String(id)}:${targetPlatform || "auto"}`;
          if (
            inflightAppIds.has(targetInflightKey) ||
            wasObservedGenerationVariantRecent(id, targetPlatform)
          ) {
            continue;
          }
          if (
            strictRootProfile?.key === "universelan" &&
            targetPlatform === "gog"
          ) {
            const activeExistingMeta = getConfigMetas(id).find(
              (meta) =>
                (normalizePlatform(meta?.platform) || "steam") === "gog" &&
                getMetaNormalizedSavePath(meta) !== normalizedDir &&
                hasActiveUniverseLanSaveSource(meta),
            );
            if (activeExistingMeta) {
              watcherLogger.info(
                "universelan:global-root-preserve-active-config",
                {
                  appid: id,
                  configName: activeExistingMeta.name || null,
                  currentPath: activeExistingMeta.save_path || null,
                  discoveredPath: appDir,
                },
              );
              continue;
            }
          }
          watcherLogger.info("watcher:force-platform-new-path", {
            appid: id,
            target: targetPlatform,
            path: normalizedDir,
          });
          generationTasks.push({
            appid: id,
            forcePlatform: targetPlatform,
            appDir,
            normalizedPath: normalizedDir,
            // UniverseLAN can move a game from its legacy game-local layout
            // to the canonical global ProductID directory while keeping the
            // same GOG identity. Allow the existing GOG config to be relinked
            // instead of leaving its save_path on the inactive legacy path.
            allowExistingVariant:
              strictRootProfile?.key === "universelan" &&
              targetPlatform === "gog",
            __savePathOverride:
              strictRootProfile?.key === "universelan" &&
              targetPlatform === "gog"
                ? appDir
                : null,
          });
          markPendingSavePath(id, normalizedDir);
        } finally {
          if (yieldIfNeeded) await yieldIfNeeded();
        }
      }

      if (isNemirtingasRoot && generationTasks.length === 0) {
        for (const id of discovered) {
          if (
            !isAppIdBlacklisted(
              id,
              nemirtingasDiscoveryPlatform,
              blacklistState,
            )
          ) {
            knownAppIds.add(id);
          }
        }
        return;
      }

      // Tenoke/GOG info/UniverseLAN fallback: if nothing to generate, try to discover deeper
      tenokeFound = null;
      if (
        !strictRootProfile &&
        !isNemirtingasRoot &&
        generationTasks.length === 0
      ) {
        tenokeFound = await findTenokeAppId(
          scanBase,
          6,
          yieldIfNeeded,
          shouldSkipPath,
        ).catch(() => null);
        const gogInfoFound = await findGogInfoAppId(
          scanBase,
          6,
          yieldIfNeeded,
          shouldSkipPath,
        ).catch(() => null);
        const universeFound = await findUniverseLanAppId(
          scanBase,
          6,
          yieldIfNeeded,
          shouldSkipPath,
        ).catch(() => null);
        if (!tenokeFound && !gogInfoFound && !universeFound) {
          for (const id of discovered) {
            if (!isAppIdBlacklisted(id, null, blacklistState)) {
              knownAppIds.add(id);
            }
            if (yieldIfNeeded) await yieldIfNeeded();
          }
          return;
        }
        if (tenokeFound) {
          const tenokeId = String(tenokeFound.appid || "").trim();
          if (tenokeId && !isAppIdBlacklisted(tenokeId, null, blacklistState)) {
            const shippingDir = await findShippingExeDir(
              scanBase,
              6,
              shouldSkipPath,
            );
            const saveRoot = shippingDir || tenokeFound.baseDir || scanBase;
            tenokeIds.add(tenokeId);
            const normalizedRoot = normalizeObservedPath(saveRoot, tenokeId);
            generationTasks.push({
              appid: tenokeId,
              forcePlatform: null,
              appDir: tenokeFound.baseDir || scanBase,
              normalizedPath: normalizedRoot,
              __tenoke: true,
              __savePathOverride: saveRoot,
              __emu: "tenoke",
            });
            markPendingSavePath(
              tenokeId,
              normalizeObservedPath(saveRoot, tenokeId),
            );
          }
        }
        if (gogInfoFound) {
          const gogId = String(gogInfoFound.appid || "").trim();
          if (gogId && !isAppIdBlacklisted(gogId, "gog", blacklistState)) {
            const shippingDir = await findShippingExeDir(
              scanBase,
              6,
              shouldSkipPath,
            );
            const saveRoot = shippingDir || gogInfoFound.baseDir || scanBase;
            generationTasks.push({
              appid: gogId,
              forcePlatform: "gog",
              appDir: gogInfoFound.baseDir || scanBase,
              normalizedPath: normalizeObservedPath(saveRoot, gogId),
              __savePathOverride: saveRoot,
              __gogName: gogInfoFound.name || null,
              __gogLaunchMetadata: gogInfoFound.launchMetadata || null,
            });
            markPendingSavePath(gogId, normalizeObservedPath(saveRoot, gogId));
          }
        } else if (universeFound) {
          const uniId = String(universeFound.appid || "").trim();
          if (uniId && !isAppIdBlacklisted(uniId, "gog", blacklistState)) {
            const shippingDir = await findShippingExeDir(
              scanBase,
              6,
              shouldSkipPath,
            );
            const saveRoot = shippingDir || universeFound.baseDir || scanBase;
            generationTasks.push({
              appid: uniId,
              forcePlatform: "gog",
              appDir: universeFound.baseDir || scanBase,
              normalizedPath: normalizeObservedPath(saveRoot, uniId),
              __savePathOverride: saveRoot,
            });
            markPendingSavePath(uniId, normalizeObservedPath(saveRoot, uniId));
          }
        }
      }

      for (let index = generationTasks.length - 1; index >= 0; index -= 1) {
        const task = generationTasks[index];
        const blacklistDecision = getGenerationBlacklistPreflight(task.appid, task.forcePlatform);
        if (blacklistDecision.skip) {
          if (task.normalizedPath) clearPendingSavePath(task.appid, task.normalizedPath);
          watcherLogger.info("watcher:scan-skip-blacklisted", { ...blacklistDecision.result, root: rootPath, path: task.appDir || null });
          generationTasks.splice(index, 1);
          continue;
        }
        const taskPath =
          task?.normalizedPath ||
          task?.__savePathOverride ||
          task?.appDir ||
          null;
        if (!taskPath || !shouldSkipPath(taskPath)) continue;
        watcherLogger.info("watcher:scan-skip-blocked-path", {
          appid: String(task?.appid || ""),
          platform: task?.forcePlatform || null,
          path: taskPath,
        });
        if (task?.normalizedPath) {
          clearPendingSavePath(task.appid, task.normalizedPath);
        }
        generationTasks.splice(index, 1);
      }

      scanTelemetry.generationTasks = generationTasks.length;
      if (opts.skipGenericGeneration === true) {
        if (generationTasks.length > 0) {
          watcherLogger.warn("watcher:scan-generation-deferred", {
            root: normalizePrefPath(rootPath),
            tasks: generationTasks.length,
            reason: "generation-prerequisites-unavailable",
            scanReason: String(opts.scanReason || "") || null,
          });
        }
        clearPendingForTasks(generationTasks);
      } else if (typeof generateConfigForAppId === "function") {
        for (let index = generationTasks.length - 1; index >= 0; index -= 1) {
          const task = generationTasks[index];
          if (
            !configDeletionGuard.isSuppressed(task?.appid, {
              platform: task?.forcePlatform,
            })
          ) {
            continue;
          }
          watcherLogger.info("watcher:scan-skip-config-deleting", {
            appid: String(task?.appid || ""),
            platform: task?.forcePlatform || null,
            root: rootPath,
          });
          if (task?.normalizedPath) {
            clearPendingSavePath(task.appid, task.normalizedPath);
          }
          generationTasks.splice(index, 1);
        }
        let generatedIds = new Set();
        const createdGenerationTasks = [];
        const batchProgress =
          generationTasks.length > 0
            ? createGenerationBatchReporter(generationTasks, {
                rootLabel: path.basename(rootPath || "") || "",
                fallbackItemName: path.basename(rootPath || "") || "",
                defaultDetail: "Preparing config generation",
              })
            : null;
        rootBatchProgress = batchProgress;
        pauseDashboardPoll(true, scanPollOwner);
        batchProgress?.start();

        if (bootMode) {
          generatedIds = new Set();
          const batchableTasks =
            typeof generateConfigsForAppIds === "function"
              ? generationTasks.filter(isBootBatchableGenerationTask)
              : [];
          const singleTasks =
            batchableTasks.length > 0
              ? generationTasks.filter(
                  (task) => !isBootBatchableGenerationTask(task),
                )
              : generationTasks;
          if (batchableTasks.length > 0) {
            try {
              const finishBatchGenerationActivities = batchableTasks
                .map((task) =>
                  configDeletionGuard.tryStartGeneration(task.appid, {
                    platform: task?.forcePlatform,
                  }),
                )
                .filter(Boolean);
              let batchResult;
              try {
                batchResult = await generateConfigsForAppIds(
                  batchableTasks,
                  configsDir,
                  {
                    generationId: scanGenerationId,
                    bootMode,
                    sourceContexts,
                    onSeedCache,
                    onTaskProgress: (task, taskIndex, progress) => {
                      batchProgress?.updateTask(task, taskIndex, progress);
                    },
                    onTaskSettled: (task, taskIndex, result) => {
                      batchProgress?.settleTask(task, taskIndex, result);
                    },
                  },
                );
              } finally {
                for (const finishActivity of finishBatchGenerationActivities) {
                  finishActivity();
                }
              }
              for (const id of batchResult?.generated || []) {
                generatedIds.add(String(id));
              }
            } catch (err) {
              if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(err?.code)) throw err;
              watcherLogger.warn("watcher:generate-batch-failed", {
                error: err?.message || String(err),
                code: err?.code,
                sourceContext: err?.details,
                count: batchableTasks.length,
              });
              const fallbackIds = await generateIdsThrottled(batchableTasks, {
                generationId: scanGenerationId,
                onTaskProgress: (task, taskIndex, progress) => {
                  batchProgress?.updateTask(task, taskIndex, progress);
                },
                onTaskSettled: (task, taskIndex, result) => {
                  batchProgress?.settleTask(task, taskIndex, result);
                },
              });
              for (const id of fallbackIds) {
                generatedIds.add(String(id));
              }
            }
          }
          const singleGeneratedIds = await generateIdsThrottled(singleTasks, {
            generationId: scanGenerationId,
            onTaskProgress: (task, taskIndex, progress) => {
              batchProgress?.updateTask(task, taskIndex, progress);
            },
            onTaskSettled: (task, taskIndex, result) => {
              batchProgress?.settleTask(task, taskIndex, result);
            },
          });
          for (const id of singleGeneratedIds) {
            generatedIds.add(String(id));
          }
        } else {
          generatedIds = new Set();
          for (
            let taskIndex = 0;
            taskIndex < generationTasks.length;
            taskIndex += 1
          ) {
            const task = generationTasks[taskIndex];
            let generationResult;
            try {
              generationResult = await generateOneAppId(
                task.appid,
                task.appDir || null,
                {
                  generationId: scanGenerationId,
                  forcePlatform: task.forcePlatform,
                  normalizedSavePath: task.normalizedPath || "",
                  skipPostIndex: true,
                  allowExistingVariant: task.allowExistingVariant === true,
                  __savePathOverride: task.__savePathOverride || null,
                  __gogClientId: task.__gogClientId || null,
                  __gogUserId: task.__gogUserId || null,
                  __gogGameplayDbPath: task.__gogGameplayDbPath || null,
                  __sourceContext: task.__sourceContext || null,
                  __ubisoftUserId: task.__ubisoftUserId || null,
                  __ubisoftSpoolFile: task.__ubisoftSpoolFile || null,
                  __eaAchievementSet: task.__eaAchievementSet || null,
                  __eaLogFile: task.__eaLogFile || null,
                  __eaGameName: task.__eaGameName || null,
                  __emu: task.__emu || null,
                  onGenerationProgress: (progress) => {
                    batchProgress?.updateTask(task, taskIndex, progress);
                  },
                },
              );
            } catch (error) {
              if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(error?.code)) throw error;
              generationResult = { appid: task.appid, platform: task.forcePlatform || null,
                status: "technical-error", failed: true, created: false, error: String(error.message || error),
                code: error.code, sourceContext: error.details };
              watcherLogger.warn("watcher:generate-task-failed", generationResult);
            }
            batchProgress?.settleTask(task, taskIndex, generationResult);
            if (generationResult?.created === true) {
              generatedIds.add(String(task.appid));
              createdGenerationTasks.push(task);
            }
          }
        }

        const createdAny = generatedIds.size > 0;
        if (createdAny) {
          await indexExistingConfigsSync();

          const createdTaskInfoByMetaName = new Map();
          for (const task of createdGenerationTasks) {
            const createdMeta = findConfigMetaForGeneration(
              String(task.appid || ""),
              task.forcePlatform,
              task.normalizedPath || "",
            );
            if (!createdMeta?.name) continue;
            const taskRootDir =
              task.appDir ||
              discoveredMap?.get(String(task.appid || "")) ||
              tenokeFound?.baseDir ||
              rootPath;
            createdTaskInfoByMetaName.set(createdMeta.name, {
              id: String(task.appid || ""),
              rootDir: taskRootDir,
              candidates: buildInitialSeedCandidatesForMeta(
                createdMeta,
                taskRootDir,
              ),
            });
          }
          const singleGeneratedPromotionName =
            !bootMode &&
            promoteSingleGeneratedInitialNotify &&
            createdTaskInfoByMetaName.size === 1
              ? Array.from(createdTaskInfoByMetaName.keys())[0]
              : null;

          if (bootMode) {
            await attachSaveWatchersBatched(generatedIds, {
              suppressInitialNotify,
              ...attachSeedOptions,
            });
          } else {
            await attachSaveWatchersBatched(generatedIds, {
              suppressInitialNotify,
              batchDelayMs: BOOT_ATTACH_DELAY_MS,
              ...attachSeedOptions,
            });
          }
          for (const id of generatedIds) {
            const metas = getConfigMetas(id);
            for (const m of metas) {
              const createdTaskInfo =
                createdTaskInfoByMetaName.get(m.name) || null;
              const rootDir =
                createdTaskInfo?.rootDir ||
                discoveredMap?.get(id) ||
                tenokeFound?.baseDir ||
                rootPath;
              if (!isPathInsideRoot(rootDir, m.save_path) && !acceptLocalProgressSource(m, rootDir, "scan-seed-origin", null, true)) continue;
              const maybe =
                createdTaskInfo?.candidates ||
                buildInitialSeedCandidatesForMeta(m, rootDir);
              const shouldPromoteInitialNotify =
                !bootMode &&
                ((promoteInitialNotifyAppIds.has(String(id)) &&
                  createdTaskInfoByMetaName.size > 0 &&
                  !!createdTaskInfo) ||
                  singleGeneratedPromotionName === m.name);
              const canPromoteInitialNotify =
                shouldPromoteInitialNotify &&
                !initialNotifyPromotedConfigs.has(m.name) &&
                maybe.some(
                  (candidate) => candidate && fs.existsSync(candidate),
                );
              const bucket = appidSaveWatchers.get(id);
              const alreadySeeded = bucket && bucket.has(m.name);
              const seededBefore = seededInitialConfigs.has(m.name);
              if (alreadySeeded || seededBefore) {
                try {
                  broadcastAll("config:schema-ready", {
                    appid: id,
                    configName: m.name,
                    filePath: path.join(configsDir, `${m.name}.json`),
                  });
                  // auto-select will be triggered after notifications/evaluations
                } catch {}
                if (canPromoteInitialNotify) {
                  promoteInitialNotifyForMeta(id, m, maybe, {
                    reason: "scan-root-generated",
                    rootPath,
                  });
                }
                continue;
              }
              try {
                broadcastAll("config:schema-ready", {
                  appid: id,
                  configName: m.name,
                  filePath: path.join(configsDir, `${m.name}.json`),
                });
                // auto-select will be triggered after notifications/evaluations
              } catch {}
              if (canPromoteInitialNotify) {
                promoteInitialNotifyForMeta(id, m, maybe, {
                  reason: "scan-root-generated",
                  rootPath,
                });
              } else {
                seedInitialSnapshot(id, m, maybe, true, {
                  suppressInitialNotify,
                });
              }
            }
          }

          // emit UI refresh after seeding to avoid racing the notification
          broadcastAll("configs:changed");
          broadcastAll("refresh-achievements-table");
        }
        batchProgress?.finish("success", "Config generation completed");
        rootBatchProgress = null;
        clearPendingForTasks(generationTasks);
        pauseDashboardPoll(false, scanPollOwner);
      } else {
        if (bootMode) {
          notifyWarn(
            "generateConfigForAppId missing - skip heavy generateGameConfigs() at boot",
          );
        } else {
          if (brandNewIds.length === 0) {
            clearPendingForTasks(generationTasks);
            return;
          }
          pauseDashboardPoll(true, scanPollOwner);
          await generateGameConfigs(scanBase, configsDir, {
            generationId: scanGenerationId,
            bootMode,
            onSeedCache,
            forcePlatform: strictRootPlatform || undefined,
          });
          await indexExistingConfigsSync();
          await rebuildSaveWatchers();
          for (const id of discovered) knownAppIds.add(id);
          broadcastAll("refresh-achievements-table");
          clearPendingForTasks(generationTasks);
          pauseDashboardPoll(false, scanPollOwner);
        }
      }
    } catch (e) {
      if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(e?.code)) {
        rootBatchProgress?.finish("failed", "Config generation cancelled");
        throw e;
      }
      scanTelemetry.outcome = "failed";
      rootBatchProgress?.finish(
        "failed",
        e?.message || "Config generation failed",
      );
      notifyWarn(`Scan failed for "${rootPath}": ${e.message}`);
    } finally {
      clearPendingForTasks(scanGenerationTasks);
      pauseDashboardPoll(false, scanPollOwner);
      const durationMs = Date.now() - scanStartedAt;
      if (
        bootMode ||
        durationMs >= 500 ||
        scanTelemetry.handledBy !== "standard" ||
        scanTelemetry.outcome === "failed"
      ) {
        watcherLogger.info("scan-root:timing", {
          root: normalizePrefPath(rootPath),
          durationMs,
          outcome: scanTelemetry.outcome,
          handledBy: scanTelemetry.handledBy,
          discovered: scanTelemetry.discovered,
          generationTasks: scanTelemetry.generationTasks,
          ...(scanTelemetry.rpcs3 ? { rpcs3: scanTelemetry.rpcs3 } : {}),
          strictProfile: getStrictRootProfile(rootPath)?.key || null,
          specializedProfile:
            getSpecializedStrictRootProfile(rootPath)?.key || null,
          localPatchStateSource: scanTelemetry.localPatchStateSource,
          scanReason: String(opts.scanReason || "") || null,
          triggerFile: String(opts.triggerFile || "") || null,
          triggerEvent: String(opts.triggerEvent || "") || null,
          bootMode,
          rescan: rescanInProgress.value === true,
        });
      }
    }
  }

  // ——— WATCHER ———
  async function startFolderWatcher(inputRoot, opts = {}) {
    const root = normalizeRoot(coercePath(inputRoot));
    const existing = folderWatchers.get(root);
    if (existing) {
      return await (existing.readyPromise || Promise.resolve(true));
    }
    const inFlight = folderWatcherStartPromises.get(root);
    if (inFlight) return await inFlight;

    const pending = (async () => {
      const gogTargetEvidence = kytyDiscovery.isKytyRoot(root)
        ? null : await detectGogTargetedRoot(root);
      let dedicatedInstallation = null, dedicatedDiscoveryScope = null;
      const installationPreparationStartedAt = Date.now();
      if (fs.existsSync(root) && !isPathBlocked(root) && !kytyDiscovery.isKytyRoot(root) &&
          !gogTargetEvidence?.detected && !shouldSkipXLiveLessNessDiscovery(root)) {
        // Identify only the selected root before Chokidar enumerates it. A
        // parent library is never claimed by a game found in a child folder.
        // Reuse this probe in the initial scan, including a first-time import.
        const pendingState = createPendingLocalPatchRootState(root, getXLiveLessNessWatchMetadata(root));
        if (!pendingState.active) {
          const scope = createDedicatedDiscoveryScope();
          const entry = await scope.probe(root);
          if (entry && normalizePrefPath(entry.root) === normalizePrefPath(root)) {
            dedicatedInstallation = entry;
            dedicatedDiscoveryScope = scope;
          }
        }
      }
      return await startFolderWatcherPrepared(root, { ...opts, dedicatedInstallation, dedicatedDiscoveryScope,
        installationPreparationMs: Date.now() - installationPreparationStartedAt }, gogTargetEvidence);
    })();
    folderWatcherStartPromises.set(root, pending);
    try {
      return await pending;
    } finally {
      if (folderWatcherStartPromises.get(root) === pending) {
        folderWatcherStartPromises.delete(root);
      }
    }
  }

  function startFolderWatcherPrepared(
    inputRoot,
    opts = {},
    gogTargetEvidence = null,
  ) {
    const { initialScan = true } = opts;
    const root = normalizeRoot(coercePath(inputRoot));
    if (folderWatchers.has(root)) {
      return folderWatchers.get(root)?.readyPromise || Promise.resolve(true);
    }
    if (!fs.existsSync(root)) {
      markMissingRoot(root);
      return Promise.resolve(false);
    }
    if (isPathBlocked(root)) {
      watcherLogger.info("watch-folder:skip-blocked", { root });
      return Promise.resolve(false);
    }
    if (kytyDiscovery.isKytyRoot(root)) {
      const runtimeRoot = kytyDiscovery.emulatorRootForFolder(root);
      const reportError = (error) => watcherLogger.warn("kytyps5:root:failed", {
        root, error: error?.message || String(error),
      });
      let state;
      const runScan = async ({ refreshDiscovery = false, retryGamePaths = null, isRetry = false } = {}) => {
        if (state?.stopped) return;
        if (refreshDiscovery) state.refreshDiscovery = true;
        // A normal filesystem event takes precedence over a queued retry.
        if (!state.scanAgain) {
          state.retryGamePaths = retryGamePaths;
          state.retryOnly = isRetry;
        } else if (!isRetry) {
          state.retryGamePaths = null;
          state.retryOnly = false;
        } else if (state.retryOnly && state.retryGamePaths && retryGamePaths) {
          state.retryGamePaths = [...new Set([...state.retryGamePaths, ...retryGamePaths])];
        } else if (state.retryOnly) {
          state.retryGamePaths = null;
        }
        state.scanAgain = true;
        if (state.scanRunning) return;
        state.scanRunning = true;
        try {
          while (state.scanAgain && !state.stopped) {
            const retryGamePaths = state.retryGamePaths, isRetry = state.retryOnly;
            state.scanAgain = false;
            await waitForBootOnboardingGateOpen();
            const inFlight = kytyScans.get(normalizeRoot(runtimeRoot));
            if (inFlight) await inFlight;
            const reuseDiscovery = !state.refreshDiscovery;
            state.refreshDiscovery = false;
            if (!state.stopped) await scanKytyRoot(root, { reuseDiscovery, retryGamePaths, isRetry });
          }
        } finally { state.scanRunning = false; }
      };
      const discovery = kytyDiscovery.createDiscoveryWatcher(runtimeRoot, runScan, reportError, isPathBlocked, {
        getExcludedRoots: getKytyExcludedInstallations,
        getPolicyKey: () => [...getBlockedFoldersSet()].sort().join("\0"),
      });
      state = { ...discovery, kyty: true, stopped: false, debounce: null,
        pendingTimer: null, rescanQueued: false, scheduleRescan: runScan };
      folderWatchers.set(root, state);
      watcherLogger.info("watch-folder", { root, policy: "kytyps5-targeted" });
      if (initialScan && opts.bootQueue !== true) {
        discovery.readyPromise.then((ready) => ready ? runScan() : undefined).catch(reportError);
      }
      return discovery.readyPromise;
    }
    const strictRootProfile = getStrictRootProfile(root);
    const specializedRootProfile = getSpecializedStrictRootProfile(root);
    const specializedNemirtingasPlatform =
      specializedRootProfile?.key === "nemirtingas-epic" ||
      specializedRootProfile?.key === "nemirtingas-galaxy"
        ? normalizePlatform(specializedRootProfile.platform)
        : null;
    const specializedRuneUplayPlatform =
      specializedRootProfile?.key === "rune-uplay" ||
      specializedRootProfile?.key === "rune-uplay-achievements"
        ? "uplay"
        : null;
    const strictRootPlatform =
      normalizePlatform(strictRootProfile?.platform) ||
      specializedNemirtingasPlatform ||
      specializedRuneUplayPlatform ||
      null;
    const xLiveLessNessWatchMetadata =
      getXLiveLessNessWatchMetadata(root);
    const initialLocalPatchState = createPendingLocalPatchRootState(
      root,
      xLiveLessNessWatchMetadata,
    );
    const specializedWatchDepth = Number.isInteger(
      specializedRootProfile?.watchDepth,
    )
      ? Math.max(0, specializedRootProfile.watchDepth)
      : null;
    const fallbackRootWatchDepth =
      specializedWatchDepth != null
        ? specializedWatchDepth
        : strictRootProfile
          ? STRICT_ROOT_WATCH_DEPTH
          : 6;
    const discoveryWatchPolicy = createRootDiscoveryWatchPolicy(
      root,
      initialLocalPatchState,
      xLiveLessNessWatchMetadata,
      fallbackRootWatchDepth,
      gogTargetEvidence,
      opts.dedicatedInstallation,
    );
    const larpSettingsStates = require("./larp-achievements").isLauncherRoot(root)
      ? new Map(["lmb.toml", "launcher-config.json", "config.toml", "gui.json"].map(name => {
          const file = path.join(root, name);
          return [normalizePrefPath(file), JSON.stringify(require("./larp-launcher-contexts").identityFileState(file))];
        })) : new Map();
    const rootWatchDepth = discoveryWatchPolicy.depth;
    const watchStartedAt = Date.now();
    let rootWatcherReady = false;
    const discoveryChanges = createWatchedFileChangeGuard();
    const rpcs3DiscoveryAnchors = (discoveryWatchPolicy.anchors || [])
      .filter((anchor) => anchor.kind.startsWith("rpcs3-"));
    const isRpcs3DiscoveryPath = (file) => rpcs3DiscoveryAnchors
      .some((anchor) => isPathInsideRoot(anchor.path, file));
    const ignoredDiscoveryEvents = new Set();
    const discoveryContentOptions = (file) => ({ content: !/\.(?:exe|dll)$/i.test(file) });
    const inspectDiscoveryEvent = (file, event, platform) => {
      const result = discoveryChanges.inspect(file, discoveryContentOptions(file));
      const key = normalizeRoot(file);
      if (result.changed) {
        ignoredDiscoveryEvents.delete(key);
        watcherLogger.info("discovery-source:event", { root, platform, event, filePath: file, reason: result.reason });
      } else if (!ignoredDiscoveryEvents.has(key)) {
        ignoredDiscoveryEvents.add(key);
        watcherLogger.debug("discovery-source:unchanged", { root, platform, event, filePath: file, reason: result.reason });
      }
      return result.changed;
    };

    const watcher = chokidar.watch(root, {
      persistent: true,
      ignoreInitial: true,
      ...(discoveryWatchPolicy.dedicatedInstallation ? { followSymlinks: false } : {}),
      ignored: (candidatePath, stats) => {
        if (candidatePath === root) return false;
        if (shouldIgnoreRuneUplayPath(root, candidatePath) || recompProgressDiscovery.isCachePath(candidatePath) ||
            isPathBlocked(candidatePath)) return true;
        // Generic library roots retain their existing recomp discovery coverage.
        // Confirmed installation roots must obey their selected paths instead.
        if (!discoveryWatchPolicy.dedicatedInstallation &&
            [...(recompSourcesByRoot.get(normalizeRoot(root)) || [])].some((source) => isPathInsideRoot(source, candidatePath)) &&
            (recompDiscovery.isDiscoveryMarker(candidatePath) || stats?.isDirectory())) return false;
        return discoveryWatchPolicy.shouldIgnore(candidatePath, stats, {
          allowRuntimeAuxiliaryFiles: rootWatcherReady,
        });
      },
      awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
      depth: rootWatchDepth,
      ignorePermissionErrors: true,
    });
    let resolveReady = null;
    const readyPromise = new Promise((resolve) => {
      resolveReady = resolve;
    });
    const state = {
      watcher,
      debounce: null,
      readyPromise,
      resolveReady,
      localPatchState: initialLocalPatchState,
      localPatchStatePromise: null,
      discoveryWatchPolicy,
      gogTargetEvidence,
      xLiveLessNessWatchMetadata,
      rescanQueued: false,
      stopped: false,
      startedAt: watchStartedAt,
      // Boot-only coordination. Runtime folder additions/rescans do not set
      // this flag and continue through the existing live event flow.
      bootScanPending: opts.bootQueue === true,
      bootScanRunning: false,
      bootDirty: false,
      bootDirtyLogged: false,
      policyRestartScheduled: false,
      policyRestartRequested: false,
      scheduleDiscoveryPolicyRestart: null,
      scheduleRescan: null,
    };
    folderWatchers.set(root, state);
    watcherLogger.info("watch-folder", {
      root,
      initialScan,
      policy: discoveryWatchPolicy.mode,
      policySource: discoveryWatchPolicy.source,
      depth: rootWatchDepth,
      targetCount: discoveryWatchPolicy.targetCount,
      preserveGenericDiscovery:
        discoveryWatchPolicy.preserveGenericDiscovery === true,
      ...(discoveryWatchPolicy.dedicatedInstallation ? {
        installationPreparationMs: opts.installationPreparationMs,
        targetDirectories: discoveryWatchPolicy.targetDirectories,
      } : {}),
    });

    let preparedDedicatedScope = opts.dedicatedDiscoveryScope;
    const refreshLocalPatchState = (options = {}) => {
      const detectionOptions = {
        ...options,
        ...(preparedDedicatedScope ? { dedicatedDiscoveryScope: preparedDedicatedScope } : {}),
        gogTargetEvidence: state.gogTargetEvidence,
        xLiveLessNessKnownExecutables:
          options.forceXLiveLessNessRefresh === true ||
          xLiveLessNessWatchMetadata.ownsEntireRoot !== true
            ? []
            : xLiveLessNessWatchMetadata.entries,
      };
      preparedDedicatedScope = null;
      const pending = detectLocalPatchRootState(root, detectionOptions)
        .then((nextState) => {
          if (!state.stopped) {
            state.localPatchState = nextState;
            if (
              discoveryWatchPolicy.mode === "xlivelessness-owned" &&
              detectionOptions.xLiveLessNessKnownExecutables.length > 0 &&
              nextState?.xLiveLessNessDetection?.fastPath !== true
            ) {
              state.policyRestartRequested = true;
            }
          }
          return nextState;
        })
        .catch((error) => {
          watcherLogger.warn("local-patch:root-detect-failed", {
            root,
            error: error?.message || String(error),
          });
          return state.localPatchState;
        });
      state.localPatchStatePromise = pending;
      return pending;
    };
    refreshLocalPatchState();

    const deferRootEventForBootScan = (source = "watch:event") => {
      if (!state.bootScanPending || state.stopped) return false;
      state.bootDirty = true;
      if (!state.bootDirtyLogged) {
        state.bootDirtyLogged = true;
        watcherLogger.info("boot:root-event-deferred", {
          root,
          source,
          scanRunning: state.bootScanRunning === true,
        });
      }
      return true;
    };

    const schedule = (cause = null) => {
      if (state.stopped) return;
      if (deferRootEventForBootScan("debounced-scan")) return;
      if (cause?.scanReason) {
        state.pendingScanContext = {
          scanReason: String(cause.scanReason),
          triggerFile: String(cause.triggerFile || ""),
          triggerEvent: String(cause.triggerEvent || ""),
        };
      }
      clearTimeout(state.debounce);
      state.debounce = setTimeout(async () => {
        if (state.stopped) return;
        if (!bootOnboardingGateOpen) {
          markBootOnboardingDirtyRoot(root, "debounced-scan");
          return;
        }
        if (activeRoots.has(root)) {
          state.rescanQueued = true;
          return;
        }
        activeRoots.add(root);
        try {
          await state.localPatchStatePromise;
          if (!fs.existsSync(root)) {
            markMissingRoot(root);
            stopFolderWatcher(root);
            return;
          }
          const scanContext = state.pendingScanContext || { scanReason: "watch:debounced-scan" };
          state.pendingScanContext = null;
          await scanRootOnce(root, { localPatchState: state.localPatchState, ...scanContext });
        } catch (e) {
          notifyWarn(`Watch rescan failed for "${root}": ${e.message}`);
        } finally {
          activeRoots.delete(root);
          if (state.rescanQueued && !state.stopped) {
            state.rescanQueued = false;
            schedule();
          }
        }
      }, 300);
    };
    state.scheduleRescan = schedule;

    const scheduleDiscoveryPolicyRestart = (reason) => {
      if (state.stopped || state.policyRestartScheduled) return;
      state.policyRestartScheduled = true;
      setTimeout(async () => {
        if (state.stopped) return;
        const previousPolicy = state.discoveryWatchPolicy?.mode || "generic";
        watcherLogger.info("watch-folder:policy-transition", {
          root,
          previousPolicy,
          reason: String(reason || "signature-state-changed"),
        });
        state.stopped = true;
        state.rescanQueued = false;
        clearTimeout(state.debounce);
        try {
          state.resolveReady?.(false);
        } catch {}
        state.resolveReady = null;
        try {
          await state.watcher.close();
        } catch (error) {
          watcherLogger.warn("watch-folder:policy-transition-close-failed", {
            root,
            previousPolicy,
            error: error?.message || String(error),
          });
        }
        if (folderWatchers.get(root) === state) folderWatchers.delete(root);

        let ready = false;
        try {
          ready = (await startFolderWatcher(root, { initialScan: false })) === true;
          const replacement = folderWatchers.get(root);
          if (replacement?.localPatchStatePromise) {
            await replacement.localPatchStatePromise;
          }
          if (activeRoots.has(root)) {
            if (replacement) replacement.rescanQueued = true;
          } else {
            activeRoots.add(root);
            try {
              await scanRootOnce(root, {
                suppressInitialNotify: true,
                localPatchState: replacement?.localPatchState || null,
                scanReason: "watch-policy-transition",
              });
            } finally {
              activeRoots.delete(root);
            }
          }
          watcherLogger.info("watch-folder:policy-transition-complete", {
            root,
            previousPolicy,
            currentPolicy:
              replacement?.discoveryWatchPolicy?.mode || "generic",
            ready,
          });
        } catch (error) {
          watcherLogger.warn("watch-folder:policy-transition-failed", {
            root,
            previousPolicy,
            ready,
            error: error?.message || String(error),
          });
          if (!folderWatchers.has(root) && fs.existsSync(root)) {
            Promise.resolve(
              startFolderWatcher(root, { initialScan: false }),
            ).catch(() => {});
          }
        }
      }, 0);
    };
    state.scheduleDiscoveryPolicyRestart = scheduleDiscoveryPolicyRestart;

    const isGogDiscoveryMarkerEvent = (eventPath) => {
      const base = path.basename(String(eventPath || "")).toLowerCase();
      return base === "universelan.ini" || /^goggame-\d+\.info$/i.test(base);
    };

    const routeLocalPatchEvent = async (eventPath, event = "unknown") => {
      let signatureEvent = isLocalPatchSignatureEvent(root, eventPath);
      if (!signatureEvent) {
        await state.localPatchStatePromise;
        signatureEvent = isXLiveLessNessExecutableEvent(
          state.localPatchState,
          eventPath,
        );
      }
      const previous = state.localPatchState;
      const xllnSignature = signatureEvent && (previous.type === XLIVELESSNESS_PLATFORM ||
        /(?:^|[\\/])xlive\.dll$|\.exe\.cfg$/i.test(eventPath));
      if (xllnSignature && !inspectDiscoveryEvent(eventPath, event, XLIVELESSNESS_PLATFORM)) {
        // This event belongs to XLiveLessNess even when it only reports access.
        return true;
      }
      if (signatureEvent) {
        try {
          state.localPatchState = await refreshLocalPatchState({ forceXLiveLessNessRefresh: true });
        } catch (error) { discoveryChanges.forget(eventPath); throw error; }
        if (
          previous?.type !== state.localPatchState.type ||
          previous?.active !== state.localPatchState.active
        ) {
          watcherLogger.info("local-patch:root-state-changed", {
            root,
            previousType: previous?.type || null,
            currentType: state.localPatchState.type || null,
            active: state.localPatchState.active,
          });
          scheduleDiscoveryPolicyRestart("signature-state-changed");
        }
      }
      if (
        signatureEvent ||
        (state.localPatchState.active &&
          state.localPatchState.type !== XLIVELESSNESS_PLATFORM)
      ) {
        schedule();
      }
      if (state.localPatchState.type !== XLIVELESSNESS_PLATFORM) {
        return state.localPatchState.active;
      }
      if (state.localPatchState.xLiveLessNessStorageRoot) return true;
      return (
        Array.isArray(state.localPatchState.xLiveLessNessOwnedRoots) &&
        state.localPatchState.xLiveLessNessOwnedRoots.some((ownedRoot) =>
          isPathInsideRoot(ownedRoot, eventPath),
        )
      );
    };

    const getPendingAlternatePlatformForEvent = (
      appid,
      eventPath,
      meta,
      requiredPlatform = null,
    ) => {
      if (!appid || !eventPath || !meta) return null;
      const alternatePlatform =
        normalizePlatform(requiredPlatform) || determineAlternatePlatform(appid);
      if (!alternatePlatform) return null;
      const currentPlatform = normalizePlatform(meta?.platform) || null;
      if (currentPlatform && currentPlatform === alternatePlatform) {
        return null;
      }
      const currentPathScore = scoreMetaForPath(meta, eventPath);
      if (currentPathScore > 0) {
        return null;
      }
      return alternatePlatform;
    };

    const handleModernPs4FileEvent = async (filePath, event = "unknown") => {
      const base = path.basename(filePath || "").toLowerCase();
      const parts = String(filePath || "").split(/[\\/]+/);
      let npcommid = "";
      let schemaDir = "";
      let progressPath = "";
      let userId = "";

      if (isPs4ProgressXmlPath(filePath)) {
        npcommid = getPs4NpCommIdFromProgressPath(filePath);
        progressPath = filePath;
        userId = getPs4UserIdFromProgressPath(filePath) || "";
        schemaDir = path.join(root, "trophy", npcommid);
      } else if (base === "trop.xml") {
        const xmlDir = path
          .basename(path.dirname(filePath) || "")
          .toLowerCase();
        const candidateSchemaDir = path.dirname(path.dirname(filePath));
        const candidateNpCommId = path.basename(candidateSchemaDir || "");
        const candidateRoot = path.dirname(path.dirname(candidateSchemaDir));
        if (
          xmlDir === "xml" &&
          /^NP[A-Z0-9_]+$/i.test(candidateNpCommId) &&
          path.basename(candidateRoot || "").toLowerCase() === "shadps4"
        ) {
          npcommid = candidateNpCommId;
          schemaDir = candidateSchemaDir;
        } else if (
          xmlDir === "xml" &&
          /^NP[A-Z0-9_]+$/i.test(candidateNpCommId) &&
          path
            .basename(path.dirname(candidateSchemaDir) || "")
            .toLowerCase() === "trophy"
        ) {
          npcommid = candidateNpCommId;
          schemaDir = candidateSchemaDir;
        }
      }

      if (!npcommid || !schemaDir || !fs.existsSync(schemaDir)) return false;
      if (!inspectDiscoveryEvent(filePath, event, "shadps4")) return true;
      const blacklistState = getBlacklistState();
      const existingMeta = getPs4ConfigMetasByNpCommId(npcommid).find((candidate) =>
        normalizeRoot(resolvePs4TrophyDirForMeta(candidate) || "") === normalizeRoot(schemaDir) &&
        configMetaHasValidSchema(candidate));
      const mapped =
        existingMeta || buildShadPs4LogNpCommMap(root).get(npcommid.toLowerCase()) ||
        buildShadPs4LegacyNpCommMap(root).get(npcommid.toLowerCase()) ||
        buildShadPs4LogTitleMap(root).get(
          normalizeShadPs4TitleKey(readPs4TitleFromSchemaDir(schemaDir).title),
        );
      const appid = String(mapped?.appid || npcommid).trim();
      if (!appid || isAppIdBlacklisted(appid, "shadps4", blacklistState)) {
        return true;
      }
      if (!progressPath) {
        const discovered = await discoverModernPs4TrophySetsUnder(root);
        const match = discovered.find(
          (entry) =>
            String(entry?.npcommid || "").toLowerCase() ===
            npcommid.toLowerCase(),
        );
        const progress =
          Array.isArray(match?.progressFiles) && match.progressFiles.length
            ? match.progressFiles[0]
            : null;
        progressPath = progress?.progressPath || "";
        userId = progress?.userId || "";
      }

      try {
        const progressOnly = !!progressPath && isPs4ProgressXmlPath(filePath) && !!existingMeta;
        const result = progressOnly
          ? { ...existingMeta, created: false, configUpdated: false, schemaUpdated: false }
          : await generateConfigFromPs4Dir(schemaDir, configsDir, {
              schemaRoot: path.join(configsDir, "schema"), appid, npcommid, progressPath, userId, bootMode,
            });
        if (!result || result.skipped) return true;
        if (!progressOnly) await indexExistingConfigsSync();
        let meta = progressOnly ? existingMeta : pickMetaForPath(result.appid, progressPath || filePath);
        if (!meta) {
          const metas = getPs4ConfigMetasByNpCommId(npcommid);
          meta = metas.length ? metas[0] : null;
        }
        if (meta) {
          if (!progressOnly) attachSaveWatcherForAppId(String(meta.appid), { suppressInitialNotify: false });
          if (result.created || result.schemaUpdated || result.configUpdated) {
            await invalidateDashboardSummaryForSchemaResults(
              result,
              "shadps4-schema-updated",
            );
            broadcastAll("configs:changed");
            broadcastAll("refresh-achievements-table");
          }
          if (
            progressPath &&
            path.normalize(progressPath) === path.normalize(filePath)
          ) {
            const progressSnapKey = makeSnapshotKey(meta, String(meta.appid), {
              filePath: progressPath,
              savePath: progressPath,
            });
            const cachedForUser =
              typeof getCachedSnapshot === "function"
                ? getCachedSnapshot(
                    meta?.name || result.appid,
                    meta?.platform || null,
                    {
                      appid: String(result.appid || meta.appid || ""),
                      savePath: progressPath,
                      filePath: progressPath,
                      shadps4UserId: userId,
                    },
                  )
                : null;
            if (
              !lastSnapshot.has(progressSnapKey) &&
              (!cachedForUser ||
                typeof cachedForUser !== "object" ||
                Array.isArray(cachedForUser))
            ) {
              try {
                const snapshot = buildSnapshotFromPs4ProgressFile(
                  progressPath,
                  {},
                );
                lastSnapshot.set(progressSnapKey, snapshot);
                if (typeof onSeedCache === "function") {
                  onSeedCache({
                    appid: String(result.appid || meta.appid || ""),
                    configName:
                      meta.name || result.name || String(result.appid),
                    platform: meta?.platform || "shadps4",
                    savePath: progressPath,
                    snapshot,
                  });
                }
                broadcastAll("achievements:file-updated", {
                  appid: String(meta.appid),
                  configName: meta?.name || null,
                });
                return true;
              } catch {}
            } else if (
              !lastSnapshot.has(progressSnapKey) &&
              cachedForUser &&
              typeof cachedForUser === "object" &&
              !Array.isArray(cachedForUser)
            ) {
              lastSnapshot.set(progressSnapKey, cachedForUser);
            }
            const evalResult = await evaluateFile(
              String(meta.appid),
              meta,
              filePath,
              {
                initial: false,
              },
            );
            if (evalResult) {
              broadcastAll("achievements:file-updated", {
                appid: String(meta.appid),
                configName: meta?.name || null,
              });
              if (
                !bootMode &&
                !isRecentlyUnblocked(meta.appid, meta) &&
                !isAutoSelectSuppressedForMeta(meta.appid, meta)
              ) {
                setTimeout(() => enqueueAutoSelect(meta), 0);
              }
            }
          }
        }
      } catch (err) {
        discoveryChanges.forget(filePath);
        notifyWarn(`PS4 trophy parse failed "${schemaDir}": ${err.message}`);
      }
      return true;
    };

    const handleTrophyAuxiliaryFileEvent = (filePath, event) => {
      if (
        typeof discoveryWatchPolicy.isRuntimeAuxiliaryFile !== "function" ||
        !discoveryWatchPolicy.isRuntimeAuxiliaryFile(filePath)
      ) {
        return false;
      }
      const shadScope = isShadPs4RuntimePath(filePath) || discoveryWatchPolicy.mode?.includes("shadps4");
      const rpcs3Scope = isRpcs3DiscoveryPath(filePath);
      if ((shadScope || rpcs3Scope) && !inspectDiscoveryEvent(filePath, event || "auxiliary", rpcs3Scope ? "rpcs3" : "shadps4")) return true;
      schedule({ scanReason: "watch:trophy-auxiliary", triggerFile: filePath, triggerEvent: event || "auxiliary" });
      return true;
    };

    if (initialScan && !rescanInProgress.value) {
      // optional: schedule();
    }

    watcher
      .on("ready", () => {
        for (const [directory, names] of Object.entries(watcher.getWatched?.() || {})) {
          const candidates = new Set(names);
          // These existing files are intentionally ignored during Chokidar's
          // initial walk. Seed only the known auxiliary directories, otherwise
          // their first later access can be mistaken for a new asset.
          const shadAuxiliaryDirectory =
            (isShadPs4RuntimePath(directory) || discoveryWatchPolicy.anchors?.some((anchor) => anchor.kind.startsWith("shadps4-"))) &&
            /^(?:xml|icons)$/i.test(path.basename(directory));
          const rpcs3AuxiliaryDirectory = isRpcs3DiscoveryPath(directory) && /^npwr[0-9a-z_]+$/i.test(path.basename(directory));
          if (shadAuxiliaryDirectory || rpcs3AuxiliaryDirectory) {
            try {
              for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
                if (entry.isFile() && /^(?:TROP(?:_\d{2})?\.XML|ICON0\.PNG|TROP\d{3}\.PNG)$/i.test(entry.name)) candidates.add(entry.name);
              }
            } catch {}
          }
          for (const name of candidates) {
            const file = path.resolve(directory, name);
            if (/\.(?:exe|exe\.cfg)$|(?:^|[\\/])xlive\.dll$/i.test(file) ||
                isPs4ProgressXmlPath(file) || /[\\/]Xml[\\/]TROP(?:_\d{2})?\.XML$/i.test(file) ||
                /[\\/]icons[\\/](?:icon0|trop\d{3})\.png$/i.test(file) ||
                (rpcs3AuxiliaryDirectory && discoveryWatchPolicy.isRuntimeAuxiliaryFile(file))) {
              discoveryChanges.prime(file, discoveryContentOptions(file));
            }
          }
        }
        rootWatcherReady = true;
        watcherLogger.info("watch-folder:ready-timing", {
          root,
          durationMs: Date.now() - watchStartedAt,
          initialScan,
          depth: rootWatchDepth,
          strictProfile: strictRootProfile?.key || null,
          specializedProfile: specializedRootProfile?.key || null,
          policy: discoveryWatchPolicy.mode,
          policySource: discoveryWatchPolicy.source,
          targetCount: discoveryWatchPolicy.targetCount,
          preserveGenericDiscovery:
            discoveryWatchPolicy.preserveGenericDiscovery === true,
          ...(discoveryWatchPolicy.dedicatedInstallation ? {
            installationPreparationMs: opts.installationPreparationMs,
            targetDirectories: discoveryWatchPolicy.targetDirectories,
          } : {}),
          bootMode,
        });
        try {
          state.resolveReady?.(true);
        } catch {}
        state.resolveReady = null;
        if (
          state.policyRestartRequested &&
          !state.bootScanPending &&
          !state.stopped
        ) {
          state.policyRestartRequested = false;
          scheduleDiscoveryPolicyRestart(
            "known-executable-validation-failed",
          );
        }
        if (
          !rescanInProgress.value &&
          initialScan &&
          typeof generateConfigForAppId !== "function"
        ) {
          schedule();
        }
      })

      .on("add", async (filePath) => {
        if (recompProgressDiscovery.ownsFile(filePath)) return;
        if (recompProgressDiscovery.isCandidate(filePath)) {
          await recompProgressDiscovery.consider(filePath);
          if (recompProgressDiscovery.ownsFile(filePath)) return;
        }
        if ([...fh2Roots, ...ps3RecompRoots, ...ps4RecompRoots, ...pcPortRoots, ...recompSourceRoots].some((source) => isPathInsideRoot(source, filePath))) return;
        if (rescanInProgress.value) return;
        if (isPathBlocked(filePath)) return;
        if (!bootOnboardingGateOpen) {
          markBootOnboardingDirtyRoot(root, "watch:add");
          return;
        }
        if (deferRootEventForBootScan("watch:add")) return;
        if (isGogDiscoveryMarkerEvent(filePath)) {
          scheduleDiscoveryPolicyRestart("gog-marker-changed");
          return;
        }
        if (await routeLocalPatchEvent(filePath, "add")) return;
        if (await handleUbisoftOfficialRootFileEvent(root, filePath)) {
          return;
        }
        if (await handleEaOfficialRootFileEvent(root, filePath)) {
          return;
        }
        if (await handleGogOfficialRootFileEvent(root, filePath)) {
          return;
        }
        if (handleTrophyAuxiliaryFileEvent(filePath, "add")) return;
        if (await handleModernPs4FileEvent(filePath, "add")) {
          return;
        }
        if (isShadPs4RuntimePath(root) || isShadPs4RuntimePath(filePath)) {
          return;
        }
        const steamInfo = parseSteamOfficialBinInfo(filePath);
        const preferredSteamOfficialAccountId =
          getPreferredSteamOfficialAccountId();
        if (
          steamInfo?.kind === "user" &&
          preferredSteamOfficialAccountId &&
          String(steamInfo.accountId || "") !== preferredSteamOfficialAccountId
        ) {
          return;
        }
        const isSteamSchemaBin = !!steamInfo && steamInfo.kind === "schema";
        const isSteamUserBin = !!steamInfo && steamInfo.kind === "user";
        const base = path.basename(filePath).toLowerCase();
        const runeUplayEvent = parseRuneUplayFileEvent(root, filePath);
        if (resolveRuneUplayRootInfo(root) && !runeUplayEvent) return;
        const isNemirtingasStats = base === "stats.json" && resolveNemirtingasBaseInfo(filePath)?.platform === "epic";
        const isGpd = base.endsWith(".gpd");
        const isTropusr = base === "tropusr.dat";
        const isTropconf = base === "tropconf.sfm";
        const isRpcs3File = isTropusr || isTropconf;
        const isPs4Xml = base === "trop.xml";
        if (
          !isGpd &&
          !isRpcs3File &&
          !isPs4Xml &&
          !isSteamSchemaBin &&
          !isSteamUserBin &&
          !runeUplayEvent &&
          !isNemirtingasStats &&
          !(
            base === "stats.ini" &&
            path.basename(path.dirname(filePath)).toLowerCase() === "stats"
          ) &&
          ![
            "achievements.json",
            "achievements.ini",
            "stats.bin",
            "user_stats.ini",
          ].includes(base)
        )
          return;

        const parts = filePath.split(path.sep);
        const strictAppId = strictRootProfile
          ? parseStrictRootAppId(root, filePath)
          : null;
        let appid = null;
        if (runeUplayEvent) {
          appid = runeUplayEvent.appid;
        } else if (isSteamSchemaBin || isSteamUserBin) {
          appid = steamInfo?.appid || null;
        } else if (isGpd) {
          appid = path.basename(filePath, path.extname(filePath));
        } else if (isRpcs3File) {
          appid = path.basename(path.dirname(filePath));
        } else if (isPs4Xml) {
          // PS4: appid is CUSA folder name, parent of TrophyFiles/trophy00
          for (let i = parts.length - 1; i >= 1; i--) {
            if (/^cusa[0-9]+$/i.test(parts[i])) {
              appid = parts[i];
              break;
            }
          }
        } else if (strictRootProfile) {
          appid = strictAppId;
        } else {
          for (let i = parts.length - 1; i >= 0; i--) {
            if (/^[0-9a-fA-F]+$/.test(parts[i])) {
              appid = parts[i];
              break;
            }
          }
        }
        if (!appid) return;

        if (isSteamSchemaBin || isSteamUserBin) {
          try {
            await handleSteamOfficialBinEvent(steamInfo);
          } catch (err) {
            notifyWarn(
              `Steam official parse failed "${filePath}": ${err.message}`,
            );
          }
        }

        let meta = pickMetaForPath(appid, filePath, strictRootPlatform);
        if (!meta && isGpd) {
          try {
            const result = generateConfigFromGpd(filePath, configsDir, {
              schemaRoot: path.join(configsDir, "schema"),
              bootMode,
            });
            if (!result || result.skipped) {
              return;
            }
            await indexExistingConfigsSync();
            meta = pickMetaForPath(result.appid, filePath);
            if (meta) {
              attachSaveWatcherForAppId(String(meta.appid), {
                suppressInitialNotify: false,
              });
              broadcastAll("configs:changed");
              broadcastAll("refresh-achievements-table");
            }
          } catch (err) {
            notifyWarn(`Xenia GPD parse failed "${filePath}": ${err.message}`);
          }
        }
        if (!meta && isPs4Xml) {
          const trophyDir = path.dirname(path.dirname(path.dirname(filePath))); // .../TrophyFiles/trophy00/Xml/file
          try {
            const result = await generateConfigFromPs4Dir(
              trophyDir,
              configsDir,
              {
                schemaRoot: path.join(configsDir, "schema"),
                bootMode,
              },
            );
            if (!result || result.skipped) {
              return;
            }
            await indexExistingConfigsSync();
            meta = pickMetaForPath(result.appid, filePath);
            if (meta) {
              attachSaveWatcherForAppId(String(meta.appid), {
                suppressInitialNotify: false,
              });
              broadcastAll("configs:changed");
              broadcastAll("refresh-achievements-table");
            }
          } catch (err) {
            notifyWarn(
              `PS4 trophy parse failed "${trophyDir}": ${err.message}`,
            );
          }
        }
        if (!meta && isRpcs3File) {
          const trophyDir = path.dirname(filePath);
          const baseName = path.basename(trophyDir || "").toLowerCase();
          if (isRpcs3TempFolderName(baseName)) return;
          const confPath = path.join(trophyDir, "TROPCONF.SFM");
          const usrPath = path.join(trophyDir, "TROPUSR.DAT");
          if (!fs.existsSync(confPath) || !fs.existsSync(usrPath)) {
            return;
          }
          try {
            const result = await generateConfigFromTrophyDir(
              trophyDir,
              configsDir,
              {
                schemaRoot: path.join(configsDir, "schema"),
                bootMode,
              },
            );
            if (!result || result.skipped) {
              return;
            }
            await indexExistingConfigsSync();
            meta = pickMetaForPath(result.appid, filePath);
            if (meta) {
              attachSaveWatcherForAppId(String(meta.appid), {
                suppressInitialNotify: false,
              });
              broadcastAll("configs:changed");
              broadcastAll("refresh-achievements-table");
            }
          } catch (err) {
            notifyWarn(
              `RPCS3 trophy parse failed "${trophyDir}": ${err.message}`,
            );
          }
        }
        if (!meta) {
          await indexExistingConfigsSync();
          meta = pickMetaForPath(appid, filePath, strictRootPlatform);
        }
        if (!meta) {
          if (strictRootPlatform) schedule();
          return;
        }

        if (!acceptLocalProgressSource(meta, filePath, "root-add", "add")) return;
        const pendingAlternatePlatform = getPendingAlternatePlatformForEvent(
          appid,
          filePath,
          meta,
          strictRootPlatform,
        );
        if (pendingAlternatePlatform) {
          watcherLogger.info("strict-root:defer-existing-meta", {
            appid: String(appid),
            config: meta?.name || null,
            platform: normalizePlatform(meta?.platform) || null,
            pendingPlatform: pendingAlternatePlatform,
            filePath,
          });
          return;
        }

        const appKey = String(appid);
        const runEval = async (retryFlag = false) => {
          let result = false;
          try {
            result = await evaluateFile(appKey, meta, filePath, {
              initial: false,
              retry: retryFlag,
              isAddEvent: true,
              event: "add",
            });
          } catch {}
          if (result === "__retry__") {
            setTimeout(() => runEval(true), 500);
            return;
          }
          if (result) {
            try {
              broadcastAll("achievements:file-updated", {
                appid: appKey,
                configName: meta?.name || null,
              });
            } catch {}
            const tenokeReady =
              meta.__tenoke !== true || tenokeRelinkedConfigs.has(meta.name);
            // As on change, a file appearing alone must not activate a game.
            if (
              !bootMode &&
              tenokeReady &&
              !isRecentlyUnblocked(appid, meta) &&
              !isAutoSelectSuppressedForMeta(appid, meta)
            ) {
              setTimeout(() => enqueueAutoSelect(meta), 0);
            }
          }
        };
        try {
          await runEval();
        } finally {
          try {
            debounceRefreshAchievementsTable();
            emitDashboardRefresh({
              mode: "targeted",
              reason: "watched-save-file-added",
              configNames: [meta?.name],
            });
          } catch {}
        }
      })

      .on("change", async (filePath) => {
        if (recompProgressDiscovery.ownsFile(filePath)) return;
        if (recompProgressDiscovery.isCandidate(filePath)) {
          await recompProgressDiscovery.consider(filePath);
          if (recompProgressDiscovery.ownsFile(filePath)) return;
        }
        if ([...fh2Roots, ...ps3RecompRoots, ...ps4RecompRoots, ...pcPortRoots, ...recompSourceRoots].some((source) => isPathInsideRoot(source, filePath))) return;
        if (rescanInProgress.value) return;
        if (isPathBlocked(filePath)) return;
        if (!bootOnboardingGateOpen) {
          markBootOnboardingDirtyRoot(root, "watch:change");
          return;
        }
        if (deferRootEventForBootScan("watch:change")) return;
        if (isGogDiscoveryMarkerEvent(filePath)) {
          scheduleDiscoveryPolicyRestart("gog-marker-changed");
          return;
        }
        if (await routeLocalPatchEvent(filePath, "change")) return;
        if (await handleUbisoftOfficialRootFileEvent(root, filePath)) {
          return;
        }
        if (await handleEaOfficialRootFileEvent(root, filePath)) {
          return;
        }
        if (await handleGogOfficialRootFileEvent(root, filePath)) {
          return;
        }
        if (handleTrophyAuxiliaryFileEvent(filePath, "change")) return;
        if (await handleModernPs4FileEvent(filePath, "change")) {
          return;
        }
        if (isShadPs4RuntimePath(root) || isShadPs4RuntimePath(filePath)) {
          return;
        }
        const steamInfo = parseSteamOfficialBinInfo(filePath);
        const preferredSteamOfficialAccountId =
          getPreferredSteamOfficialAccountId();
        if (
          steamInfo?.kind === "user" &&
          preferredSteamOfficialAccountId &&
          String(steamInfo.accountId || "") !== preferredSteamOfficialAccountId
        ) {
          return;
        }
        const isSteamSchemaBin = !!steamInfo && steamInfo.kind === "schema";
        const isSteamUserBin = !!steamInfo && steamInfo.kind === "user";
        const base = path.basename(filePath).toLowerCase();
        const runeUplayEvent = parseRuneUplayFileEvent(root, filePath);
        if (resolveRuneUplayRootInfo(root) && !runeUplayEvent) return;
        const isNemirtingasStats = base === "stats.json" && resolveNemirtingasBaseInfo(filePath)?.platform === "epic";
        const isGpd = base.endsWith(".gpd");
        const isTropusr = base === "tropusr.dat";
        const isTropconf = base === "tropconf.sfm";
        const isRpcs3File = isTropusr || isTropconf;
        const isPs4Xml = base === "trop.xml";
        if (
          !isGpd &&
          !isRpcs3File &&
          !isPs4Xml &&
          !isSteamSchemaBin &&
          !isSteamUserBin &&
          !runeUplayEvent &&
          !isNemirtingasStats &&
          !(
            base === "stats.ini" &&
            path.basename(path.dirname(filePath)).toLowerCase() === "stats"
          ) &&
          ![
            "achievements.json",
            "achievements.ini",
            "stats.bin",
            "user_stats.ini",
          ].includes(base)
        )
          return;

        const parts = filePath.split(path.sep);
        const strictAppId = strictRootProfile
          ? parseStrictRootAppId(root, filePath)
          : null;
        let appid = null;
        if (runeUplayEvent) {
          appid = runeUplayEvent.appid;
        } else if (isSteamSchemaBin || isSteamUserBin) {
          appid = steamInfo?.appid || null;
        } else if (isGpd) {
          appid = path.basename(filePath, path.extname(filePath));
        } else if (isRpcs3File) {
          appid = path.basename(path.dirname(filePath));
        } else if (isPs4Xml) {
          for (let i = parts.length - 1; i >= 1; i--) {
            if (/^cusa[0-9]+$/i.test(parts[i])) {
              appid = parts[i];
              break;
            }
          }
        } else if (strictRootProfile) {
          appid = strictAppId;
        } else {
          for (let i = parts.length - 1; i >= 0; i--) {
            if (/^[0-9a-fA-F]+$/.test(parts[i])) {
              appid = parts[i];
              break;
            }
          }
        }
        if (!appid) return;

        if (isSteamSchemaBin || isSteamUserBin) {
          try {
            await handleSteamOfficialBinEvent(steamInfo);
          } catch (err) {
            notifyWarn(
              `Steam official parse failed "${filePath}": ${err.message}`,
            );
          }
        }

        let meta = pickMetaForPath(appid, filePath, strictRootPlatform);
        if (!meta && isGpd) {
          try {
            const result = generateConfigFromGpd(filePath, configsDir, {
              schemaRoot: path.join(configsDir, "schema"),
              bootMode,
            });
            if (!result || result.skipped) {
              return;
            }
            await indexExistingConfigsSync();
            meta = pickMetaForPath(result.appid, filePath);
            if (meta) {
              attachSaveWatcherForAppId(String(meta.appid), {
                suppressInitialNotify: false,
              });
              broadcastAll("configs:changed");
              broadcastAll("refresh-achievements-table");
            }
          } catch (err) {
            notifyWarn(`Xenia GPD parse failed "${filePath}": ${err.message}`);
          }
        }
        if (!meta && isPs4Xml) {
          const trophyDir = path.dirname(path.dirname(path.dirname(filePath))); // .../TrophyFiles/trophy00/Xml/file
          try {
            const result = await generateConfigFromPs4Dir(
              trophyDir,
              configsDir,
              {
                schemaRoot: path.join(configsDir, "schema"),
                bootMode,
              },
            );
            if (!result || result.skipped) {
              return;
            }
            await indexExistingConfigsSync();
            meta = pickMetaForPath(result.appid, filePath);
            if (meta) {
              attachSaveWatcherForAppId(String(meta.appid), {
                suppressInitialNotify: false,
              });
              broadcastAll("configs:changed");
              broadcastAll("refresh-achievements-table");
            }
          } catch (err) {
            notifyWarn(
              `PS4 trophy parse failed "${trophyDir}": ${err.message}`,
            );
          }
        }
        if (!meta && isRpcs3File) {
          const trophyDir = path.dirname(filePath);
          const baseName = path.basename(trophyDir || "").toLowerCase();
          if (isRpcs3TempFolderName(baseName)) return;
          const confPath = path.join(trophyDir, "TROPCONF.SFM");
          const usrPath = path.join(trophyDir, "TROPUSR.DAT");
          if (!fs.existsSync(confPath) || !fs.existsSync(usrPath)) {
            return;
          }
          try {
            const result = await generateConfigFromTrophyDir(
              trophyDir,
              configsDir,
              {
                schemaRoot: path.join(configsDir, "schema"),
                bootMode,
              },
            );
            if (!result || result.skipped) {
              return;
            }
            await indexExistingConfigsSync();
            meta = pickMetaForPath(result.appid, filePath);
            if (meta) {
              attachSaveWatcherForAppId(String(meta.appid), {
                suppressInitialNotify: false,
              });
              broadcastAll("configs:changed");
              broadcastAll("refresh-achievements-table");
            }
          } catch (err) {
            notifyWarn(
              `RPCS3 trophy parse failed "${trophyDir}": ${err.message}`,
            );
          }
        }
        if (!meta) {
          await indexExistingConfigsSync();
          meta = pickMetaForPath(appid, filePath, strictRootPlatform);
        }
        if (!meta) {
          if (strictRootPlatform) schedule();
          return;
        }

        if (!acceptLocalProgressSource(meta, filePath, "root-change", "change")) return;
        const pendingAlternatePlatform = getPendingAlternatePlatformForEvent(
          appid,
          filePath,
          meta,
          strictRootPlatform,
        );
        if (pendingAlternatePlatform) {
          watcherLogger.info("strict-root:defer-existing-meta", {
            appid: String(appid),
            config: meta?.name || null,
            platform: normalizePlatform(meta?.platform) || null,
            pendingPlatform: pendingAlternatePlatform,
            filePath,
          });
          return;
        }

        const appKey = String(appid);
        const runEval = async (retryFlag = false) => {
          let result = false;
          try {
            result = await evaluateFile(appKey, meta, filePath, {
              initial: false,
              retry: retryFlag,
              event: "change",
            });
          } catch {}
          if (result === "__retry__") {
            setTimeout(() => runEval(true), 500);
            return;
          }
          if (result) {
            try {
              broadcastAll("achievements:file-updated", {
                appid: appKey,
                configName: meta?.name || null,
              });
            } catch {}
            const tenokeReady =
              meta.__tenoke !== true || tenokeRelinkedConfigs.has(meta.name);
            if (
              !bootMode &&
              tenokeReady &&
              !isRecentlyUnblocked(appid, meta) &&
              !isAutoSelectSuppressedForMeta(appid, meta)
            ) {
              setTimeout(() => enqueueAutoSelect(meta), 0);
            } else {
              watcherLogger.info("auto-select:skip-conditions", {
                config: meta?.name || null,
                appid: String(appid),
                bootMode,
                tenokeReady,
                justUnblocked: isRecentlyUnblocked(appid, meta),
                suppressAutoSelect: isAutoSelectSuppressedForMeta(appid, meta),
              });
            }
          }
        };
        await runEval();

        try {
          debounceRefreshAchievementsTable();
          emitDashboardRefresh({
            mode: "targeted",
            reason: "watched-save-file-changed",
            configNames: [meta?.name],
          });
        } catch {}
      })

      .on("addDir", async (dir) => {
        if (recompProgressDiscovery.ownsDirectory(dir) || await recompProgressDiscovery.inspectDirectory(dir)) return;
        if ([...fh2Roots, ...ps3RecompRoots, ...ps4RecompRoots, ...pcPortRoots, ...recompSourceRoots].some((source) => isPathInsideRoot(source, dir))) { schedule(); return; }
        if (rescanInProgress.value) return;
        if (isPathBlocked(dir)) return;
        if (!bootOnboardingGateOpen) {
          markBootOnboardingDirtyRoot(root, "watch:addDir");
          return;
        }
        if (deferRootEventForBootScan("watch:addDir")) return;
        if (await routeLocalPatchEvent(dir)) return;
        if (handleUbisoftOfficialRootDirEvent(root, dir, schedule)) {
          return;
        }
        if (handleGogOfficialRootDirEvent(root, dir, schedule)) {
          return;
        }
        if (isShadPs4RuntimePath(root) || isShadPs4RuntimePath(dir)) {
          schedule();
          return;
        }
        if (resolveRuneUplayRootInfo(root)) {
          schedule();
          return;
        }
        if (resolveNemirtingasBaseInfo(root)) {
          // The provider layout is <user>/<appid>; the user directory can
          // itself be hexadecimal, so let the dedicated scan select games.
          if (resolveNemirtingasBaseInfo(dir)?.sub.length <= 2) schedule();
          return;
        }

        const base = path.basename(dir);
        if (strictRootProfile) {
          const relSegments = getRelativeSegmentsFromRoot(root, dir);
          const strictDirAppId = parseStrictRootAppId(root, dir);
          if (!strictDirAppId || relSegments.length !== 1) return;
        }
        const looksPs4 =
          /^cusa\d+/i.test(base) || base.toLowerCase() === "trophy00";
        const looksRpcs3 = /^npwr\d+/i.test(base);
        const invalidAutoAppIdReason = getInvalidAutoAppIdReason(base);
        if (invalidAutoAppIdReason && !looksPs4 && !looksRpcs3) {
          watcherLogger.info("watcher:addDir-skip-invalid-appid", {
            appid: String(base),
            path: dir,
            reason: invalidAutoAppIdReason,
          });
          return;
        }
        if (!isAppIdName(base) && !looksPs4 && !looksRpcs3) return;

        // PS4/RPCS3: let the dedicated scan handle it (avoid generateConfigForAppId, which expects a numeric appid)
        if (looksPs4 || looksRpcs3) {
          schedule(looksRpcs3 ? { scanReason: "watch:rpcs3-directory", triggerFile: dir, triggerEvent: "addDir" } : null);
          return;
        }
        if (isQuiverOnlyRoot(root)) return;

        if (typeof generateConfigForAppId === "function") {
          const gpdCandidate = path.join(dir, `${base}.gpd`);
          const gpdPath = fs.existsSync(gpdCandidate)
            ? gpdCandidate
            : (await discoverGpdFilesUnder(dir, 2)).find(Boolean);
          if (gpdPath) {
            try {
              const result = generateConfigFromGpd(gpdPath, configsDir, {
                schemaRoot: path.join(configsDir, "schema"),
                bootMode,
              });
              if (!result || result.skipped) {
                return;
              }
              await indexExistingConfigsSync();
              broadcastAll("refresh-achievements-table");
              const metas = getConfigMetas(String(result.appid));
              if (metas.length) {
                attachSaveWatcherForAppId(String(result.appid));
              }
              broadcastAll("configs:changed");
              return;
            } catch (e) {
              notifyWarn(`Xenia GPD parse failed "${gpdPath}": ${e.message}`);
            }
          }
          try {
            const alternatePlatform =
              strictRootPlatform || determineAlternatePlatform(base);
            const normalizedDir = normalizeObservedPath(dir, base);
            const existingSchemaMeta = findExistingSchemaMetaForGeneration(
              String(base),
              alternatePlatform,
              normalizedDir || "",
            );
            const shouldRelinkUniverseLan =
              strictRootProfile?.key === "universelan" &&
              alternatePlatform === "gog" &&
              existingSchemaMeta &&
              getMetaNormalizedSavePath(existingSchemaMeta) !== normalizedDir &&
              !hasActiveUniverseLanSaveSource(existingSchemaMeta);
            if (existingSchemaMeta && !shouldRelinkUniverseLan) {
              watcherLogger.info("watcher:addDir-skip-existing-schema", {
                appid: String(base),
                path: dir,
                platform: alternatePlatform || null,
                configName: existingSchemaMeta.name || null,
                normalizedPath: normalizedDir || null,
              });
              if (!acceptLocalProgressSource(existingSchemaMeta, dir, "root-directory-event", "addDir", true)) return;
              if (normalizedDir) recordExistingSavePath(base, normalizedDir);
              const existingBucket = ensureWatcherBucket(String(base));
              if (existingBucket.has(existingSchemaMeta.name)) {
                const maybe = buildInitialSeedCandidatesForMeta(
                  existingSchemaMeta,
                  dir,
                );
                runInitialSeedForMeta(String(base), existingSchemaMeta, maybe, {
                  suppressInitialNotify: false,
                });
              } else {
                attachWatcherForMeta(existingSchemaMeta, {
                  suppressInitialNotify: false,
                });
              }
              return;
            }
            if (normalizedDir) markPendingSavePath(base, normalizedDir);
            let generationResult = {
              created: false,
              reason: "not-started",
            };
            try {
              generationResult = await generateOneAppId(base, dir, {
                forcePlatform: alternatePlatform,
                normalizedSavePath: normalizedDir || "",
                allowExistingVariant: shouldRelinkUniverseLan,
                __savePathOverride: shouldRelinkUniverseLan ? dir : null,
              });
            } finally {
              if (normalizedDir && generationResult?.reason !== "inflight") {
                clearPendingSavePath(base, normalizedDir);
              }
            }
            if (generationResult?.created === true) {
              try {
                await indexExistingConfigsSync();
              } catch (indexErr) {
                watcherLogger.warn("watcher:addDir-post-create-index-failed", {
                  appid: String(base),
                  path: dir,
                  error: indexErr?.message || String(indexErr),
                });
              }

              const createdMeta =
                findConfigMetaForGeneration(
                  String(base),
                  alternatePlatform,
                  normalizedDir || "",
                ) ||
                pickMetaForPath(String(base), dir, strictRootPlatform);

              if (createdMeta) {
                const createdBucket = ensureWatcherBucket(String(base));
                if (createdBucket.has(createdMeta.name)) {
                  const maybe = buildInitialSeedCandidatesForMeta(
                    createdMeta,
                    dir,
                  );
                  runInitialSeedForMeta(String(base), createdMeta, maybe, {
                    suppressInitialNotify: false,
                  });
                } else {
                  attachWatcherForMeta(createdMeta, {
                    suppressInitialNotify: false,
                  });
                }
              } else {
                const metas = getConfigMetas(String(base));
                if (metas.length) {
                  attachSaveWatcherForAppId(String(base), {
                    suppressInitialNotify: false,
                  });
                } else {
                  watcherLogger.warn("watcher:addDir-created-meta-missing", {
                    appid: String(base),
                    path: dir,
                    platform: alternatePlatform || null,
                    normalizedPath: normalizedDir || null,
                  });
                }
              }

              try {
                broadcastAll("refresh-achievements-table");
              } catch {}
              try {
                emitDashboardRefresh({
                  mode: "summary",
                  reason: "watched-config-generated",
                });
              } catch {}
              try {
                broadcastAll("configs:changed");
              } catch {}
              return;
            }
            if (
              [
                "inflight",
                "existing-auto",
                "existing-variant",
                "blacklisted",
                "pending-save-path",
                "recent-save-path",
                "recent-app-platform",
                "config-deleting",
              ].includes(generationResult?.reason || "")
            ) {
              watcherLogger.info("watcher:addDir-skip-fallback", {
                appid: String(base),
                path: dir,
                reason: generationResult.reason,
              });
              return;
            }
          } catch (e) {
            notifyWarn(`Generate failed for "${base}": ${e.message}`);
          }
        }
        schedule(); // fallback
      })
      .on("unlink", async (filePath) => {
        if (deferRootEventForBootScan("watch:unlink")) return;
        if (isRpcs3DiscoveryPath(filePath) && handleTrophyAuxiliaryFileEvent(filePath, "unlink")) return;
        if (isGogDiscoveryMarkerEvent(filePath)) {
          scheduleDiscoveryPolicyRestart("gog-marker-removed");
          return;
        }
        await routeLocalPatchEvent(filePath, "unlink");
      })
      .on("unlinkDir", async (dirPath) => {
        if (!bootOnboardingGateOpen) {
          markBootOnboardingDirtyRoot(root, "watch:unlinkDir");
          return;
        }
        if (deferRootEventForBootScan("watch:unlinkDir")) return;
        await routeLocalPatchEvent(dirPath, "unlinkDir");
        if (!rescanInProgress.value) schedule();
      })
      .on("error", (err) => {
        try {
          state.resolveReady?.(false);
        } catch {}
        state.resolveReady = null;
        watcherLogger.error("watch-folder-error", {
          root,
          error: err?.message || String(err),
        });
        notifyWarn(`Watcher error "${root}": ${err.message}`);
      });
    state.watcher.on("all", (event, file) => {
      const larpSetting = normalizePrefPath(file);
      if (!state.stopped && larpSettingsStates.has(larpSetting) && ["add", "change", "unlink"].includes(event)) {
        const next = JSON.stringify(require("./larp-launcher-contexts").identityFileState(file));
        const changed = next !== larpSettingsStates.get(larpSetting);
        larpSettingsStates.set(larpSetting, next);
        if (!changed) return;
        // Attached Larp source watchers already handle relevant settings changes.
        // A launcher without a config yet still needs its first game selection.
        const attached = [...appidSaveWatchers.values()].some(bucket => [...bucket.values()].some(entry =>
          [entry.meta?.pc_port_launcher_root, ...(entry.meta?.pc_port_discovery_roots || [])].some(source => source && normalizePrefPath(source) === normalizePrefPath(root))));
        if (changed && !attached) schedule({ scanReason: "watch:larp-settings", triggerFile: file, triggerEvent: event });
        return;
      }
      if (!state.stopped && discoveryWatchPolicy.dedicatedInstallation &&
          ["unlink", "unlinkDir"].includes(event) &&
          [...discoveryWatchPolicy.signaturePaths].some((signature) =>
            normalizePrefPath(file) === signature || event === "unlinkDir" && isPathInsideRoot(file, signature))) {
        scheduleDiscoveryPolicyRestart("installation-signature-removed");
      }
      if (!state.stopped && (["add", "change"].includes(event) && /^(?:azimuth\.exe|Achievements\.dll)$/i.test(path.basename(file)) ||
          event === "add" && /^User_[a-f0-9]{1,80}\.ini$/i.test(path.basename(file)))) schedule();
      const ps4InstallCandidate = ps4Recomp.discoveryRootForFile(file, { watchRoot: root });
      if (!state.stopped && ["add", "change"].includes(event) && ps4InstallCandidate) {
        const alreadyObserved = Array.from(appidSaveWatchers.values()).some(bucket => Array.from(bucket.values()).some(entry =>
          entry.meta?.recomp_source_progress && !entry.meta.__ps4RecompClosed &&
          (entry.meta.ps4_recomp_settings_files || []).some(target => ps4Recomp.samePath(target, file))));
        if (alreadyObserved) return; // The existing source watcher owns settings changes and ignores graphics-only writes.
        const candidate = ps4InstallCandidate;
        void scanPs4RecompRoot(root, { ps4NewInstall: candidate }).catch((error) => watcherLogger.warn("ps4recomp:discovery:event-failed", { error: error.message }));
      }
      if (!state.stopped && ["add", "change", "unlink", "addDir"].includes(event) &&
          (/^(?:portable\.txt|Link['’]?s Awakening DX HD\.exe|LADXHD\.exe)$/i.test(path.basename(file)) ||
           [...pcPortRoots].some((source) => pcPorts.inside(source, file)) && /\.(?:lng|png)$/i.test(file))) schedule();
      if (!state.stopped && !ps4InstallCandidate && !recompProgressDiscovery.ownsFile(file) && !recompProgressDiscovery.isCandidate(file) &&
          (["add", "change", "addDir"].includes(event) || event === "unlink" && path.basename(file).toLowerCase() === "renut.cfg") &&
          (recompDiscovery.isDiscoveryMarker(file) && !/\.tsv$/i.test(file) && path.basename(file).toLowerCase() !== "achievements.json" &&
             !(/^[a-f0-9]{8}\.toml$/i.test(path.basename(file)) && path.basename(path.dirname(file)).toLowerCase() === "achievements") ||
           event === "add" && (/(?:\.tsv|achievements\.json)$/i.test(file) ||
             /^[a-f0-9]{8}\.toml$/i.test(path.basename(file)) && path.basename(path.dirname(file)).toLowerCase() === "achievements") ||
           event === "addDir" && (/^(?:profiles|achievements)$/i.test(path.basename(file)) ||
             /^(?:profiles|achievements)$/i.test(path.basename(path.dirname(file)))))) schedule();
    });
    return readyPromise;
  }

  function stopFolderWatcher(inputRoot) {
    const root = normalizeRoot(inputRoot);
    const entry = folderWatchers.get(root) || folderWatchers.get(inputRoot);
    if (!entry) return;
    entry.stopped = true;
    ps4RecompRootsByFolder.delete(root);
    ps4RecompRoots.clear();
    for (const roots of ps4RecompRootsByFolder.values()) for (const source of roots) ps4RecompRoots.add(normalizePrefPath(source));
    ps3RecompRootsByFolder.delete(root);
    ps3RecompRoots.clear();
    for (const roots of ps3RecompRootsByFolder.values()) for (const source of roots) ps3RecompRoots.add(normalizePrefPath(source));
    fh2RootsByFolder.delete(root);
    fh2Roots.clear();
    for (const roots of fh2RootsByFolder.values()) for (const source of roots) fh2Roots.add(normalizePrefPath(source));
    pcPortRootsByFolder.delete(root);
    pcPortRoots.clear();
    for (const roots of pcPortRootsByFolder.values()) for (const source of roots) pcPortRoots.add(normalizePrefPath(source));
    recompSourcesByRoot.delete(root);
    recompSourceRoots.clear();
    for (const sources of recompSourcesByRoot.values()) for (const source of sources) recompSourceRoots.add(normalizePrefPath(source));
    if (entry.kyty) kytyGameDiscovery.delete(normalizeRoot(kytyDiscovery.emulatorRootForFolder(root)));
    entry.rescanQueued = false;
    entry.bootScanPending = false;
    entry.bootScanRunning = false;
    entry.bootDirty = false;
    clearTimeout(entry.debounce);
    clearTimeout(entry.pendingTimer);
    try {
      entry.resolveReady?.(false);
    } catch {}
    entry.resolveReady = null;
    entry.watcher.close().catch(() => {});
    watcherLogger.info("unwatch-folder", { root });
    folderWatchers.delete(root);
    ps4Recomp.forgetInstallation(root, [...folderWatchers.keys()]);
    for (const metas of configIndex.values()) for (const meta of metas) {
      if (meta.platform !== "x360recomp" || !recompDiscovery.inside(root, meta.x360_recomp_install_root) ||
          [...folderWatchers.keys()].some((remaining) => recompDiscovery.inside(remaining, meta.x360_recomp_install_root))) continue;
      recompProgressDiscovery.remove(meta.name);
      const bucket = appidSaveWatchers.get(String(meta.appid)), saveWatcher = bucket?.get(meta.name);
      if (saveWatcher) { bucket.delete(meta.name); void saveWatcher.close(); }
    }
  }

  async function syncFolderWatchersWithCurrentPrefs(options = {}) {
    const deferStarts = options?.deferStarts === true;
    const allowedRoots = new Set(getWatchedFolders().map(normalizeRoot));
    const toStop = [];
    for (const watchedRoot of folderWatchers.keys()) {
      const normalized = normalizeRoot(watchedRoot);
      if (!allowedRoots.has(normalized)) {
        toStop.push(watchedRoot);
      }
    }
    for (const root of toStop) {
      stopFolderWatcher(root);
    }
    if (!deferStarts) {
      await startFolderWatchersBatched(Array.from(allowedRoots), {
        initialScan: false,
        batchDelayMs: 0,
      });
    }
    return {
      running: folderWatchers.size,
      allowed: allowedRoots.size,
      stopped: toStop.length,
      startsDeferred: deferStarts,
    };
  }

  const readQuiverInstalls = () =>
    new Map(quiverLauncher.installs().map(({ root, stamp }) => [normalizePrefPath(root), stamp]));

  // A folder watched only because Quiver Launcher lists it. It holds a port, so
  // its numbered folders (toolchains, console saves) are never Steam app IDs.
  function isQuiverOnlyRoot(inputRoot) {
    const root = normalizePrefPath(inputRoot);
    if (!quiverInstalls.has(root)) return false;
    const own = readPrefsSafe().watchedFolders;
    return !(Array.isArray(own) ? own : []).some((folder) => normalizePrefPath(folder) === root);
  }

  // Follow ports that Quiver Launcher installs, updates, moves or removes.
  async function syncQuiverInstalls() {
    if (quiverSyncing || bootMode || rescanInProgress.value || isBootOnboardingPending()) return;
    const current = readQuiverInstalls();
    const changed = [...current].filter(([root, stamp]) => quiverInstalls.get(root) !== stamp).map(([root]) => root);
    const removed = [...quiverInstalls.keys()].filter((root) => !current.has(root));
    if (!changed.length && !removed.length) return checkPendingQuiverInstalls();
    quiverSyncing = true;
    quiverInstalls = current;
    try {
      watcherLogger.info("quiver:installs-changed", { changed, removed });
      const allowed = new Set(getWatchedFolders().map(normalizeRoot));
      for (const root of removed) if (!allowed.has(normalizeRoot(root))) stopFolderWatcher(root);
      for (const root of changed) {
        // A folder that is missing for now is picked up by the missing-root poller.
        if (!allowed.has(normalizeRoot(root))) continue;
        try {
          await startFolderWatcher(root, { initialScan: false });
          await scanRootOnce(root, { suppressInitialNotify: true, promoteSingleGeneratedInitialNotify: true });
        } catch (error) {
          watcherLogger.warn("quiver:scan-failed", { root, error: error.message });
        }
      }
    } finally { quiverSyncing = false; }
  }

  // A port often saves the chosen game folder outside its own folder, where no
  // watcher looks. Identify the installed ports that have no game yet again.
  async function checkPendingQuiverInstalls() {
    const configs = [...configIndex.values()].flat();
    const roots = [...quiverInstalls.keys()].filter((root) => folderWatchers.has(normalizeRoot(root)) && !isPathBlocked(root) &&
      fs.existsSync(root) && !configs.some((meta) => ["ps4_recomp_install_root", "ps3_recomp_install_root", "x360_recomp_install_root",
        "pc_port_install_root"].some((field) => meta[field] && isPathInsideRoot(root, meta[field]))));
    if (!roots.length) return;
    quiverSyncing = true;
    try {
      const scope = createDedicatedDiscoveryScope();
      for (const root of roots) {
        const found = await scope.probe(root);
        if (!found?.discovery?.games?.length) continue;
        watcherLogger.info("quiver:game-identified", { root, platform: found.platform });
        await scanRootOnce(root, { suppressInitialNotify: true, promoteSingleGeneratedInitialNotify: true });
      }
    } finally { quiverSyncing = false; }
  }

  function startQuiverPolling() {
    if (quiverTimer) return;
    quiverTimer = setInterval(() => { void syncQuiverInstalls().catch((error) =>
      watcherLogger.warn("quiver:sync-failed", { error: error.message })); }, 5000);
    quiverTimer.unref?.();
  }

  // ——— IPC ———
  ipcMain.handle("folders:list", async () => {
    if (
      process.platform !== "win32" &&
      (sourceRefresh || DEFAULT_WATCH_ROOTS.length === 0)
    ) {
      await refreshPlatformSources();
    }
    return {
      ok: true,
      folders: getWatchedFolders({ includeMeta: true }),
    };
  });

  ipcMain.handle("platform:sources:list", async () => ({
    contexts: sourceContexts.map(({ id, root, kind, user }) => ({ id, root, kind, user })),
    prefixes: manualWinePrefixes(),
  }));
  function assertPlatformSourceSender(event) {
    if (event.senderFrame !== event.sender.mainFrame || !/\/index\.html(?:[?#]|$)/.test(event.sender.getURL())) throw new Error("Invalid source settings sender");
  }
  ipcMain.handle("platform:sources:refresh", async (event) => {
    assertPlatformSourceSender(event);
    await refreshPlatformSources();
    await syncFolderWatchersWithCurrentPrefs({ deferStarts: isBootOnboardingPending() });
    return { ok: true, contexts: sourceContexts.length, folders: getWatchedFolders({ includeMeta: true }) };
  });
  ipcMain.handle("platform:sources:add-prefix", async (event) => {
    assertPlatformSourceSender(event);
    if (process.platform === "win32") return { ok: false, reason: "not-required" };
    const { dialog } = require("electron");
    const selection = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ["openDirectory"] });
    if (selection.canceled || !selection.filePaths[0]) return { ok: false, cancelled: true };
    const root = await fsp.realpath(selection.filePaths[0]);
    if (!fs.existsSync(path.join(root, "drive_c")) || !fs.existsSync(path.join(root, "user.reg"))) return { ok: false, reason: "invalid-prefix" };
    const prefixes = [...new Set([...manualWinePrefixes(), root])];
    persistPreferencesPatch({ winePrefixes: prefixes });
    await refreshPlatformSources();
    await syncFolderWatchersWithCurrentPrefs({ deferStarts: isBootOnboardingPending() });
    return { ok: true, prefixes, folders: getWatchedFolders({ includeMeta: true }) };
  });
  ipcMain.handle("platform:sources:remove-prefix", async (event, root) => {
    assertPlatformSourceSender(event);
    if (process.platform === "win32" || typeof root !== "string") return { ok: false };
    persistPreferencesPatch({ winePrefixes: manualWinePrefixes().filter(value => value !== root) });
    await refreshPlatformSources();
    await syncFolderWatchersWithCurrentPrefs({ deferStarts: isBootOnboardingPending() });
    return { ok: true };
  });

  ipcMain.handle("boot:onboarding:get-state", async () => {
    const state = readAutoConfigOnboardingState();
    return {
      required: state.required,
      completed: state.completed,
      version: state.version,
      targetVersion: state.targetVersion,
      gateOpen: bootOnboardingGateOpen,
      startedAt: bootOnboardingStartedAt || 0,
      decisionAt: bootOnboardingDecisionAt || 0,
      completedAt: state.completedAt || 0,
    };
  });

  ipcMain.handle("boot:onboarding:discover-folders", async () => {
    const started = Date.now();
    try {
      const candidates = await discoverOnboardingFolders({ force: true });
      return {
        ok: true,
        candidates,
        scanMs: Date.now() - started,
      };
    } catch (err) {
      emitBootOnboardingError("discover", err, { recoverable: true });
      return {
        ok: false,
        candidates: [],
        scanMs: Date.now() - started,
        error: err?.message || String(err),
      };
    }
  });

  ipcMain.handle(
    "boot:onboarding:apply-selection",
    async (_e, payload = {}) => {
      try {
        const discovered = await discoverOnboardingFolders({ force: true });
        const selectedRaw = Array.isArray(payload?.selectedPaths)
          ? payload.selectedPaths
          : [];
        return await applyBootOnboardingDecision({
          discovered,
          selectedPaths: selectedRaw,
          reason: "apply-selection",
        });
      } catch (err) {
        emitBootOnboardingError("apply-selection", err, { recoverable: true });
        return {
          ok: false,
          selectedCount: 0,
          mutedCount: 0,
          restartedWatchers: folderWatchers.size,
          error: err?.message || String(err),
        };
      }
    },
  );

  ipcMain.handle("boot:onboarding:skip-all", async () => {
    try {
      const discovered = await discoverOnboardingFolders({ force: true });
      return await applyBootOnboardingDecision({
        discovered,
        selectedPaths: [],
        reason: "skip-all",
        muteAllDefaultRoots: true,
      });
    } catch (err) {
      emitBootOnboardingError("skip-all", err, { recoverable: true });
      return {
        ok: false,
        mutedCount: 0,
        restartedWatchers: folderWatchers.size,
        error: err?.message || String(err),
      };
    }
  });

  async function restartWatchersAndRescan(selectedPaths = null) {
    rescanInProgress.value = true;
    try {
      await refreshPlatformSources();
      activeRoots.clear();

      const entries = Array.from(folderWatchers.values());
      folderWatchers.clear();
      await Promise.allSettled(
        entries.map((e) => {
          try {
            clearTimeout(e.debounce);
            clearTimeout(e.pendingTimer);
          } catch {}
          e.stopped = true;
          e.rescanQueued = false;
          e.bootScanPending = false;
          e.bootScanRunning = false;
          e.bootDirty = false;
          try {
            e.resolveReady?.(false);
          } catch {}
          e.resolveReady = null;
          try {
            return e.watcher.close();
          } catch {
            return Promise.resolve();
          }
        }),
      );

      await rebuildKnownAppIds({
        forceAsyncIndex: true,
        forceAsyncRootScan: true,
      });

      const folders = getWatchedFolders();
      const availableByPath = new Map(
        folders.map((folder) => [normalizePrefPath(folder), folder]),
      );
      const scanFolders = Array.isArray(selectedPaths)
        ? Array.from(
            new Set(
              selectedPaths
                .map((folder) => normalizePrefPath(folder))
                .filter((folder) => availableByPath.has(folder)),
            ),
          ).map((folder) => availableByPath.get(folder))
        : folders;
      const selectedScanSet = new Set(
        scanFolders.map((folder) => normalizePrefPath(folder)).filter(Boolean),
      );
      const excludedScanRoots = Array.isArray(selectedPaths)
        ? folders.filter(
            (folder) => !selectedScanSet.has(normalizePrefPath(folder)),
          )
        : [];

      await startFolderWatchersBatched(folders, {
        initialScan: false,
        batchDelayMs: BOOT_ATTACH_DELAY_MS,
        onError: (err, dir) => {
          notifyWarn(`Failed to start watcher for "${dir}": ${err.message}`);
        },
      });
      if (ROOT_WATCH_SETTLE_DELAY_MS > 0 && folders.length > 0) {
        await sleep(ROOT_WATCH_SETTLE_DELAY_MS);
      }

      const before = existingConfigIds.size;
      for (const f of scanFolders) {
        try {
          await scanRootOnce(f, {
            suppressInitialNotify: true,
            forceRecompSchema: true,
            scanScopeRoot: Array.isArray(selectedPaths) ? f : null,
            excludedScanRoots,
          });
        } catch (e) {
          notifyWarn(`Rescan failed for "${f}": ${e.message}`);
        }
      }
      if (RESCAN_PHASE_SETTLE_DELAY_MS > 0) {
        await sleep(RESCAN_PHASE_SETTLE_DELAY_MS);
      }
      try {
        await scanLumaPlayRegistryOnce({
          suppressInitialNotify: true,
          autoRebuild: false,
        });
      } catch (e) {
        watcherLogger.warn("lumaplay:rescan-failed", {
          error: e?.message || String(e),
        });
      }
      if (RESCAN_PHASE_SETTLE_DELAY_MS > 0) {
        await sleep(RESCAN_PHASE_SETTLE_DELAY_MS);
      }
      const generatedSomething = existingConfigIds.size > before;

      await rebuildSaveWatchers({
        suppressInitialNotify: true,
        deferInitialSeed: true,
        deferLumaPlayPolling: true,
      });
      if (RESCAN_PHASE_SETTLE_DELAY_MS > 0) {
        await sleep(RESCAN_PHASE_SETTLE_DELAY_MS);
      }
      broadcastAll("refresh-achievements-table");

      if (getActiveLumaPlayWatcherEntries().length > 0) {
        startLumaPlayDiscoveryPolling();
      }
      if (lumaPlayDiscoveryPending) {
        if (RESCAN_PHASE_SETTLE_DELAY_MS > 0) {
          await sleep(RESCAN_PHASE_SETTLE_DELAY_MS);
        }
        try {
          await runLumaPlayDiscoveryTick({ autoRebuild: true });
        } catch {}
      }
      return {
        ok: true,
        restarted: folders.length,
        scanned: scanFolders.length,
        available: folders.length,
        generated: generatedSomething,
      };
    } finally {
      rescanInProgress.value = false;
    }
  }

  // add
  ipcMain.handle("folders:add", async (_e, dirPath) => {
    try {
      let p = coercePath(dirPath);
      try {
        p = fs.realpathSync(p);
      } catch {}
      if (!p || !fs.existsSync(p)) {
        return { ok: false, errorCode: "folderNotFound" };
      }
      const blocked = getBlockedFoldersSet();
      if (isPathBlocked(p, blocked)) {
        return {
          ok: false,
          errorCode: "folderBlocked",
          folders: getWatchedFolders({ includeMeta: true }),
        };
      }
      const cur = getUserWatchedFoldersRaw()
        .map(normalizePrefPath)
        .filter(Boolean);
      if (!cur.includes(p)) saveWatchedFolders([...cur, p]);
      await startFolderWatcher(p);
      await scanRootOnce(p, {
        suppressInitialNotify: true,
        promoteSingleGeneratedInitialNotify: true,
      });
      watcherLogger.info("folders:add", { folder: p });
      return {
        ok: true,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    } catch (e) {
      watcherLogger.error("folders:add-failed", {
        error: e.message,
        input: dirPath,
      });
      return {
        ok: false,
        error: e.message,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    }
  });

  // remove
  ipcMain.handle("folders:remove", async (_e, dirPath) => {
    try {
      const target = normalizePrefPath(coercePath(dirPath));
      if (!target) {
        return { ok: false, errorCode: "folderPathInvalid" };
      }

      stopFolderWatcher(target);
      const ff7AchievementMeta = findFf7AchievementMetaForRoot(target);
      if (ff7AchievementMeta) {
        stopFf7AchievementSaveWatcher(ff7AchievementMeta, "folder-removed");
      }
      const markerPatchMeta = findMarkerPatchMetaForRoot(target);
      if (markerPatchMeta) {
        stopMarkerPatchSaveWatcher(markerPatchMeta, "folder-removed");
      }
      const madnessPatchMeta = findMadnessPatchMetaForRoot(target);
      if (madnessPatchMeta) {
        stopMadnessPatchSaveWatcher(madnessPatchMeta, "folder-removed");
      }
      for (const metas of configIndex.values()) {
        for (const meta of metas || []) {
          if (!localGfwl.isLocalGfwlConfig(meta)) continue;
          const ownsTarget = [
            ...localGfwl.gamePaths(meta),
            ...localGfwl.sourceFor(meta).storageRoots(meta),
          ].some(
            (candidate) =>
              normalizePrefPath(candidate).toLowerCase() ===
              target.toLowerCase(),
          );
          if (ownsTarget) {
            stopXLiveLessNessSaveWatcher(meta, "folder-removed");
          }
        }
      }

      // Remove the target completely, including any hidden ignored state.
      const currentRaw = getUserWatchedFoldersRaw();
      const next = currentRaw.filter(
        (entry) => normalizePrefPath(entry) !== target,
      );
      saveWatchedFolders(next);
      const blocked = getBlockedFoldersSet();
      if (blocked.delete(target)) {
        saveBlockedFolders([...blocked]);
      }

      watcherLogger.info("folders:remove", { folder: target });
      return {
        ok: true,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    } catch (e) {
      watcherLogger.error("folders:remove-failed", {
        error: e.message,
        input: dirPath,
      });
      return {
        ok: false,
        error: e.message,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    }
  });

  //block
  ipcMain.handle("folders:block", async (_e, dirPath) => {
    try {
      const target = normalizePrefPath(coercePath(dirPath));
      if (!target) {
        return { ok: false, errorCode: "folderPathInvalid" };
      }
      const blocked = getBlockedFoldersSet();
      blocked.add(target);
      saveBlockedFolders([...blocked]);
      stopFolderWatcher(target);
      await syncFolderWatchersWithCurrentPrefs();
      await rebuildSaveWatchers({ suppressInitialNotify: true });
      return {
        ok: true,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    } catch (err) {
      watcherLogger.error("folders:block-failed", {
        error: err.message,
        input: dirPath,
      });
      return {
        ok: false,
        error: err.message,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    }
  });

  ipcMain.handle("folders:unblock", async (_e, dirPath) => {
    try {
      const target = normalizePrefPath(coercePath(dirPath));
      const blocked = getBlockedFoldersSet();
      blocked.delete(target);
      saveBlockedFolders([...blocked]);
      const cur = getUserWatchedFoldersRaw()
        .map(normalizePrefPath)
        .filter(Boolean);
      if (target && !cur.includes(target)) {
        saveWatchedFolders([...cur, target]);
      }
      await indexExistingConfigsSync();
      await startFolderWatcher(target, { initialScan: false });
      await scanRootOnce(target, { suppressInitialNotify: true });
      await rebuildSaveWatchers({ suppressInitialNotify: true });
      return {
        ok: true,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    } catch (err) {
      watcherLogger.error("folders:unblock-failed", {
        error: err.message,
        input: dirPath,
      });
      return {
        ok: false,
        error: err.message,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    }
  });

  // rescan
  ipcMain.handle("folders:rescan", async (_e, payload = null) => {
    try {
      if (!bootOnboardingGateOpen) {
        return {
          ok: false,
          errorCode: "onboardingPending",
          error: "Boot onboarding is still in progress.",
          folders: getWatchedFolders({ includeMeta: true }),
        };
      }
      if (rescanInProgress.value)
        return { ok: false, errorCode: "rescanBusy", busy: true };
      const selectedPaths = Array.isArray(payload?.selectedPaths)
        ? payload.selectedPaths
        : null;
      const result = await restartWatchersAndRescan(selectedPaths);
      watcherLogger.info("folders:rescan", result);
      return {
        ...result,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    } catch (e) {
      watcherLogger.error("folders:rescan-failed", { error: e.message });
      return {
        ok: false,
        error: e.message,
        folders: getWatchedFolders({ includeMeta: true }),
      };
    }
  });

  async function waitForBootOverlayHiddenBeforeBackgroundScan() {
    const startedAt = Date.now();
    while (global.bootOverlayHidden !== true) {
      const waitedMs = Date.now() - startedAt;
      if (waitedMs >= BOOT_SCAN_OVERLAY_WAIT_MAX_MS) {
        watcherLogger.warn("boot:scan-overlay-gate-timeout", {
          waitedMs,
          maxMs: BOOT_SCAN_OVERLAY_WAIT_MAX_MS,
        });
        return;
      }
      await sleep(BOOT_SCAN_OVERLAY_WAIT_POLL_MS);
    }
    if (BOOT_SCAN_AFTER_OVERLAY_HIDE_DELAY_MS > 0) {
      await sleep(BOOT_SCAN_AFTER_OVERLAY_HIDE_DELAY_MS);
    }
    watcherLogger.info("boot:scan-overlay-gate-open", {
      reason: "overlay-hidden",
      delayMs: BOOT_SCAN_AFTER_OVERLAY_HIDE_DELAY_MS,
    });
  }

  // ——— boot ———
  app.whenReady().then(async () => {
    await refreshPlatformSources().catch(error => watcherLogger.warn("platform:sources:discovery-failed", { error: error.message }));
    const onboardingState = readAutoConfigOnboardingState();
    bootOnboardingRequired = onboardingState.required;
    if (bootOnboardingRequired) {
      closeBootOnboardingGate();
      watcherLogger.info("boot:onboarding:required", {
        version: onboardingState.version,
        targetVersion: onboardingState.targetVersion,
      });
    } else {
      openBootOnboardingGate({ reason: "already-completed" });
    }
    const folders = getWatchedFolders();
    if (bootOnboardingRequired) {
      watcherLogger.info("boot:onboarding:watchers-deferred", {
        folderCount: folders.length,
      });
    } else {
      watcherLogger.info("boot:watchers-deferred", {
        folderCount: folders.length,
        reason: "background-scan",
      });
    }
    try {
      global.bootDone = true;
    } catch {}
    maybeEmitBootComplete();

    // UI-ready phase: wait for main window load before dismissing boot overlay.
    waitForMainWindowReady()
      .then(() => {
        try {
          global.bootUiReady = true;
        } catch {}
        try {
          broadcastAll("boot:ui-ready", { bootMode });
        } catch {}
        if (bootOnboardingRequired && !bootOnboardingShowSent) {
          bootOnboardingShowSent = true;
          try {
            broadcastAll("boot:onboarding:show", {
              required: true,
              version: onboardingState.version,
              targetVersion: onboardingState.targetVersion,
            });
          } catch {}
        }
        maybeEmitBootComplete();
      })
      .catch(() => {});

    // Background boot scan with bounded concurrency.
    (async () => {
      try {
        global.bootWatcherPipelineComplete = false;
      } catch {}
      const bootWatcherPipelineStartedAt = Date.now();
      const bootPhaseDurations = {};
      const timedOutRootWatchers = new Set();
      let bootGenerationPrerequisitesAvailable = true;
      const runTimedBootPhase = async (phase, task, meta = {}) => {
        const startedAt = Date.now();
        let status = "success";
        try {
          return await task();
        } catch (error) {
          status = "failed";
          throw error;
        } finally {
          const durationMs = Date.now() - startedAt;
          bootPhaseDurations[phase] = durationMs;
          watcherLogger.info("boot:watcher-phase-timing", {
            phase,
            durationMs,
            status,
            ...meta,
          });
        }
      };
      let bootProgressTotal = 8;
      const emitBootProgress = (patch = {}, options = {}) => {
        updateBootWatcherProgress(
          {
            total: bootProgressTotal,
            ...patch,
          },
          options,
        );
      };

      const runBootRootQueue = async (roots = []) => {
        const list = Array.isArray(roots) ? roots.filter(Boolean) : [];
        const totals = {
          readyMs: 0,
          scanMs: 0,
          reconcileMs: 0,
          reconciledRoots: 0,
        };
        try {
          if (BOOT_WATCH_FOLDER_DELAY_MS > 0 && list.length > 0) {
            await sleep(BOOT_WATCH_FOLDER_DELAY_MS);
          }

          for (let index = 0; index < list.length; index += 1) {
          const root = list[index];
          const normalizedRoot = normalizeRoot(root);
          const rootStartedAt = Date.now();
          let state = folderWatchers.get(normalizedRoot) || null;
          if (state) {
            state.bootDirty = state.bootDirty === true || state.rescanQueued === true;
            state.rescanQueued = false;
            state.bootDirtyLogged = false;
            state.bootScanPending = true;
          }

          emitBootProgress(
            {
              phase: "attachingWatchers",
              itemName: getBootProgressItemName(root),
              current: Math.min(bootProgressTotal, 2 + index),
              percent: getBootProgressPercent(
                Math.min(bootProgressTotal, 2 + index),
                bootProgressTotal,
                18,
              ),
            },
            { force: index === 0 },
          );

          const readyStartedAt = Date.now();
          let ready = false;
          try {
            const readyOutcome = await waitForPromiseWithTimeout(
              startFolderWatcher(root, {
                initialScan: false,
                bootQueue: true,
              }),
              BOOT_ROOT_WATCH_READY_TIMEOUT_MS,
            );
            if (readyOutcome.timedOut) {
              timedOutRootWatchers.add(normalizedRoot);
              watcherLogger.warn("boot:root-watcher-ready-timeout", {
                root: normalizedRoot,
                timeoutMs: BOOT_ROOT_WATCH_READY_TIMEOUT_MS,
              });
              const timedOutState = folderWatchers.get(normalizedRoot) || null;
              if (timedOutState) {
                timedOutState.stopped = true;
                timedOutState.bootScanPending = false;
                timedOutState.bootScanRunning = false;
                timedOutState.bootDirty = false;
                timedOutState.rescanQueued = false;
                clearTimeout(timedOutState.debounce);
                try {
                  timedOutState.resolveReady?.(false);
                } catch {}
                timedOutState.resolveReady = null;
                if (folderWatchers.get(normalizedRoot) === timedOutState) {
                  folderWatchers.delete(normalizedRoot);
                }
                state = null;
                let closeOutcome;
                try {
                  closeOutcome = await waitForPromiseWithTimeout(
                    timedOutState.watcher.close(),
                    5000,
                  );
                } catch (error) {
                  closeOutcome = {
                    timedOut: false,
                    value: false,
                    error,
                  };
                }
                if (closeOutcome.timedOut || closeOutcome.error) {
                  watcherLogger.warn("boot:root-watcher-timeout-close-failed", {
                    root: normalizedRoot,
                    timedOut: closeOutcome.timedOut,
                    error: closeOutcome.error?.message || null,
                  });
                }
              }
              state = null;
            } else if (readyOutcome.error) {
              throw readyOutcome.error;
            } else {
              ready = readyOutcome.value === true;
            }
          } catch (error) {
            watcherLogger.warn("boot:root-watcher-start-failed", {
              root: normalizedRoot,
              error: error?.message || String(error),
            });
          }
          state = folderWatchers.get(normalizedRoot) || state;
          if (state) {
            state.bootScanPending = true;
            state.bootScanRunning = false;
            state.bootDirtyLogged = false;
          }
          const readyMs = Date.now() - readyStartedAt;
          totals.readyMs += readyMs;

          if (state?.localPatchStatePromise) {
            try {
              await state.localPatchStatePromise;
            } catch {}
          }

          emitBootProgress(
            {
              phase: "scanningFolders",
              itemName: getBootProgressItemName(root),
              current: Math.min(bootProgressTotal, 3 + index),
              percent: getBootProgressPercent(
                Math.min(bootProgressTotal, 3 + index),
                bootProgressTotal,
                35,
              ),
            },
            { force: index === 0 || index === list.length - 1 },
          );

          while (activeRoots.has(normalizedRoot) && !state?.stopped) {
            await sleep(25);
          }

          const scanOptions = {
            suppressInitialNotify: true,
            localPatchState: state?.localPatchState || null,
            skipGenericGeneration:
              bootGenerationPrerequisitesAvailable !== true,
            scanReason: "boot-root-initial",
          };
          const scanStartedAt = Date.now();
          activeRoots.add(normalizedRoot);
          if (state) state.bootScanRunning = true;
          try {
            await scanRootOnce(root, scanOptions);
          } catch (error) {
            watcherLogger.warn("boot:root-scan-failed", {
              root: normalizedRoot,
              error: error?.message || String(error),
            });
          } finally {
            activeRoots.delete(normalizedRoot);
            if (state) state.bootScanRunning = false;
          }
          const scanMs = Date.now() - scanStartedAt;
          totals.scanMs += scanMs;

          const shouldReconcile =
            !!state && (state.bootDirty === true || state.rescanQueued === true);
          if (state) {
            state.bootDirty = false;
            state.rescanQueued = false;
            state.bootDirtyLogged = false;
          }

          let reconcileMs = 0;
          if (shouldReconcile && state && !state.stopped) {
            const reconcileStartedAt = Date.now();
            try {
              const refreshedLocalPatchState = await detectLocalPatchRootState(
                root,
                { forceXLiveLessNessRefresh: true },
              );
              state.localPatchState = refreshedLocalPatchState;
              state.localPatchStatePromise = Promise.resolve(
                refreshedLocalPatchState,
              );
            } catch {}
            activeRoots.add(normalizedRoot);
            state.bootScanRunning = true;
            try {
              await scanRootOnce(root, {
                ...scanOptions,
                localPatchState: state.localPatchState || null,
                scanReason: "boot-root-dirty-reconcile",
              });
              totals.reconciledRoots += 1;
            } catch (error) {
              watcherLogger.warn("boot:root-reconcile-failed", {
                root: normalizedRoot,
                error: error?.message || String(error),
              });
            } finally {
              activeRoots.delete(normalizedRoot);
              state.bootScanRunning = false;
            }
            reconcileMs = Date.now() - reconcileStartedAt;
            totals.reconcileMs += reconcileMs;
          }

          const trailingDirty =
            !!state && (state.bootDirty === true || state.rescanQueued === true);
          if (state) {
            state.bootScanPending = false;
            state.bootScanRunning = false;
            state.bootDirty = false;
            state.rescanQueued = false;
            state.bootDirtyLogged = false;
            if (trailingDirty && !state.stopped) {
              state.scheduleRescan?.();
            }
            if (
              state.policyRestartRequested &&
              !state.stopped &&
              typeof state.scheduleDiscoveryPolicyRestart === "function"
            ) {
              state.policyRestartRequested = false;
              state.scheduleDiscoveryPolicyRestart(
                "known-executable-validation-failed",
              );
            }
          }

          watcherLogger.info("boot:root-queue-timing", {
            root: normalizedRoot,
            index,
            totalRoots: list.length,
            ready: ready === true,
            readyMs,
            scanMs,
            reconciled: shouldReconcile,
            reconcileMs,
            durationMs: Date.now() - rootStartedAt,
          });

          // Let renderer and IPC callbacks run between roots without starting
          // another recursive filesystem enumeration concurrently.
            await sleep(0);
          }
          return totals;
        } finally {
          for (const state of folderWatchers.values()) {
            if (!state?.bootScanPending) continue;
            const trailingDirty =
              state.bootDirty === true || state.rescanQueued === true;
            state.bootScanPending = false;
            state.bootScanRunning = false;
            state.bootDirty = false;
            state.rescanQueued = false;
            state.bootDirtyLogged = false;
            if (trailingDirty && !state.stopped) {
              state.scheduleRescan?.();
            }
          }
        }
      };

      try {
        startBootWatcherProgress({
          phase: "waitingForUi",
          current: 0,
          total: bootProgressTotal,
          percent: 1,
        });
        try {
          await runTimedBootPhase("waiting-for-gates", async () => {
            try {
              await waitForBootOverlayHiddenBeforeBackgroundScan();
            } catch {}
            try {
              await waitForBootOnboardingGateOpen();
            } catch {}
          });
        } catch {}

        emitBootProgress(
          {
            phase: "indexingConfigs",
            itemName: "Configs",
            current: 1,
            percent: getBootProgressPercent(1, bootProgressTotal, 12),
          },
          { force: true },
        );
        try {
          await runTimedBootPhase("indexing-configs", () =>
            rebuildKnownAppIds({
              forceAsyncIndex: true,
              forceAsyncRootScan: true,
            }),
          );
        } catch {}
        quiverInstalls = readQuiverInstalls();
        const rootsForBootScan = getWatchedFolders();
        bootProgressTotal = Math.max(7, rootsForBootScan.length + 7);

        // Protect all existing configs first. Starting recursive root watchers
        // before this rebuild makes both Chokidar waves enumerate the same
        // disks concurrently and can stall Electron on large libraries.
        try {
          await runTimedBootPhase("rebuilding-existing-save-watchers", () =>
            rebuildSaveWatchers({
              deferInitialSeed: true,
              deferLumaPlayPolling: true,
              waitForReady: true,
            }),
          );
        } catch {}

        try {
          await flushBootOnboardingDirtyRoots({
            reason: "boot-scan-gate-open",
          });
        } catch {}
        if (typeof waitForGenerationPrerequisites === "function") {
          emitBootProgress(
            {
              phase: "preparingGenerators",
              itemName: "Schema Parse / Uplay",
              percent: 30,
            },
            { force: true },
          );
          try {
            await runTimedBootPhase("waiting-for-generation-prerequisites", () =>
              waitForGenerationPrerequisites("boot-root-discovery"),
            );
          } catch (error) {
            bootGenerationPrerequisitesAvailable = false;
            // Existing configs and their save watchers remain usable even if
            // generation prerequisites are temporarily unavailable. Root
            // discovery must still start so a later event/rescan can retry.
            watcherLogger.warn("boot:generation-prerequisites-degraded", {
              error: error?.message || String(error),
              code: error?.code || null,
            });
          }
        }
        try {
          emitBootProgress(
            {
              phase: "attachingWatchers",
              itemName: `${rootsForBootScan.length} folders`,
              current: 2,
              percent: getBootProgressPercent(2, bootProgressTotal, 18),
            },
            { force: true },
          );
          const rootQueueTotals = await runTimedBootPhase(
            "root-watch-scan-queue",
            () => runBootRootQueue(rootsForBootScan),
            { roots: rootsForBootScan.length, concurrency: 1 },
          );
          bootPhaseDurations["attaching-root-watchers"] =
            rootQueueTotals?.readyMs || 0;
          bootPhaseDurations["scanning-roots"] = rootQueueTotals?.scanMs || 0;
          bootPhaseDurations["reconciling-dirty-roots"] =
            rootQueueTotals?.reconcileMs || 0;
          watcherLogger.info("boot:watcher-phase-timing", {
            phase: "attaching-root-watchers",
            durationMs: rootQueueTotals?.readyMs || 0,
            status: "success",
            roots: rootsForBootScan.length,
            mode: "serialized-ready",
          });
          watcherLogger.info("boot:watcher-phase-timing", {
            phase: "scanning-roots",
            durationMs: rootQueueTotals?.scanMs || 0,
            status: "success",
            roots: rootsForBootScan.length,
            concurrency: 1,
            mode: "serialized-after-ready",
          });
          watcherLogger.info("boot:watcher-phase-timing", {
            phase: "reconciling-dirty-roots",
            durationMs: rootQueueTotals?.reconcileMs || 0,
            status: "success",
            roots: rootQueueTotals?.reconciledRoots || 0,
            concurrency: 1,
          });
        } catch {}
        if (BOOT_PHASE_SETTLE_DELAY_MS > 0) {
          await sleep(BOOT_PHASE_SETTLE_DELAY_MS);
        }

        const afterFolderScanCurrent = Math.min(
          bootProgressTotal,
          rootsForBootScan.length + 3,
        );
        emitBootProgress(
          {
            phase: "scanningLumaplay",
            itemName: "LumaPlay",
            current: afterFolderScanCurrent,
            percent: getBootProgressPercent(
              afterFolderScanCurrent,
              bootProgressTotal,
              72,
            ),
          },
          { force: true },
        );
        try {
          await runTimedBootPhase("scanning-lumaplay", () =>
            scanLumaPlayRegistryOnce({
              suppressInitialNotify: true,
              autoRebuild: false,
            }),
          );
        } catch (err) {
          watcherLogger.warn("lumaplay:boot-scan-failed", {
            error: err?.message || String(err),
          });
        }
        if (BOOT_PHASE_SETTLE_DELAY_MS > 0) {
          await sleep(BOOT_PHASE_SETTLE_DELAY_MS);
        }

        const rebuildCurrent = Math.min(
          bootProgressTotal,
          rootsForBootScan.length + 4,
        );
        emitBootProgress(
          {
            phase: "rebuildingWatchers",
            itemName: "Save watchers",
            current: rebuildCurrent,
            percent: getBootProgressPercent(
              rebuildCurrent,
              bootProgressTotal,
              82,
            ),
          },
          { force: true },
        );
        try {
          await runTimedBootPhase("reconciling-save-watchers", () =>
            rebuildSaveWatchers({
              deferInitialSeed: true,
              deferLumaPlayPolling: true,
              waitForReady: true,
            }),
          );
        } catch {}
        try {
          emitDashboardRefresh({
            mode: "summary",
            reason: "boot-save-watchers-ready",
          });
        } catch {}
        if (BOOT_PHASE_SETTLE_DELAY_MS > 0) {
          await sleep(BOOT_PHASE_SETTLE_DELAY_MS);
        }
        bootMode = false;
        if (timedOutRootWatchers.size > 0) {
          watcherLogger.info("boot:root-watcher-retry-scheduled", {
            roots: timedOutRootWatchers.size,
            delayMs: BOOT_ROOT_WATCH_RETRY_DELAY_MS,
          });
          let retryIndex = 0;
          for (const root of timedOutRootWatchers) {
            const retryDelayMs =
              BOOT_ROOT_WATCH_RETRY_DELAY_MS + retryIndex * 250;
            retryIndex += 1;
            const retryTimer = setTimeout(() => {
              if (!root || folderWatchers.has(root)) return;
              try {
                if (!fs.existsSync(root) || isPathBlocked(root)) return;
                Promise.resolve(
                  startFolderWatcher(root, { initialScan: false }),
                ).then(
                  async (ready) => {
                    watcherLogger.info("boot:root-watcher-retry-complete", {
                      root,
                      ready: ready === true,
                    });
                    if (ready !== true || rescanInProgress.value) return;
                    if (activeRoots.has(root)) {
                      const retryState = folderWatchers.get(root);
                      if (retryState) retryState.rescanQueued = true;
                      return;
                    }
                    activeRoots.add(root);
                    try {
                      const retryState = folderWatchers.get(root);
                      if (retryState?.localPatchStatePromise) {
                        await retryState.localPatchStatePromise;
                      }
                      await scanRootOnce(root, {
                        suppressInitialNotify: true,
                        forceLocalPatchRefresh: true,
                        localPatchState: retryState?.localPatchState || null,
                        scanReason: "boot-root-timeout-retry",
                      });
                    } catch (error) {
                      watcherLogger.warn("boot:root-watcher-retry-scan-failed", {
                        root,
                        error: error?.message || String(error),
                      });
                    } finally {
                      activeRoots.delete(root);
                      const retryState = folderWatchers.get(root);
                      if (retryState?.rescanQueued && !retryState.stopped) {
                        retryState.rescanQueued = false;
                        retryState.scheduleRescan?.();
                      }
                    }
                  },
                  (error) => {
                    watcherLogger.warn("boot:root-watcher-retry-failed", {
                      root,
                      error: error?.message || String(error),
                    });
                  },
                );
              } catch (error) {
                watcherLogger.warn("boot:root-watcher-retry-failed", {
                  root,
                  error: error?.message || String(error),
                });
              }
            }, retryDelayMs);
            retryTimer.unref?.();
          }
        }
        if (BOOT_PHASE_SETTLE_DELAY_MS > 0) {
          await sleep(BOOT_PHASE_SETTLE_DELAY_MS);
        }

        const pollersCurrent = Math.min(
          bootProgressTotal,
          rootsForBootScan.length + 5,
        );
        emitBootProgress(
          {
            phase: "startingPollers",
            itemName: "Background pollers",
            current: pollersCurrent,
            percent: getBootProgressPercent(
              pollersCurrent,
              bootProgressTotal,
              90,
            ),
          },
          { force: true },
        );
        try {
          await runTimedBootPhase("starting-background-pollers", async () => {
            startQuiverPolling();
            startLumaPlayDiscoveryPolling();
            if (BOOT_PHASE_SETTLE_DELAY_MS > 0) {
              await sleep(BOOT_PHASE_SETTLE_DELAY_MS);
            }
            await runLumaPlayDiscoveryTick({ autoRebuild: true });
          });
        } catch {}
        if (BOOT_PHASE_SETTLE_DELAY_MS > 0) {
          await sleep(BOOT_PHASE_SETTLE_DELAY_MS);
        }

        emitBootProgress(
          {
            phase: "finalizing",
            itemName: "",
            current: Math.max(0, bootProgressTotal - 1),
            percent: 96,
          },
          { force: true },
        );
        scheduleDeferredSeedPumpAfterOverlayGate();
        finishBootWatcherProgress("success", {
          phase: "completed",
          itemName: "",
          current: bootProgressTotal,
          total: bootProgressTotal,
          percent: 100,
        });
        watcherLogger.info("boot:watcher-pipeline-timing", {
          status: "success",
          durationMs: Date.now() - bootWatcherPipelineStartedAt,
          roots: rootsForBootScan.length,
          phases: bootPhaseDurations,
        });
      } catch (err) {
        finishBootWatcherProgress("failed", {
          phase: "failed",
          detail:
            err?.message || String(err || "Boot background startup failed"),
          percent: 0,
        });
        watcherLogger.info("boot:watcher-pipeline-timing", {
          status: "failed",
          durationMs: Date.now() - bootWatcherPipelineStartedAt,
          phases: bootPhaseDurations,
          error: err?.message || String(err || ""),
        });
      } finally {
        try {
          global.bootWatcherPipelineComplete = true;
        } catch {}
      }
    })().catch(() => {});
  });

  function maybeEmitBootComplete() {
    if (bootCompleteEmitted) return;
    if (global.bootDone !== true) return;
    if (global.bootUiReady !== true) return;
    const dashOpen = global.dashboardOpen === true;
    const dashReady = global.dashboardReady === true;
    if (dashOpen && !dashReady) return;
    bootCompleteEmitted = true;
    try {
      broadcastAll("boot:complete", { bootMode });
    } catch {}
    watcherLogger.info("boot:complete", {
      bootMode,
      dashboardOpen: dashOpen,
      dashboardReady: dashReady,
    });
  }

  ipcMain.on("dashboard:ready", () => {
    try {
      global.dashboardReady = true;
    } catch {}
    maybeEmitBootComplete();
  });

  function collectResetUnblockCandidates(removedEntries = []) {
    const candidates = [];
    if (!Array.isArray(removedEntries)) return candidates;

    for (const entry of removedEntries) {
      if (!entry || typeof entry !== "object") continue;
      const entryAppId = normalizeAppIdValue(entry.appid);
      if (!entryAppId) continue;

      const entryScope = String(entry.scope || "")
        .trim()
        .toLowerCase();
      const entryPlatform = entry.platform
        ? normalizePlatform(entry.platform)
        : null;
      if (entryScope !== "global" && entryScope !== "platform") continue;
      if (entryScope === "platform" && !entryPlatform) continue;

      for (const meta of getConfigMetas(entryAppId)) {
        if (
          entryScope === "platform" &&
          groupPlatform(meta?.platform) !== groupPlatform(entryPlatform)
        ) {
          continue;
        }
        candidates.push(meta);
      }
    }

    return candidates;
  }

  ipcMain.on("blacklist:removed-appid", (_e, payload) => {
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      const removedScopes = new Set(
        Array.isArray(payload?.removedScopes)
          ? payload.removedScopes.map((scope) =>
              String(scope || "")
                .trim()
                .toLowerCase(),
            )
          : [],
      );
      const normalizedAppId = normalizeAppIdValue(payload?.appid);
      const normalizedPlatform = payload?.platform
        ? normalizePlatform(payload.platform)
        : null;
      const candidates = [];

      if (payload?.reset === true) {
        candidates.push(
          ...collectResetUnblockCandidates(payload?.removedEntries),
        );
      } else if (normalizedAppId) {
        const appMetas = getConfigMetas(normalizedAppId);
        const globalScopeRemoved = removedScopes.has("global");
        for (const meta of appMetas) {
          if (
            !globalScopeRemoved &&
            normalizedPlatform &&
            groupPlatform(meta?.platform) !== groupPlatform(normalizedPlatform)
          ) {
            continue;
          }
          candidates.push(meta);
        }
      }

      const currentBlacklist = getBlacklistState();
      const markedConfigs = new Set();
      for (const meta of candidates) {
        const metaAppId = normalizeAppIdValue(meta?.appid || normalizedAppId);
        if (!metaAppId || !meta?.name || markedConfigs.has(meta.name)) continue;
        if (
          isAppIdBlacklisted(
            metaAppId,
            meta?.platform || null,
            currentBlacklist,
          )
        ) {
          continue;
        }
        markedConfigs.add(meta.name);
        justUnblockedConfigs.add(meta.name);
        cancelAutoSelectForMeta(meta);
      }
      watcherLogger.info("blacklist:unblock-suppression-applied", {
        appid: normalizedAppId || null,
        platform: normalizedPlatform || null,
        reset: payload?.reset === true,
        removedEntryCount: Array.isArray(payload?.removedEntries)
          ? payload.removedEntries.length
          : 0,
        removedScopes: Array.from(removedScopes),
        configs: Array.from(markedConfigs),
      });
      return;
    }

    if (Array.isArray(payload)) {
      for (const id of payload) {
        const normalized = normalizeAppIdValue(id);
        if (normalized) {
          justUnblocked.add(normalized);
          suppressAutoSelect.add(normalized);
          cancelAutoSelectForApp(normalized);
        }
      }
      return;
    }
    const normalized = normalizeAppIdValue(payload);
    if (normalized) {
      justUnblocked.add(normalized);
      suppressAutoSelect.add(normalized);
      cancelAutoSelectForApp(normalized);
    } else if (payload === null) {
      justUnblocked.clear();
      justUnblockedConfigs.clear();
      suppressAutoSelect.clear();
      suppressAutoSelectByConfig.clear();
      autoSelectEmitted.clear();
    }
  });

  async function refreshConfigState(options = {}) {
    const suppressInitialNotify = options?.suppressInitialNotify === true;
    watcherLogger.info("refresh-config-state:start", {
      saveWatcherBuckets: appidSaveWatchers.size,
      folderWatchers: folderWatchers.size,
      suppressInitialNotify,
    });
    await indexExistingConfigsSync();
    await rebuildSaveWatchers({ suppressInitialNotify, waitForReady: options.waitForReady === true });
    watcherLogger.info("refresh-config-state:complete", {
      saveWatcherBuckets: appidSaveWatchers.size,
      folderWatchers: folderWatchers.size,
      suppressInitialNotify,
    });
  }

  function applyManualAchievementSourceEdit(configName, files, changes, completed = false) {
    const name = sanitizeConfigName(configName);
    const candidates = new Set([...configIndex.values()].flat());
    for (const bucket of appidSaveWatchers.values()) for (const watcher of bucket.values()) {
      if (watcher.meta) candidates.add(watcher.meta);
    }
    for (const meta of candidates) {
      if (sanitizeConfigName(meta.name || "") !== name) continue;
      meta.platinum = completed;
      const platinumKey = buildScopedRuntimeKey({ appid: meta.appid, platform: meta.platform, configName: meta.name,
        source: meta.platform === "x360recomp" ? x360Recomp.progressPath(meta) : "" });
      if (completed) { platinumNotified.add(meta.name); platinumNotifiedByApp.add(platinumKey); }
      else { platinumNotified.delete(meta.name); platinumNotifiedByApp.delete(platinumKey); }
      for (const file of files) {
        const snapKey = makeSnapshotKey(meta, meta.appid, { filePath: file, savePath: file });
        lastSnapshot.set(snapKey, { ...(lastSnapshot.get(snapKey) || {}), ...structuredClone(changes) });
        manualLockSourceVersions.set(`${snapKey}\0${file}`, achievementLockRuntime.revision(file));
      }
    }
  }

  async function beginConfigRename({ configName, appid, platform }) {
    const token = await configDeletionGuard.begin(appid, { configName, platform, timeoutMs: 60000 });
    const candidates = new Set([...configIndex.values()].flat());
    for (const bucket of appidSaveWatchers.values()) {
      const meta = bucket.get(configName)?.meta;
      if (meta) candidates.add(meta);
    }
    const metas = [...candidates].filter(meta => meta.name === configName);
    try {
      for (const meta of metas) meta.__configRenaming = true;
      pendingAutoSelect.delete(configName);
      const timer = autoSelectTimers.get(configName);
      if (timer) { clearTimeout(timer); autoSelectTimers.delete(configName); }
      for (const [key, entry] of evalDebounce) {
        if (entry.configName !== configName) continue;
        clearTimeout(entry.timer);
        entry.resolve(false);
        evalDebounce.delete(key);
      }
      deferredSeedByConfig.delete(configName);
      deferredSeedPendingConfigs.delete(configName);
      const closed = await closeSaveWatchersForConfigDeletion(appid, configName, platform);
      watcherLogger.info("config-rename:watchers-paused", { config: configName, appid, platform, closed });
      return { guard: token, metas, configName };
    } catch (error) {
      for (const meta of metas) delete meta.__configRenaming;
      await configDeletionGuard.end(token, { settleMs: 0 });
      await refreshConfigState({ suppressInitialNotify: true, waitForReady: true });
      throw error;
    }
  }

  async function endConfigRename(token) {
    if (!token) return;
    // Closed watchers keep their old metadata invalidated. Reindexing creates
    // fresh metadata for the renamed config (or the original after rollback).
    await configDeletionGuard.end(token.guard, { settleMs: 0 });
    await refreshConfigState({ suppressInitialNotify: true, waitForReady: true });
    watcherLogger.info("config-rename:watchers-resumed", { previousConfig: token.configName });
  }

  async function stopRecompConfig(configName, platform = "x360recomp") {
    const safeName = sanitizeConfigName(configName || "");
    if (platform === "x360recomp") recompProgressDiscovery.remove(safeName);
    for (const bucket of appidSaveWatchers.values()) {
      const entry = bucket.get(safeName);
      if (entry?.meta?.platform !== platform) continue;
      await entry.close(); bucket.delete(safeName);
    }
  }

  async function refreshRecompConfig(configName, platform = "x360recomp") {
    await stopRecompConfig(configName, platform);
    await indexExistingConfigsSync();
    const safeName = sanitizeConfigName(configName || "");
    for (const metas of configIndex.values()) {
      const meta = metas.find((entry) => entry.name === safeName && entry.platform === platform);
      if (!meta) continue;
      attachWatcherForMeta(meta, { suppressInitialNotify: true });
      const watcher = appidSaveWatchers.get(String(meta.appid))?.get(safeName);
      await watcher?.readyPromise;
      return true;
    }
    return false;
  }

  async function refreshXLiveLessNessConfig(
    configName,
    options = {},
  ) {
    const safeName = sanitizeConfigName(configName || "");
    if (!safeName) return false;
    await indexExistingConfigsSync();
    let target = null;
    for (const metas of configIndex.values()) {
      target = (metas || []).find(
        (meta) => meta?.name === safeName && localGfwl.isLocalGfwlConfig(meta),
      );
      if (target) break;
    }
    if (!target) return false;
    stopXLiveLessNessSaveWatcher(target, "runtime-config-updated");
    attachWatcherForMeta(target, {
      suppressInitialNotify: options?.suppressInitialNotify !== false,
      deferInitialSeed: false,
    });
    return true;
  }

  async function regenerateGfwlConfig(configName) {
    const safeName = sanitizeConfigName(configName || "");
    await indexExistingConfigsSync();
    const meta = [...configIndex.values()].flat().find(entry => entry.name === safeName && xliveSteamworks.isConfig(entry));
    if (!meta) return null;
    const root = meta.xls_game_path;
    const detected = await detectXLiveLessNessKnownExecutablesAsync(root, meta.xls_detected_executables || [meta.executable]);
    const games = detected.games.filter(game => game.provider === xliveSteamworks.PLATFORM && game.titleId === meta.appid);
    if (!games.length) return null;
    const result = await handleXLiveLessNessRoot(root, {
      xLiveLessNessDetection: { ...detected, games, detected: true },
      forceLocalPatchRefresh: true, suppressInitialNotify: true,
    });
    return result.results?.find(entry => entry.name === safeName || entry.error || entry.blacklisted || entry.configDeleting) || null;
  }

  function updateConfigLanguage(configName, language = "") {
    const rawName = String(configName || "").trim();
    if (!rawName) return 0;
    const safeName = sanitizeConfigName(rawName);
    const normalizedLanguage =
      typeof language === "string" ? language.trim() : "";
    const updatedMetas = new Set();

    const updateMeta = (meta) => {
      if (!meta || typeof meta !== "object") return;
      if (sanitizeConfigName(meta.name || "") !== safeName) return;
      meta.language = normalizedLanguage;
      updatedMetas.add(meta);
    };

    for (const metas of configIndex.values()) {
      for (const meta of metas || []) updateMeta(meta);
    }
    for (const bucket of appidSaveWatchers.values()) {
      if (typeof bucket?.values !== "function") continue;
      for (const watcher of bucket.values()) updateMeta(watcher?.meta);
    }

    return updatedMetas.size;
  }

  async function findShippingExeDir(root, maxDepth = 6, shouldSkipPath = null) {
    const matches = (name) => /shipping\.exe$/i.test(name || "");
    async function walk(dir, depth = 0) {
      if (depth > maxDepth) return null;
      if (typeof shouldSkipPath === "function" && shouldSkipPath(dir)) {
        return null;
      }
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return null;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isFile() && matches(ent.name)) {
          return path.dirname(full);
        }
      }
      if (depth < maxDepth) {
        for (const ent of entries) {
          if (ent.isDirectory()) {
            const next = path.join(dir, ent.name);
            const found = await walk(next, depth + 1);
            if (found) return found;
          }
        }
      }
      return null;
    }
    return await walk(root, 0);
  }

  if (app && typeof app.on === "function") {
    app.on("before-quit", async () => {
      sourceAbort.abort();
      await recompProgressDiscovery.close();
      stopLumaPlayDiscoveryPolling();
      stopBootOnboardingAttentionLoop();
      stopMissingRootPoller();
      clearInterval(quiverTimer);
      for (const entry of folderWatchers.values()) {
        entry.stopped = true;
        entry.rescanQueued = false;
        clearTimeout(entry.debounce);
        clearTimeout(entry.pendingTimer);
        try {
          await entry.watcher.close();
        } catch {}
      }
      for (const bucket of appidSaveWatchers.values()) {
        if (!(bucket instanceof Map)) continue;
        for (const w of bucket.values()) {
          try {
            await w.close();
          } catch {}
        }
      }
      for (const t of autoSelectTimers.values()) {
        clearTimeout(t);
      }
      autoSelectTimers.clear();
      for (const entry of evalDebounce.values()) {
        if (entry?.timer) clearTimeout(entry.timer);
        try {
          entry?.resolve?.(false);
        } catch {}
      }
      evalDebounce.clear();
      pendingCreatedJsonSources.clear();
      if (deferredSeedPumpTimer) {
        clearTimeout(deferredSeedPumpTimer);
        deferredSeedPumpTimer = null;
      }
      deferredSeedQueue.length = 0;
      deferredSeedByConfig.clear();
      deferredSeedPendingConfigs.clear();
      deferredSeedActiveConfigs.clear();
      clearLumaPlayDiscoveryTimer();
      lumaPlayDiscoveryScheduledOptions = null;
      steamOfficialSeedOnlyLogged.clear();
      strictRootSeedOnlyLogged.clear();
      if (ownsCacheMetaStore) cacheMetaStore.close();
    });
  }

  return {
    beginConfigDeletion,
    applyManualAchievementSourceEdit,
    endConfigDeletion,
    resetPlatinumState,
    rebuildKnownAppIds,
    refreshConfigState,
    beginConfigRename,
    endConfigRename,
    stopRecompConfig,
    refreshRecompConfig,
    refreshXLiveLessNessConfig,
    regenerateGfwlConfig,
    updateConfigLanguage,
    isBootOnboardingPending,
    forceBootOnboardingSkipAll,
  };
};
