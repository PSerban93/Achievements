// generate_achievements_schema.js
const { resolveSteamDbImageUrl } = require("./steamdb-image-url");
const { getSchemaParsePlatform } = require("./schema-parse-platform");
const { normalizeSteamIconUrl, downloadSteamCommunityImage, isSteamImageFile } = require("./steam-community-images");
const { parseSteamCommunitySchema, mergeSteamCommunityLanguage } = require("./steam-community-schema");
const { createGogAchievementsClient, localizeGogSchema } = require("./gog-schema-localization");
const path = require("path");
const fsSync = require("fs");
const { lookupSteamDbName } = require("./local-game-name-cache");
const {
  withSchemaDownloadContext,
  setSchemaDownloadName,
  reportSchemaDownloadError,
  schemaDownloadRequest,
  reportSchemaDownloadDiagnostics,
} = require("./schema-download-warning");
const {
  normalizeUplayAchievementName,
  normalizeUplaySchema,
  createUplayNameResolver,
} = require("./uplay-achievement-identity");

const {
  launchBrowserSafe: launchPlaywrightBrowser,
} = require("./playwright-runtime");

const { execFileSync } = require("child_process");
const fs = require("fs/promises");
const crypto = require("crypto");
if (typeof global.File === "undefined") {
  global.File = class File {};
}
const cheerio = require("cheerio");
const { createLogger } = require("./logger");
const {
  EXOPHASE_LANG_KEYS,
  EXOPHASE_LANG_MAP,
  fetchExophaseAchievementsMultiLang: fetchExophaseSchema,
} = require("./exophase-scraper");
const {
  RARITY_SOURCES,
  fetchSteamGlobalAchievementPercentages,
  fetchEpicGlobalAchievementPercentages,
  normalizeRarityPercent,
  buildGogGlobalAchievementPercentagesMap,
  buildRarityEntriesForSchema,
  writeAchievementPercentagesSidecar: writeRaritySidecar,
} = require("./achievement-rarity");
const {
  fetchEpicAchievementSchemaBySandbox: fetchEpicSandboxSchema,
  fetchEpicPublicProductAchievements: fetchEpicPublicSchema,
} = require("./epic-api");
const {
  resolveEpicArtifactIdentity: resolveEpicSchemaIdentity,
} = require("./epic-identity");
const fetchEpicAchievementSchemaBySandbox = (...args) =>
  schemaDownloadRequest("epic-schema", () => fetchEpicSandboxSchema(...args));
const fetchEpicPublicProductAchievements = (...args) =>
  schemaDownloadRequest("epic-schema", () => fetchEpicPublicSchema(...args));
const resolveEpicArtifactIdentity = (...args) =>
  schemaDownloadRequest("epic-catalog", () =>
    resolveEpicSchemaIdentity(...args),
  );
const fetchExophaseAchievementsMultiLang = (...args) =>
  schemaDownloadRequest("exophase-schema", () => fetchExophaseSchema(...args));
const { resolveEpicGameIdentityDetailed } = require("./epic-game-identity");
const { probeSteamGame, probeGogGame } = require("./emulator-game-discovery");
const {
  generationResult,
  blacklistScope,
  generationDetail,
  resolveEmulatorDiscoveryMeta,
  getEmulatorProviderPlan,
  getEmulatorGenerationPreflight,
  getEpicIdentityAliases,
} = require("./emulator-generation-result");
const {
  createBlacklistState,
  getBlacklistMatch,
} = require("./blacklist-identity");
const { fetchSteamDbLaunchMetadata } = require("./steamdb-launch-metadata");
const {
  generateSteamSchemaWithSchemaParse,
  generateSteamSchemasWithSchemaParseBatch,
} = require("./steam-schema-parse");
const DEFAULT_UPLAY_MAP_PATH = path.join(
  __dirname,
  "..",
  "assets",
  "uplay-steam.json",
);
let uplaySteamMapPath = DEFAULT_UPLAY_MAP_PATH;
let uplaySteamMap = [];
const uplayToSteam = new Map();
let mappingRefreshed = false;
function hydrateUplayMap(rows) {
  uplayToSteam.clear();
  for (const row of rows || []) {
    if (!row || !row.uplay_id) continue;
    uplayToSteam.set(String(row.uplay_id), row);
  }
}

function loadUplayMappingFile(fp) {
  try {
    if (!fsSync.existsSync(fp)) return [];
    const raw = fsSync.readFileSync(fp, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function ensureUserDataMappingFile(userDataDir) {
  if (!userDataDir) return null;
  try {
    const candidate = path.join(path.resolve(userDataDir), "uplay-steam.json");
    if (!fsSync.existsSync(candidate)) {
      fsSync.mkdirSync(path.dirname(candidate), { recursive: true });
      if (fsSync.existsSync(DEFAULT_UPLAY_MAP_PATH)) {
        fsSync.copyFileSync(DEFAULT_UPLAY_MAP_PATH, candidate);
      } else {
        fsSync.writeFileSync(candidate, "[]", "utf8");
      }
    }
    return candidate;
  } catch {
    return null;
  }
}

function configureUplayMapping(userDataDir) {
  const candidate = userDataDir ? ensureUserDataMappingFile(userDataDir) : null;
  if (candidate) {
    uplaySteamMapPath = candidate;
  } else {
    uplaySteamMapPath = DEFAULT_UPLAY_MAP_PATH;
  }
  uplaySteamMap = loadUplayMappingFile(uplaySteamMapPath);
  hydrateUplayMap(uplaySteamMap);
}
const schemaLogger = createLogger("achschema");
const rarityLogger = createLogger("rarity");
const schemaDownloadContexts = new Map();
function schemaWarningGameName(
  meta,
  platform = meta.platform || OUTPUT_PLATFORM,
) {
  const mapping =
    platform === "uplay" ? uplayToSteam.get(String(meta.uplayId)) : null;
  const steamId = String(
    mapping?.steam_appid || meta.steamId || meta.uplayId || "",
  ).replace(/^0+(?=\d)/, "");
  // Friendly text only: local names must not become provider identity evidence.
  const localName =
    ["steam", "uplay"].includes(platform) && /^\d+$/.test(steamId)
      ? lookupSteamDbName(steamId, { userDataDir: USERDATA_DIR })
      : null;
  return (
    localName || meta.title || mapping?.steam_name || mapping?.uplay_name || ""
  );
}
function runAppWithDownloadWarnings(meta, fn) {
  const appid = String(meta.uplayId);
  if (!schemaDownloadContexts.has(appid)) {
    schemaDownloadContexts.set(appid, {
      appid,
      displayName: schemaWarningGameName(meta),
      warned: false,
      onWarning: (message) => {
        schemaLogger.warn("schema:download-warning", message);
        if (HAS_IPC) process.send(message);
      },
    });
  }
  return withSchemaDownloadContext(schemaDownloadContexts.get(appid), fn);
}

async function schemaProviderRequest(source, request) {
  const result = await schemaDownloadRequest(source, request);
  reportSchemaDownloadDiagnostics(result, source);
  return result;
}

// --- bridge log/IPC (Electron main) ---
const HAS_IPC = typeof process.send === "function";
function emit(level, message, data = {}) {
  if (HAS_IPC) {
    if (
      message !== "achschema:start" &&
      !/^(?:schema:cleanup:|steam-scrape:route-failed$|generation:complete$)/.test(
        message,
      )
    ) {
      try {
        process.send({ type: "achgen:log", level, message, ...data });
      } catch {}
    }
  }
  try {
    const logMeta = Object.keys(data || {}).length ? data : undefined;
    if (level === "error") {
      schemaLogger.error(message, logMeta);
    } else if (level === "warn") {
      schemaLogger.warn(message, logMeta);
    } else {
      schemaLogger.info(message, logMeta);
    }
  } catch {}
  if (!HAS_IPC) {
    const fn =
      level === "error"
        ? console.error
        : level === "warn"
          ? console.warn
          : console.log;
    fn(message);
  }
}
function normalizeAchievementName(name, shouldStrip = false) {
  if (typeof name !== "string") return name;
  return shouldStrip ? normalizeUplayAchievementName(name) : name.trim();
}
const info = (m, d) => emit("info", m, d);
const warn = (m, d) => emit("warn", m, d);
const error = (m, d) => emit("error", m, d);

function emitRarity(level, message, data = {}) {
  if (HAS_IPC) {
    try {
      process.send({ type: "achgen:log", level, message, ...data });
    } catch {}
  }
  try {
    const meta = Object.keys(data || {}).length ? data : undefined;
    if (level === "error") {
      rarityLogger.error(message, meta);
    } else if (level === "warn") {
      rarityLogger.warn(message, meta);
    } else {
      rarityLogger.info(message, meta);
    }
  } catch {}
  if (!HAS_IPC) {
    const fn =
      level === "error"
        ? console.error
        : level === "warn"
          ? console.warn
          : console.log;
    fn(message);
  }
}

function emitLaunchMetadata(data = {}) {
  setSchemaDownloadName(data.displayName);
  if (!HAS_IPC) return;
  try {
    process.send({ type: "achgen:launch-metadata", ...data });
  } catch {}
}

function emitProgress(data = {}) {
  if (!HAS_IPC) return;
  try {
    const percent = Number(data.percent);
    process.send({
      type: "achgen:progress",
      ...data,
      percent: Number.isFinite(percent)
        ? Math.max(0, Math.min(100, Math.round(percent)))
        : 0,
    });
  } catch {}
}

function summarizeCommandOutput(value, maxLength = 4000) {
  const text = String(value || "").trim();
  if (!text) return null;
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function buildCommandFailureMeta(err) {
  return {
    code:
      Number.isFinite(Number(err?.code)) || typeof err?.code === "string"
        ? err.code
        : null,
    nativeCode: err?.nativeCode,
    stage: err?.stage,
    syscall: err?.syscall,
    path: err?.path,
    dest: err?.dest,
    stdoutPreview: summarizeCommandOutput(err?.stdout),
    stderrPreview: summarizeCommandOutput(err?.stderr),
  };
}

function reloadUplayMappingFromDisk() {
  try {
    const refreshed = loadUplayMappingFile(uplaySteamMapPath);
    if (!Array.isArray(refreshed)) {
      throw new Error("Mapping file is not an array");
    }
    uplaySteamMap = refreshed;
    hydrateUplayMap(uplaySteamMap);
    return true;
  } catch (err) {
    warn("uplay-mapping:reload-failed", {
      error: err?.message || String(err),
    });
    return false;
  }
}

function refreshMappingViaScript() {
  const scriptPath = path.join(__dirname, "match-uplay-steam.js");

  try {
    const stdout = execFileSync(
      process.execPath,
      [scriptPath, `--output=${uplaySteamMapPath}`],
      {
        windowsHide: true,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
        },
      },
    );

    reloadUplayMappingFromDisk();
    mappingRefreshed = true;

    info("uplay-mapping:refreshed", {
      script: scriptPath,
      outputPath: uplaySteamMapPath,
      stdoutPreview: summarizeCommandOutput(stdout),
    });
  } catch (err) {
    warn("uplay-mapping:script-failed", {
      error: err?.message || String(err),
      script: scriptPath,
      outputPath: uplaySteamMapPath,
      ...buildCommandFailureMeta(err),
    });
  }
}

/* ---------- CLI ---------- */
function getFlag(name, def = null) {
  const hit = process.argv.find((a) => a.startsWith(name + "="));
  return hit ? hit.split("=").slice(1).join("=") : def;
}
const ARGS = process.argv.slice(2);
const EMULATOR_CASCADE = ARGS.includes("--emulator-cascade");
const EXPLICIT_PLATFORM = ARGS.includes("--platform-explicit");

const DISABLE_SCHEMA_PARSE =
  ARGS.includes("--disable-schema-parse") ||
  process.env.ACHIEVEMENTS_DISABLE_SCHEMA_PARSE === "1";
const APPIDS = ARGS.filter((a) => /^[0-9a-fA-F]+$/.test(a));
const platformModeArg = (getFlag("--platform", "auto") || "auto").toLowerCase();
const VALID_PLATFORM_MODES = ["auto", "uplay", "steam", "epic", "gog"];
const PLATFORM_MODE = VALID_PLATFORM_MODES.includes(platformModeArg)
  ? platformModeArg
  : "auto";
const EPIC_NAMESPACE = String(getFlag("--epic-namespace", "") || "").trim();
const OUTPUT_PLATFORM =
  PLATFORM_MODE === "uplay"
    ? "uplay"
    : PLATFORM_MODE === "gog"
      ? "gog"
      : PLATFORM_MODE === "epic"
        ? "epic"
        : "steam";
const EFFECTIVE_PLATFORM_MODE = PLATFORM_MODE;

function resolveAppMeta(appid, mode = "auto") {
  const id = String(appid);
  const mapping = uplayToSteam.get(id);
  if (mode === "uplay" && !mapping?.steam_appid) {
    warn(`[${id}] No Uplay->Steam mapping found. Using provided ID only.`);
  }
  return resolveEmulatorDiscoveryMeta(id, mode, mapping);
}

function buildResolvedAppIds(ids, mode = "auto") {
  if (!ids.length) return [];
  if (mode === "gog") {
    return ids.map((raw) => resolveAppMeta(raw, mode));
  }
  if (mode === "steam" || mode === "epic") {
    return ids.map((raw) => resolveAppMeta(raw, mode));
  }
  const needsRefresh = ids.some((raw) => {
    if (
      EMULATOR_CASCADE &&
      getEmulatorGenerationPreflight(
        resolveAppMeta(raw, mode),
        readDiscoveryBlacklistState(),
        {
          explicitPlatform: EXPLICIT_PLATFORM ? mode : null,
        },
      ).skip
    )
      return false;
    const mapping = uplayToSteam.get(String(raw));
    return !mapping || !mapping.steam_appid;
  });
  const initial = ids.map((raw) => resolveAppMeta(raw, mode));
  if (!needsRefresh) return initial;
  if (!mappingRefreshed) {
    try {
      refreshMappingViaScript();
    } catch (err) {
      warn("uplay-mapping:refresh-failed", {
        error: err?.message || String(err),
      });
    } finally {
      mappingRefreshed = true;
    }
  }
  return ids.map((raw) => resolveAppMeta(raw, mode));
}

const headed = ARGS.includes("--headed");
const verbose = ARGS.includes("--verbose");
const langsArg = getFlag("--langs", null);
const appsConcurrency = parseInt(getFlag("--apps-concurrency", "1"), 10);
const inlineKey = (getFlag("--key", "") || "").trim();
const steamSourceArg = (getFlag("--steam-source", "") || "").trim();
const OUT_BASE = getFlag("--out", null);
const USERDATA_DIR = getFlag("--user-data-dir", "");
async function completeGamePresentation(config) {
  try {
    const result = await require("./game-presentation-service").refresh({ userDataDir: USERDATA_DIR, config, force: true, reason: "schema-generated" });
    emit("info", "game-details:result", { appid: config.appid, platform: config.platform, ok: result.ok, code: result.code, error: result.error });
  } catch (error) { emit("warn", "game-details:failed", { appid: config.appid, error: error.message }); }
}
configureUplayMapping(USERDATA_DIR);
const GOG_AUTH_BASE = "https://auth.gog.com";
const GOG_EMBED = "https://embed.gog.com";
const GOG_CLIENT_ID = "46899977096215655";
const GOG_CLIENT_SECRET =
  "9d85c43b1482497dbbce61f6e4aa173a433796eeae2ca8c5f6129f2dc4de46d9";
const GOG_REDIRECT_URI = "https://embed.gog.com/on_login_success?origin=client";
const GOG_MODE = ARGS.includes("--gog");
const GOG_USER = getFlag("--gog-user", "jach_dum@mailinator.com");
const GOG_PASS = getFlag("--gog-pass", "JokerVerse2077!");
const gogTokensFlag = getFlag("--gog-tokens-file", "");
const DEFAULT_GOG_TOKENS_FILE = USERDATA_DIR
  ? path.join(path.resolve(USERDATA_DIR), "gog_tokens.enc")
  : path.join(process.cwd(), "gog_tokens.enc");
const GOG_TOKENS_FILE = path.resolve(gogTokensFlag || DEFAULT_GOG_TOKENS_FILE);
const GOG_TOKEN_SECRET =
  process.env.GOG_TOKEN_SECRET || "gog_default_passphrase";
const resolvedAppIds = buildResolvedAppIds(APPIDS, EFFECTIVE_PLATFORM_MODE);

if (!APPIDS.length) {
  error(
    "Usage: node generate_achievements_schema.js <APPID...> [--headed] [--verbose] [--apps-concurrency=2] [--langs=english,german,... | --english --spanish ...] [--key=XXXXX] [--out=ABS_OR_REL_PATH] [--platform=steam|uplay|epic|gog] [--steam-source=auto|steamcommunity|steamdb] [--disable-schema-parse] [--gog] [--gog-user=email --gog-pass=pass] [--gog-tokens-file=PATH]",
  );
  process.exit(1);
}

function normalizeSteamSource(value) {
  const raw = String(value || "")
    .trim()
    .toLowerCase();
  if (!raw) return "auto";
  if (raw === "steamdb") return "steamdb";
  if (raw === "steamcommunity") return "steamcommunity";
  if (raw === "auto") return "auto";
  return "auto";
}

const STEAM_SCRAPE_SOURCE = normalizeSteamSource(steamSourceArg);

/* ---------- langs ---------- */
function normalizeLangToken(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function dedupeLangList(list = []) {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const token = normalizeLangToken(item);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

function parseLangList(rawList) {
  if (!rawList) return [];
  return dedupeLangList(String(rawList).split(","));
}

function parseLangsFromStandaloneFlags(args = [], allowedLangs = []) {
  const allowed = new Set(dedupeLangList(allowedLangs));
  const selected = [];
  for (const arg of args || []) {
    const raw = String(arg || "").trim();
    if (!raw.startsWith("--")) continue;
    if (raw.includes("=")) continue;
    const token = normalizeLangToken(raw.slice(2));
    if (!token || !allowed.has(token)) continue;
    selected.push(token);
  }
  return dedupeLangList(selected);
}

const DEFAULT_LANGS = [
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
const LANGS_FROM_CSV = parseLangList(langsArg);
const LANGS_FROM_FLAGS = parseLangsFromStandaloneFlags(ARGS, DEFAULT_LANGS);
const HAS_CUSTOM_LANG_SELECTION =
  LANGS_FROM_CSV.length > 0 || LANGS_FROM_FLAGS.length > 0;
const LANGS = HAS_CUSTOM_LANG_SELECTION
  ? LANGS_FROM_CSV.length > 0
    ? LANGS_FROM_CSV
    : LANGS_FROM_FLAGS
  : [...DEFAULT_LANGS];
const EXTENDED_STEAM_LANGS = [...DEFAULT_LANGS];
const STEAM_LANGS = HAS_CUSTOM_LANG_SELECTION ? LANGS : EXTENDED_STEAM_LANGS;

function resolveExophaseLangsToFetch() {
  if (!HAS_CUSTOM_LANG_SELECTION) return [...EXOPHASE_LANG_KEYS];
  const allowed = new Set(
    EXOPHASE_LANG_KEYS.map((lang) => normalizeLangToken(lang)),
  );
  const selected = [];
  for (const lang of LANGS) {
    const token = normalizeLangToken(lang);
    if (!token || !allowed.has(token) || selected.includes(token)) continue;
    selected.push(token);
  }
  return selected.length ? selected : ["english"];
}

const EXOPHASE_LANGS = resolveExophaseLangsToFetch();

info("achschema:start", {
  uplayAppIds: resolvedAppIds.map((entry) => entry.uplayId),
  steamAppIds: resolvedAppIds.map((entry) => entry.steamId),
  platform: PLATFORM_MODE,
  headed,
  verbose,
  langs: LANGS,
  customLangSelection: HAS_CUSTOM_LANG_SELECTION,
  output: OUT_BASE,
  steamSource: STEAM_SCRAPE_SOURCE,
  disableSchemaParse: DISABLE_SCHEMA_PARSE,
});

/* ---------- utils ---------- */
function log(...a) {
  if (!verbose) return;
  const message = a.map((x) => String(x)).join(" ");
  emit("info", message);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function safeText(s) {
  return (s || "").replace(/\u00A0/g, " ").trim();
}
function sanitize(name) {
  return (name || "").replace(/[^\w.-]+/g, "_").slice(0, 120) || "ach";
}
function toAbs(base, u) {
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith("//")) return "https:" + u;
  try {
    return new URL(u, base).toString();
  } catch {
    return "";
  }
}
function takeFromSrcset(srcset) {
  if (!srcset) return "";
  const parts = srcset
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return "";
  const parsed = parts
    .map((p) => {
      const m = p.match(/(\S+)\s+(\d+(\.\d+)?x|\d+w)$/i);
      return m
        ? {
            url: m[1],
            dens: parseFloat((m[2] || "1").replace(/[^\d.]/g, "")) || 1,
          }
        : { url: p.split(/\s+/)[0], dens: 1 };
    })
    .sort((a, b) => b.dens - a.dens);
  return parsed[0].url;
}
function extFromUrl(u) {
  try {
    const p = new URL(u).pathname;
    const m = p.match(/\.([a-z0-9]+)$/i);
    return m ? "." + m[1].toLowerCase() : ".jpg";
  } catch {
    return ".jpg";
  }
}
async function download(url, dest, ms = 20000, reportFailure = true) {
  if (!url) return false;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url.replace(/^http:/, "https:"), {
      signal: ctrl.signal,
    });
    if (!r.ok) return false;
    const ab = await r.arrayBuffer();
    await fs.writeFile(dest, Buffer.from(ab));
    return true;
  } catch (err) {
    if (reportFailure) {
      warn("asset:download-failed", {
        url,
        dest,
        timeoutMs: ms,
        error: err?.message || String(err),
      });
    }
    return false;
  } finally {
    clearTimeout(t);
  }
}

function downloadSteamIcon(appid, url, dest) {
  return downloadSteamCommunityImage({
    appid, value: url, dest,
    download: (candidate, temporary, ms) => download(candidate, temporary, ms, false),
    onFailure: (details) => schemaLogger.warn("steam:image-download-failed", details),
  });
}

async function mapWithConcurrency(items, limit, handler) {
  const results = new Array(items.length);
  let index = 0;
  const workers = new Array(Math.max(1, limit)).fill(0).map(async () => {
    while (index < items.length) {
      const i = index++;
      try {
        results[i] = await handler(items[i], i);
      } catch (err) {
        results[i] = err;
      }
    }
  });
  await Promise.all(workers);
  return results;
}

/* ---------- GOG helpers ---------- */
function ensureGogTokenDir() {
  try {
    fsSync.mkdirSync(path.dirname(GOG_TOKENS_FILE), { recursive: true });
  } catch {}
}

function gogEncryptTokens(payload) {
  ensureGogTokenDir();
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(GOG_TOKEN_SECRET, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const pt = Buffer.from(JSON.stringify(payload), "utf8");
  const enc = Buffer.concat([cipher.update(pt), cipher.final()]);
  const tag = cipher.getAuthTag();
  const body = {
    v: 1,
    s: salt.toString("base64"),
    i: iv.toString("base64"),
    t: tag.toString("base64"),
    c: enc.toString("base64"),
  };
  return Buffer.from(JSON.stringify(body), "utf8");
}

function gogDecryptTokens(buf) {
  if (!buf) return null;
  const raw = Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf);
  const payload = JSON.parse(raw);
  const salt = Buffer.from(payload.s, "base64");
  const iv = Buffer.from(payload.i, "base64");
  const tag = Buffer.from(payload.t, "base64");
  const ct = Buffer.from(payload.c, "base64");
  const key = crypto.scryptSync(GOG_TOKEN_SECRET, salt, 32);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
  return JSON.parse(pt.toString("utf8"));
}

async function gogSaveTokensEncrypted(tok) {
  if (!tok) return;
  tok.expires_at =
    Date.now() + Math.max(0, (tok.expires_in || 3600) - 60) * 1000;
  await fs.writeFile(GOG_TOKENS_FILE, gogEncryptTokens(tok));
}

async function gogLoadTokensEncrypted() {
  try {
    if (!fsSync.existsSync(GOG_TOKENS_FILE)) return null;
    const buf = await fs.readFile(GOG_TOKENS_FILE);
    return gogDecryptTokens(buf);
  } catch {
    return null;
  }
}

async function gogTokenRequest(grant) {
  const body = new URLSearchParams({
    client_id: GOG_CLIENT_ID,
    client_secret: GOG_CLIENT_SECRET,
    redirect_uri: GOG_REDIRECT_URI,
    ...grant,
  });
  const res = await fetch(`${GOG_AUTH_BASE}/token`, {
    signal: AbortSignal.timeout(20000),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(`GOG token ${res.status} ${res.statusText}`);
  }
  const tok = await res.json();
  tok.expires_at =
    Date.now() + Math.max(0, (tok.expires_in || 3600) - 60) * 1000;
  return tok;
}

async function gogRefreshIfNeeded(tok) {
  if (tok?.expires_at && Date.now() < tok.expires_at) return tok;
  if (!tok?.refresh_token) throw new Error("GOG_NO_REFRESH_TOKEN");
  const next = await gogTokenRequest({
    grant_type: "refresh_token",
    refresh_token: tok.refresh_token,
  });
  await gogSaveTokensEncrypted(next);
  return next;
}

async function gogHeadlessLogin() {
  if (!GOG_USER || !GOG_PASS) {
    throw new Error("Provide --gog-user and --gog-pass for first login.");
  }
  const browser = await launchBrowserSafe({ headless: !headed });
  try {
    const page = await browser.newPage();
    const authUrl = `${GOG_AUTH_BASE}/auth?client_id=${GOG_CLIENT_ID}&redirect_uri=${encodeURIComponent(
      GOG_REDIRECT_URI,
    )}&response_type=code&layout=client2`;
    await page.goto(authUrl, { waitUntil: "domcontentloaded" });

    const signInToggle = await page.$(
      'button:has-text("Sign in"), a:has-text("Sign in"), button:has-text("Already have an account"), a:has-text("Already have an account")',
    );
    if (signInToggle) {
      await (
        headed
          ? signInToggle.click()
          : signInToggle.evaluate((button) => button.click())
      ).catch(() => {});
      await page.waitForTimeout(700);
    }

    const loginForm = page
      .locator("form.js-login-form, form.form--login")
      .first();
    await loginForm
      .waitFor({ state: "visible", timeout: 30000 })
      .catch(() => {});

    const userInput = loginForm
      .locator('input[name="login[username]"]')
      .first();
    const passInput = loginForm
      .locator('input[name="login[password]"]')
      .first();
    await userInput.waitFor({ state: "visible", timeout: 30000 });
    await userInput.fill(GOG_USER);
    await passInput.waitFor({ state: "visible", timeout: 30000 });
    await passInput.fill(GOG_PASS);

    const submit = loginForm
      .locator(
        '#login_login, button:has-text("Log in now"), button:has-text("Log in"), button[type="submit"]',
      )
      .first();
    if ((await submit.count()) > 0) {
      await submit
        .waitFor({ state: "visible", timeout: 30000 })
        .catch(() => {});
      if (!headed) {
        // DOM click does not wait for actionability. GOG enables this button
        // after its asynchronous form/security checks have completed.
        const button = await submit.elementHandle();
        try {
          await page.waitForFunction(
            (element) => element && !element.disabled && element.getAttribute("aria-disabled") !== "true",
            button,
            { polling: 100, timeout: 30000 },
          );
        } finally {
          await button?.dispose();
        }
      }
      if (headed) await submit.scrollIntoViewIfNeeded().catch(() => {});
      await (
        headed ? submit.click() : submit.evaluate((button) => button.click())
      ).catch(async () => {
        try {
          await submit.click({ force: true });
        } catch {}
      });
    } else {
      await page.keyboard.press("Enter");
    }

    let code = null;
    for (let i = 0; i < 150 && !code; i++) {
      const url = page.url();
      if (url.startsWith(`${GOG_EMBED}/on_login_success`)) {
        try {
          code = new URL(url).searchParams.get("code");
        } catch {}
      }
      if (!code) await page.waitForTimeout(200);
    }
    if (!code) throw new Error("GOG_LOGIN_FAILED_NO_CODE");
    const token = await gogTokenRequest({
      grant_type: "authorization_code",
      code,
    });
    await gogSaveTokensEncrypted(token);
    return token;
  } finally {
    await closeSchemaResources({ browser }, { source: "gog-login" });
  }
}

async function gogEnsureAccessToken() {
  let tok = null;
  try {
    tok = await gogLoadTokensEncrypted();
  } catch {
    tok = null;
  }
  if (tok) {
    try {
      tok = await gogRefreshIfNeeded(tok);
      return tok;
    } catch {
      tok = null;
    }
  }
  tok = await gogHeadlessLogin();
  return tok;
}

let gogSchemaClient;
function getGogSchemaClient() {
  return gogSchemaClient ||= createGogAchievementsClient({ getAccessToken: gogEnsureAccessToken, timeoutMs: 20000 });
}

async function cleanupEmptyGeneratedSchemaArtifacts(outDir) {
  const targetDir = path.resolve(String(outDir || "").trim());
  if (!targetDir) return;

  const achievementsJsonPath = path.join(targetDir, "achievements.json");
  try {
    const raw = await fs.readFile(achievementsJsonPath, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === 0) {
      await fs.unlink(achievementsJsonPath).catch(() => {});
    }
  } catch {}

  const imgDir = path.join(targetDir, "img");
  try {
    const imgEntries = await fs.readdir(imgDir);
    if (imgEntries.length === 0) {
      await fs.rmdir(imgDir).catch(() => {});
    }
  } catch {}

  try {
    const remaining = await fs.readdir(targetDir);
    if (remaining.length === 0) {
      await fs.rmdir(targetDir).catch(() => {});
    }
  } catch {}
}

async function processGogApp(productId, outBaseDir) {
  const appid = String(productId);
  const base = outBaseDir
    ? path.resolve(outBaseDir)
    : path.join(process.cwd(), "_OUTPUT");
  const outDir = path.join(base, "gog", appid);
  const imgDir = path.join(outDir, "img");

  const { items, httpStatus } = await schemaDownloadRequest("gog-schema", () =>
    getGogSchemaClient().fetch(appid, "english"),
  );
  let results = [];
  const seenUrls = new Set();
  let imageDirReady = false;

  const ensureImageDir = async () => {
    if (imageDirReady) return;
    await fs.mkdir(imgDir, { recursive: true });
    imageDirReady = true;
  };

  const downloadImageIfNeeded = async (url, fallbackName) => {
    if (!url || seenUrls.has(url)) return "";
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return "";
    }
    const baseName =
      sanitize(
        parsed.pathname
          .split("/")
          .pop()
          .replace(/\.[^.]+$/, ""),
      ) || sanitize(fallbackName || "gog_icon");
    const fileName = `${baseName}${extFromUrl(url)}`;
    await ensureImageDir();
    await download(url, path.join(imgDir, fileName));
    seenUrls.add(url);
    return `img/${fileName}`;
  };

  for (const entry of items || []) {
    if (
      EMULATOR_CASCADE &&
      (!entry || !String(entry.achievement_key || "").trim())
    ) {
      throw new Error(
        "GOG achievements response contains an invalid achievement",
      );
    }
    const unlocked = entry?.image_url_unlocked || "";
    const locked = entry?.image_url_locked || "";
    const fallbackBase =
      entry?.achievement_key || entry?.name || `gog_${results.length}`;
    const iconRel = await downloadImageIfNeeded(
      unlocked,
      `${fallbackBase}_icon`,
    );
    const grayRel = await downloadImageIfNeeded(locked, `${fallbackBase}_gray`);
    const hidden = entry?.visible ? 0 : 1;
    results.push({
      hidden,
      displayName: { english: entry?.name || "" },
      description: { english: entry?.description || "" },
      icon: iconRel,
      icon_gray: grayRel || iconRel,
      name: entry?.achievement_key || "",
    });
  }

  if (!results.length) {
    await cleanupEmptyGeneratedSchemaArtifacts(outDir);
    emit("info", `⏭ [${appid}] (GOG) No Achievements found!`);
    return { outDir, count: 0, source: "gog-gameplay", httpStatus };
  }

  let previousSchema = [];
  try { previousSchema = JSON.parse(await fs.readFile(path.join(outDir, "achievements.json"), "utf8")); } catch {}
  results = await localizeGogSchema(results, {
    productId: appid, client: getGogSchemaClient(), englishItems: items,
    languages: LANGS, previousSchema, log: emit,
  });
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(
    path.join(outDir, "achievements.json"),
    JSON.stringify(results, null, 2),
    "utf8",
  );
  await writeGogAchievementPercentagesSidecar(outDir, appid, results, items);
  await completeGamePresentation({ platform: "gog", appid, config_path: outDir });
  emit("info", `✅ [${appid}] (GOG) Achievements schema done.`);
  return { outDir, count: results.length };
}

/* ---------- Epic helpers ---------- */
const EPIC_LOCALE_MAP = {
  english: "en",
  french: "fr",
  german: "de",
  italian: "it",
  japanese: "ja",
  koreana: "ko",
  polish: "pl",
  brazilian: "pt-BR",
  russian: "ru",
  spanish: "es-ES",
  latam: "es-MX",
  schinese: "zh-CN",
  tchinese: "zh-TW",
};

const EPIC_GRAPHQL_LOCALE_MAP = {
  english: "en-US",
  french: "fr-FR",
  german: "de-DE",
  italian: "it-IT",
  japanese: "ja-JP",
  koreana: "ko-KR",
  polish: "pl-PL",
  brazilian: "pt-BR",
  russian: "ru-RU",
  spanish: "es-ES",
  latam: "es-MX",
  schinese: "zh-CN",
  tchinese: "zh-TW",
};

function epicLocaleForLang(lang) {
  const key = String(lang || "")
    .trim()
    .toLowerCase();
  return EPIC_LOCALE_MAP[key] || EPIC_LOCALE_MAP.english;
}

function epicGraphqlLocaleForLang(lang) {
  const key = String(lang || "")
    .trim()
    .toLowerCase();
  return EPIC_GRAPHQL_LOCALE_MAP[key] || EPIC_GRAPHQL_LOCALE_MAP.english;
}

function resolveEpicLangsToFetch() {
  const supported = Object.keys(EPIC_LOCALE_MAP);
  if (!HAS_CUSTOM_LANG_SELECTION) return [...supported];
  const supportedSet = new Set(supported);
  const selected = [];
  for (const lang of LANGS) {
    const token = normalizeLangToken(lang);
    if (!token || !supportedSet.has(token)) continue;
    if (!selected.includes(token)) selected.push(token);
  }
  return selected.length ? selected : ["english"];
}

const EPIC_LANGS = resolveEpicLangsToFetch();

async function fetchEpicAchievements(appid, locale) {
  const url = `https://api.epicgames.dev/epic/achievements/v1/public/achievements/product/${appid}/locale/${locale}?includeAchievements=true`;
  const r = await schemaDownloadRequest("epic-schema", () =>
    fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    }),
  );
  if (!r.ok) {
    reportSchemaDownloadError({ status: r.status }, "epic-schema");
    throw new Error(`Epic ${r.status} ${r.statusText}`);
  }
  const data = await schemaDownloadRequest("epic-schema", () => r.json());
  if (EMULATOR_CASCADE && !Array.isArray(data?.achievements)) {
    throw new Error("Epic achievements response is invalid");
  }
  return Array.isArray(data?.achievements) ? data.achievements : [];
}

function parseEpicAchievement(entry) {
  const ach = entry?.achievement || entry || {};
  const apiName = String(
    ach.name || ach.id || ach.apiName || ach.achievementName || "",
  ).trim();
  if (!apiName) return null;
  const displayName =
    ach.unlockedDisplayName ||
    ach.lockedDisplayName ||
    ach.displayName ||
    apiName;
  const description =
    ach.unlockedDescription || ach.lockedDescription || ach.description || "";
  const hidden = ach.hidden === true;
  const icon =
    ach.unlockedIconLink || ach.unlockedIcon || ach.unlockedIconUrl || "";
  const iconGray =
    ach.lockedIconLink || ach.lockedIcon || ach.lockedIconUrl || "";
  const rarityPercent = normalizeRarityPercent(
    ach?.rarity?.percent ?? entry?.rarity?.percent,
  );
  return {
    apiName,
    displayName,
    description,
    hidden,
    icon,
    icon_gray: iconGray,
    rarityPercent,
    StatsThresholds: require("./nemirtingas-epic-stats").normalizeThresholds(ach.statThresholds ?? ach.StatsThresholds),
  };
}

function normalizeHidden(descEN) {
  if (!descEN) return { hidden: 0, clean: "" };

  let s = String(descEN)
    .replace(/\u00A0/g, " ")
    .trim();
  let hidden = 0;

  // SteamDB: "Hidden achievement:"
  if (/^\s*Hidden achievement:/i.test(s)) {
    hidden = 1;
    s = s.replace(/^\s*Hidden achievement:\s*/i, "").trim();
  }

  // Legacy generic hidden-description marker.
  else if (/^\s*This achievement is hidden\.\s*/i.test(s)) {
    hidden = 1;
    s = s.replace(/^\s*This achievement is hidden\.\s*/i, "").trim();
  }

  return { hidden, clean: s };
}

function normalizeMatchText(value) {
  if (!value) return "";
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function buildMatchKey(title, description) {
  const t = normalizeMatchText(title);
  if (!t) return "";
  const d = normalizeMatchText(description);
  return `${t}|${d}`;
}

function mapExophasePlatformForScrape(meta, fallback = "steam") {
  const raw = String(meta?.platform || "")
    .toLowerCase()
    .trim();
  if (!raw) return fallback;
  if (raw === "uplay") return "steam";
  if (raw === "steam") return "steam";
  return fallback;
}

async function enrichScrapedWithExophase(achievements, exoData, imgDir, appid) {
  const items = exoData?.items || [];
  if (!items.length || !Array.isArray(achievements) || !achievements.length) {
    return { updated: false, matched: 0, icons: 0 };
  }

  const keyMap = new Map();
  const keyDupes = new Set();
  const titleMap = new Map();
  const titleDupes = new Set();

  const register = (map, dupes, key, item) => {
    if (!key) return;
    const prev = map.get(key);
    if (prev && prev !== item) {
      dupes.add(key);
      return;
    }
    map.set(key, item);
  };

  for (const item of items) {
    const titles = item?.titles || {};
    const descriptions = item?.descriptions || {};
    for (const langKey of Object.keys(titles)) {
      const title = titles[langKey] || "";
      const desc = descriptions[langKey] || "";
      const key = buildMatchKey(title, desc);
      register(keyMap, keyDupes, key, item);
      const titleKey = normalizeMatchText(title);
      register(titleMap, titleDupes, titleKey, item);
    }
  }

  if (keyDupes.size || titleDupes.size) {
    emit("warn", "steam-scrape:exophase:duplicates", {
      appid,
      keyDuplicates: keyDupes.size,
      titleDuplicates: titleDupes.size,
    });
  }

  let updated = false;
  let matched = 0;

  for (const entry of achievements) {
    const title = entry?.displayName?.english || "";
    const desc = entry?.description?.english || "";
    let match = null;
    const key = buildMatchKey(title, desc);
    if (key && !keyDupes.has(key)) {
      match = keyMap.get(key) || null;
    }
    if (!match) {
      const titleKey = normalizeMatchText(title);
      if (titleKey && !titleDupes.has(titleKey)) {
        match = titleMap.get(titleKey) || null;
      }
    }
    if (!match) continue;

    matched += 1;
    const titles = match.titles || {};
    const descriptions = match.descriptions || {};
    for (const [langKey, value] of Object.entries(titles)) {
      if (!value) continue;
      entry.displayName = entry.displayName || {};
      entry.displayName[langKey] = value;
      updated = true;
    }
    for (const [langKey, value] of Object.entries(descriptions)) {
      if (!value) continue;
      entry.description = entry.description || {};
      entry.description[langKey] = value;
      updated = true;
    }

    // Images have already been downloaded by the schema provider.
  }

  emit("info", "steam-scrape:exophase:merged", {
    appid,
    matched,
    updated,
  });

  return { updated, matched };
}

function createLimiter(concurrency = 1) {
  let active = 0;
  const q = [];
  const run = () => {
    if (active >= concurrency || !q.length) return;
    const { fn, resolve, reject } = q.shift();
    active++;
    Promise.resolve()
      .then(fn)
      .then((v) => {
        active--;
        resolve(v);
        run();
      })
      .catch((e) => {
        active--;
        reject(e);
        run();
      });
  };
  return (fn) =>
    new Promise((res, rej) => {
      q.push({ fn, resolve: res, reject: rej });
      run();
    });
}
const appLimit = createLimiter(appsConcurrency);

async function launchBrowserSafe(opts = {}) {
  const baseArgs = ["--disable-blink-features=AutomationControlled"];

  return launchPlaywrightBrowser("playwright-core", {
    headless: !headed,
    args: baseArgs,
    ...opts,
  });
}

/* ---------- Steam Web API ---------- */
async function readApiKey() {
  if (inlineKey) return inlineKey;
  const candidates = [
    path.join(__dirname, "my_login.txt"),
    ...(USERDATA_DIR ? [path.join(USERDATA_DIR, "my_login.txt")] : []),
  ];
  //emit('info', 'Look for my_login.txt');

  for (const fp of candidates) {
    try {
      const txt = await fs.readFile(fp, "utf8");
      const line = txt
        .split(/\r?\n/)
        .find((l) => /^\s*(key|apikey|steam_api_key)\s*=/i.test(l)); // <— /i
      if (line) {
        const val = line.split("=").slice(1).join("=").trim();
        if (val) {
          //emit('info', `Steam API key loaded`);
          return val;
        }
      }
    } catch {}
  }
  //emit('warn', 'Steam API key not found. Running in Schema Parse / Steam JSON / SteamCommunity / SteamDB mode.');
  return "";
}

const STEAM_API_TIMEOUT_MS = 15000;
const STEAM_API_GAP_MS = 250;

async function fetchJsonWithTimeout(url, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) reportSchemaDownloadError({ status: r.status }, "steam-api");
    return { response: r, json: r.ok ? await r.json() : {} };
  } catch (error) {
    reportSchemaDownloadError(error, "steam-api");
    throw error;
  } finally {
    clearTimeout(t);
  }
}

function getSteamLangVariants(lang) {
  const raw = String(lang || "").trim();
  if (!raw) return [];
  const lower = raw.toLowerCase();
  if (lower === "latam") {
    const alt = raw === "latam" ? "LATAM" : "latam";
    return raw === alt ? [raw] : [raw, alt];
  }
  return [raw];
}
async function fetchSchemaLang(appid, key, lang) {
  const base = `https://api.steampowered.com/ISteamUserStats/GetSchemaForGame/v2/?key=${encodeURIComponent(
    key,
  )}&appid=${encodeURIComponent(appid)}`;
  let lastErr = null;
  const variants = getSteamLangVariants(lang);

  for (const variant of variants) {
    const urls = [
      `${base}&language=${encodeURIComponent(variant)}`,
      `${base}&l=${encodeURIComponent(variant)}`,
    ];
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      const mode = i === 0 ? "language" : "l";
      try {
        emit("info", "steam-schema:request", { appid, lang: variant, mode });
        const { response: r, json: j } = await fetchJsonWithTimeout(
          url,
          STEAM_API_TIMEOUT_MS,
        );
        if (!r.ok)
          throw new Error(`Steam API ${appid} ${variant} HTTP ${r.status}`);
        if (
          EMULATOR_CASCADE &&
          (!j?.game || typeof j.game !== "object" || Array.isArray(j.game))
        ) {
          throw new Error("Steam schema response is incomplete");
        }
        const rawAchievements = j?.game?.availableGameStats?.achievements;
        if (
          EMULATOR_CASCADE &&
          j?.game?.availableGameStats != null &&
          (typeof j.game.availableGameStats !== "object" ||
            Array.isArray(j.game.availableGameStats))
        ) {
          throw new Error("Steam schema stats response is invalid");
        }
        if (rawAchievements !== undefined && !Array.isArray(rawAchievements)) {
          throw new Error("Steam schema achievements response is invalid");
        }
        const list = j?.game?.availableGameStats?.achievements || [];
        if (!list.length) {
          emit("warn", "steam-schema:empty", { appid, lang: variant, mode });
          if (
            EMULATOR_CASCADE &&
            typeof j?.game?.gameName === "string" &&
            j.game.gameName.trim() &&
            (j.game.availableGameStats || j.game.gameVersion !== undefined)
          ) {
            const empty = new Map();
            empty.noAchievements = true;
            empty.displayName = j.game.gameName;
            return empty;
          }
          continue;
        }
        const map = new Map();
        map.displayName = j?.game?.gameName || "";
        setSchemaDownloadName(map.displayName);
        for (const a of list) {
          if (!a || !a.name) continue;
          map.set(a.name, {
            displayName: a.displayName || "",
            description: a.description || "",
            hidden: Number(a.hidden) ? 1 : 0,
            icon: a.icon || "",
            icongray: a.icongray || "",
          });
        }
        emit("info", "steam-schema:success", {
          appid,
          lang: variant,
          mode,
          count: map.size,
        });
        if (EMULATOR_CASCADE && !map.size)
          throw new Error("Steam schema contains no valid achievement entries");
        return map;
      } catch (err) {
        lastErr = err;
        emit("warn", "steam-schema:failed", {
          appid,
          lang: variant,
          mode,
          error: err?.message || String(err),
        });
      }
      if (i < urls.length - 1 && STEAM_API_GAP_MS > 0) {
        await sleep(STEAM_API_GAP_MS);
      }
    }
  }

  if (lastErr) throw lastErr;
  return new Map();
}
async function fetchAchievementsLang(appid, key, lang) {
  const base = `https://api.steampowered.com/IPlayerService/GetGameAchievements/v1/?appid=${encodeURIComponent(appid)}${
    key ? `&key=${encodeURIComponent(key)}` : ""}`;
  let lastErr = null;
  const variants = getSteamLangVariants(lang);

  for (const variant of variants) {
    const urls = [
      `${base}&language=${encodeURIComponent(variant)}`,
      `${base}&l=${encodeURIComponent(variant)}`,
    ];
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      const mode = i === 0 ? "language" : "l";
      try {
        emit("info", "steam-achievements:request", {
          appid,
          lang: variant,
          mode,
        });
        const { response: r, json: j } = await fetchJsonWithTimeout(
          url,
          STEAM_API_TIMEOUT_MS,
        );
        if (!r.ok)
          throw new Error(
            `Steam Achievements API ${appid} ${variant} HTTP ${r.status}`,
          );
        if (
          (!j?.response ||
            typeof j.response !== "object" ||
            Array.isArray(j.response))
        ) {
          throw new Error("Steam achievements response is incomplete");
        }
        if (
          j?.response?.success === false ||
          j?.success === false ||
          (j?.response?.achievements !== undefined &&
            !Array.isArray(j.response.achievements))
        ) {
          throw new Error(
            "Steam achievements request failed or returned an invalid list",
          );
        }
        if (!Array.isArray(j.response.achievements)) {
          throw new Error("Steam achievements response is missing its achievement list");
        }
        const list = j.response.achievements;
        if (!list.length) {
          emit("warn", "steam-achievements:empty", {
            appid,
            lang: variant,
            mode,
          });
          if (EMULATOR_CASCADE && Array.isArray(j?.response?.achievements)) {
            const empty = new Map();
            empty.noAchievements = true;
            return empty;
          }
          continue;
        }

        const map = new Map();
        for (const a of list) {
          const apiName = a?.internal_name || a?.name || "";
          if (typeof apiName !== "string" || !apiName.trim() || map.has(apiName)) {
            throw new Error("Steam achievements response has invalid or duplicate API IDs");
          }
          map.set(apiName, {
            displayName: a?.localized_name || "",
            description: a?.localized_desc || "",
            hidden: a?.hidden ? 1 : 0,
            icon: normalizeSteamIconUrl(appid, a?.icon || ""),
            icongray: normalizeSteamIconUrl(
              appid,
              a?.icon_gray || a?.icongray || "",
            ),
            rarityPercent: normalizeRarityPercent(a?.player_percent_unlocked),
          });
        }
        emit("info", "steam-achievements:success", {
          appid,
          lang: variant,
          mode,
          count: map.size,
        });
        if (EMULATOR_CASCADE && !map.size)
          throw new Error("Steam API contains no valid achievement entries");
        return map;
      } catch (err) {
        lastErr = err;
        emit("warn", "steam-achievements:failed", {
          appid,
          lang: variant,
          mode,
          error: err?.message || String(err),
        });
      }
      if (i < urls.length - 1 && STEAM_API_GAP_MS > 0) {
        await sleep(STEAM_API_GAP_MS);
      }
    }
  }

  if (lastErr) throw lastErr;
  return new Map();
}

async function writeAchievementPercentagesSidecar(
  outDir,
  appid,
  finalAchievements,
  strip,
  fallback = null,
) {
  let source = RARITY_SOURCES.steamGlobal;
  try {
    emitRarity("info", "rarity:steam:request", { appid, source });
    let rawMap = await fetchSteamGlobalAchievementPercentages(appid, {
      timeoutMs: STEAM_API_TIMEOUT_MS,
    }).catch((error) => {
      if (!fallback?.map?.size) throw error;
      emitRarity("warn", "rarity:steam:fallback", { appid, error: error.message });
      return new Map();
    });
    if (!rawMap.size && fallback?.map?.size) {
      rawMap = fallback.map;
      source = fallback.source;
    }
    if (!rawMap.size) {
      emitRarity("warn", "rarity:steam:empty", { appid, source });
    } else {
      emitRarity("info", "rarity:steam:success", {
        appid,
        source,
        fetchedCount: rawMap.size,
      });
    }
    const resolveName = strip
      ? createUplayNameResolver(finalAchievements)
      : null;
    const entries = buildRarityEntriesForSchema(rawMap, finalAchievements, {
      normalizeName: (name) =>
        resolveName ? resolveName(name) || "" : normalizeAchievementName(name),
    });
    const filePath = writeRaritySidecar(outDir, appid, entries, {
      source,
    });
    emitRarity("info", "rarity:steam:written", {
      appid,
      source,
      sidecarPath: filePath,
      fetchedCount: rawMap.size,
      matchedCount: entries.length,
    });
  } catch (err) {
    emitRarity("warn", "rarity:steam:failed", {
      appid,
      source,
      error: err?.message || String(err),
    });
  }
}

async function writeEpicAchievementPercentagesSidecar(
  outDir,
  appid,
  finalAchievements,
  rawMap = null,
  namespace = "",
) {
  const source = RARITY_SOURCES.epicPublic;
  try {
    emitRarity("info", "rarity:epic:request", { appid, source });
    let rarityMap = rawMap instanceof Map ? rawMap : null;
    if (!rarityMap?.size) {
      for (const lookupId of [...new Set([namespace, appid].filter(Boolean))]) {
        try {
          rarityMap = await fetchEpicGlobalAchievementPercentages(lookupId, {
            locale: "en",
            timeoutMs: STEAM_API_TIMEOUT_MS,
          });
          if (rarityMap.size) break;
        } catch (err) {
          emitRarity("warn", "rarity:epic:lookup-failed", {
            appid,
            lookupId,
            error: err?.message || String(err),
          });
        }
      }
    }
    if (!rarityMap?.size) {
      emitRarity("warn", "rarity:epic:empty", { appid, source });
      return;
    }
    emitRarity("info", "rarity:epic:success", {
      appid,
      source,
      fetchedCount: rarityMap.size,
    });
    const entries = buildRarityEntriesForSchema(rarityMap, finalAchievements, {
      normalizeName: (name) =>
        typeof name === "string" || typeof name === "number"
          ? String(name).trim()
          : "",
    });
    const filePath = writeRaritySidecar(outDir, appid, entries, {
      source,
    });
    emitRarity("info", "rarity:epic:written", {
      appid,
      source,
      sidecarPath: filePath,
      fetchedCount: rarityMap.size,
      matchedCount: entries.length,
    });
  } catch (err) {
    emitRarity("warn", "rarity:epic:failed", {
      appid,
      source,
      error: err?.message || String(err),
    });
  }
}

async function writeGogAchievementPercentagesSidecar(
  outDir,
  appid,
  finalAchievements,
  rawItems = null,
) {
  const source = RARITY_SOURCES.gogGameplay;
  try {
    emitRarity("info", "rarity:gog:request", { appid, source });
    const rarityMap = buildGogGlobalAchievementPercentagesMap(rawItems);
    if (!rarityMap.size) {
      emitRarity("warn", "rarity:gog:empty", { appid, source });
    } else {
      emitRarity("info", "rarity:gog:success", {
        appid,
        source,
        fetchedCount: rarityMap.size,
      });
    }
    const entries = buildRarityEntriesForSchema(rarityMap, finalAchievements, {
      normalizeName: (name) =>
        typeof name === "string" || typeof name === "number"
          ? String(name).trim()
          : "",
    });
    const filePath = writeRaritySidecar(outDir, appid, entries, {
      source,
    });
    emitRarity("info", "rarity:gog:written", {
      appid,
      source,
      sidecarPath: filePath,
      fetchedCount: rarityMap.size,
      matchedCount: entries.length,
    });
  } catch (err) {
    emitRarity("warn", "rarity:gog:failed", {
      appid,
      source,
      error: err?.message || String(err),
    });
  }
}

/* ---------- Scraping SteamDB ---------- */
function extractSteamDbFromHtml(html, baseUrl, appid) {
  const $ = cheerio.load(html || "");
  const rows = [];
  const seen = new Set();
  const communityAssets = $("#js-achievements").attr("data-community-assets");

  const list = $('[id^="achievement-"]');
  list.each((_, el) => {
    const $el = $(el);
    const id = String($el.attr("id") || "");
    if (!id || !id.startsWith("achievement-")) return;

    const apiName =
      safeText(
        $el
          .find(
            "div.achievement_inner > div > div.achievement_right > div.achievement_api",
          )
          .first()
          .text(),
      ) || id.replace(/^achievement-/, "");

    const nameEN = safeText(
      $el
        .find(
          "div.achievement_inner > div > div:nth-child(1) > div.achievement_name",
        )
        .first()
        .text(),
    );
    const descEN0 = safeText(
      $el
        .find(
          "div.achievement_inner > div > div:nth-child(1) > div.achievement_desc",
        )
        .first()
        .text(),
    );
    const { hidden, clean: descEN } = normalizeHidden(descEN0);

    const imageUrl = (selector) =>
      resolveSteamDbImageUrl(
        $el.find(selector).first().attr(),
        baseUrl,
        appid,
        communityAssets,
      );
    const iconUrl =
      imageUrl("div.achievement_inner > img") ||
      imageUrl(".achievement_inner picture img") ||
      imageUrl(".achievement_inner picture source");
    const iconGrayUrl = imageUrl("div.achievement_checkmark > img");

    const key = apiName || nameEN;
    if (!key || seen.has(key)) return;
    seen.add(key);

    rows.push({ apiName, nameEN, descEN, hidden, iconUrl, iconGrayUrl });
  });

  const title =
    safeText($('[id="main"] .pagehead-title h1').first().text()) ||
    safeText($("h1").first().text()) ||
    safeText($("title").text()) ||
    "";

  return { rows, title };
}

async function closeSchemaResources(resources, meta = {}) {
  const startedAt = Date.now();
  emit("info", "schema:cleanup:start", meta);
  for (const [name, timeoutMs] of [
    ["page", 2000],
    ["ctx", 2000],
    ["browser", 5000],
  ]) {
    if (!resources[name]) continue;
    let timer;
    try {
      await Promise.race([
        Promise.resolve().then(() => resources[name].close()),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const error = new Error(`${name} close exceeded ${timeoutMs} ms`);
            error.code = "SCHEMA_CLEANUP_TIMEOUT";
            reject(error);
          }, timeoutMs);
        }),
      ]);
      emit("info", "schema:cleanup:closed", { ...meta, resource: name });
    } catch (error) {
      // Resource cleanup never replaces an achievements result or prevents
      // attempts to close the remaining resources.
      warn(
        error.code === "SCHEMA_CLEANUP_TIMEOUT"
          ? "schema:cleanup:timeout"
          : "schema:cleanup:failed",
        {
          ...meta,
          resource: name,
          error: String(error.message || error),
        },
      );
    } finally {
      clearTimeout(timer);
    }
  }
  emit("info", "schema:cleanup:finished", {
    ...meta,
    durationMs: Date.now() - startedAt,
  });
}

async function createSteamScrapeSession(appid) {
  const browser = await launchBrowserSafe({
    headless: !headed,
    args: ["--disable-blink-features=AutomationControlled"],
  });
  let ctx, page, closing;
  const close = () =>
    (closing ||= closeSchemaResources(
      { page, ctx, browser },
      { appid, source: "steam-scrape" },
    ));
  try {
    ctx = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121 Safari/537.36",
      viewport: { width: 1400, height: 1000 },
    });

    await ctx.route("**/*", async (route) => {
      const u = route.request().url();
      try {
        if (/\.(mp4|webm|gif|woff2?|ttf|otf)$/i.test(u)) await route.abort();
        else await route.continue();
      } catch (error) {
        if (!closing)
          warn("steam-scrape:route-failed", {
            appid,
            error: String(error.message || error),
          });
      }
    });

    page = await ctx.newPage();
    page.setDefaultTimeout(15000);

    return { browser, ctx, page, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function classifyEmptySteamPage(page, appid, source, response) {
  if (response?.status() === 404)
    return { rows: [], title: "", outcome: "not-found" };
  if (response && response.status() >= 400)
    throw new Error(`${source} HTTP ${response.status()}`);
  const body = await page.locator("body").innerText();
  if (
    /cloudflare|just a moment|verify you are human|access denied/i.test(body)
  ) {
    throw new Error(`${source} page is blocked`);
  }
  if (
    /\b(?:app|game|application)\b.{0,50}(?:not found|does not exist)|requested (?:page|resource).{0,30}not found/i.test(
      body,
    )
  ) {
    return { rows: [], title: "", outcome: "not-found" };
  }
  let title = safeText(
    await page
      .locator(
        "h1",
      )
      .first()
      .textContent()
      .catch(() => ""),
  );
  if (/^(?:SteamDB|Error|Not Found|Unknown App)$/i.test(title))
    title = "";
  const explicitEmpty =
    /\bno achievements\b|\b0 achievements\b|does not have (?:any )?achievements|no stats (?:are )?available/i.test(
      body,
    );
  return {
    rows: [],
    title,
    outcome:
      explicitEmpty && title ? "identified-no-achievements" : "ambiguous",
  };
}

async function scrapeSteamDB(appid, sharedSession = null) {
  const url = `https://steamdb.info/app/${appid}/stats/`;
  log(`[${appid}] open`, url);

  const session = sharedSession || (await createSteamScrapeSession(appid));
  const ownsSession = !sharedSession;
  const { page } = session;
  const response = await schemaDownloadRequest("steamdb-schema", () =>
    page.goto(url, { waitUntil: "domcontentloaded" }),
  );
  if (response)
    reportSchemaDownloadError({ status: response.status() }, "steamdb-schema");

  const list = page.locator('[id^="achievement-"]');
  await list
    .first()
    .waitFor({ state: "attached" })
    .catch(() => {});
  const count = await list.count();
  if (!count) {
    if (EMULATOR_CASCADE) {
      try {
        return await classifyEmptySteamPage(page, appid, "steamdb", response);
      } finally {
        if (ownsSession) await session.close();
      }
    }
    if (ownsSession) {
      await session.close();
    }
    throw new Error("No achievements found");
  }
  log(`[${appid}] achievements: ${count}`);

  // HTML-first extraction (faster), DOM fallback if needed
  let html = "";
  try {
    html = await page.content();
  } catch {}
  let extracted = { rows: [], title: "" };
  if (html) {
    extracted = extractSteamDbFromHtml(html, url, appid);
  }

  let rows = extracted.rows || [];
  let gameTitle = extracted.title || "";

  if (!rows.length) {
    async function extractImgUrl(el, selector, baseUrl) {
      const img = el.locator(selector).first();
      if (!(await img.count())) return "";
      const attributes = await img.evaluate((node) => ({
        image: Object.fromEntries(
          Array.from(node.attributes, (attr) => [attr.name, attr.value]),
        ),
        communityAssets: document
          .querySelector("#js-achievements")
          ?.getAttribute("data-community-assets"),
      }));
      return resolveSteamDbImageUrl(
        attributes.image,
        baseUrl,
        appid,
        attributes.communityAssets,
      );
    }
    const extractGrayUrl = (el, baseUrl) =>
      extractImgUrl(el, "div.achievement_checkmark > img", baseUrl);

    rows = [];
    for (let i = 0; i < count; i++) {
      const el = list.nth(i);
      const id = await el.getAttribute("id").catch(() => null);
      if (!id || !id.startsWith("achievement-")) continue;

      const apiName =
        safeText(
          await el
            .locator(
              "div.achievement_inner > div > div.achievement_right > div.achievement_api",
            )
            .textContent()
            .catch(() => ""),
        ) || id.replace(/^achievement-/, "");
      const nameEN =
        safeText(
          await el
            .locator(
              "div.achievement_inner > div > div:nth-child(1) > div.achievement_name",
            )
            .textContent()
            .catch(() => ""),
        ) || "";
      const descEN0 =
        safeText(
          await el
            .locator(
              "div.achievement_inner > div > div:nth-child(1) > div.achievement_desc",
            )
            .textContent()
            .catch(() => ""),
        ) || "";
      const { hidden, clean: descEN } = normalizeHidden(descEN0);

      let iconUrl = await extractImgUrl(el, "div.achievement_inner > img", url);
      if (!iconUrl)
        iconUrl = await extractImgUrl(
          el,
          ".achievement_inner picture img",
          url,
        );
      let iconGrayUrl = await extractGrayUrl(el, url);

      rows.push({ apiName, nameEN, descEN, hidden, iconUrl, iconGrayUrl });
      if (verbose && i % 10 === 0) log(`[${appid}] scraped ${i + 1}/${count}`);
    }

    if (!gameTitle) {
      gameTitle = safeText(
        await page
          .locator("h1")
          .first()
          .textContent()
          .catch(() => ""),
      );
    }
  }

  if (ownsSession) {
    await session.close();
  }
  return { rows, title: gameTitle };
}

/* ---------- Direct SteamCommunity JSON metadata ---------- */
async function requestSteamMetadata(url, source) {
  return schemaDownloadRequest(source, async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), STEAM_API_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        signal: ctrl.signal,
        headers: { Accept: "text/html" },
      });
      if (!response.ok) throw new Error(`${source} HTTP ${response.status}`);
      return await response.text();
    } finally { clearTimeout(timer); }
  });
}

async function fetchCommunitySchema(appid, lang) {
  // The legacy /stats URL drops the language during its redirect.
  const language = String(lang || "english").trim().toLowerCase();
  const url = `https://steamcommunity.com/achievements/${encodeURIComponent(appid)}?l=${encodeURIComponent(language)}`;
  return parseSteamCommunitySchema(await requestSteamMetadata(url, "steamcommunity-schema"), appid);
}

async function fetchSteamCommunity(appid) {
  const base = await fetchCommunitySchema(appid, "english");
  if (!base.rows.length) return { ...base, missingLanguages: [] };
  let rows = base.rows;
  const missingLanguages = [];
  const languages = new Map([["english", base.rows]]);
  for (const lang of uniqueLangsWithEnglish(STEAM_LANGS)) {
    if (lang === "english") continue;
    const language = String(lang).trim().toLowerCase();
    try {
      if (!languages.has(language)) languages.set(language, (await fetchCommunitySchema(appid, language)).rows);
      const translated = languages.get(language);
      rows = mergeSteamCommunityLanguage(rows, translated, lang);
      const ids = new Set(translated.map((row) => row.apiName));
      if (base.rows.some((row) => !ids.has(row.apiName))) missingLanguages.push(lang);
    } catch (error) {
      missingLanguages.push(lang);
      warn("steamcommunity:language-failed", { appid, lang, error: error.message });
    }
  }
  return { ...base, rows, missingLanguages };
}

async function buildSteamAchievementsFromMaps(appid, imgDir, perLangByApi, langsToFetch) {
  const achievements = [];
  // 3) take EN
  let enMap = perLangByApi["english"];
  if (!enMap || enMap.size === 0) {
    // fallback: all langs
    const keys = new Set();
    for (const m of Object.values(perLangByApi))
      for (const k of m.keys()) keys.add(k);
    enMap = new Map(Array.from(keys).map((k) => [k, {}]));
  }

  for (const [apiName, enEntry] of enMap.entries()) {
    // --- API ---
    const displayName = {};
    const description = {};
    let hidden = 0;

    displayName.english = enEntry?.displayName || "";
    description.english = enEntry?.description || "";
    if (enEntry?.hidden) hidden = 1;

    for (const lang of langsToFetch) {
      if (lang === "english") continue;
      const entry = perLangByApi[lang]?.get(apiName);
      if (entry?.displayName) displayName[lang] = entry.displayName;
      if (entry?.description) description[lang] = entry.description;
      if (entry?.hidden) hidden = 1;
    }

    // --- API Images ---
    let iconUrl = enEntry?.icon || "";
    let iconGrayUrl = enEntry?.icongray || "";
    if (!iconUrl || !iconGrayUrl) {
      for (const lang of langsToFetch) {
        const entry = perLangByApi[lang]?.get(apiName);
        if (!iconUrl && entry?.icon) iconUrl = entry.icon;
        if (!iconGrayUrl && entry?.icongray) iconGrayUrl = entry.icongray;
        if (iconUrl && iconGrayUrl) break;
      }
    }

    // --- download images ---
    let iconRel = "",
      iconGrayRel = "";
    if (iconUrl) {
      const baseName =
        sanitize(
          path.basename(new URL(iconUrl).pathname).replace(/\.[^.]+$/, ""),
        ) || sanitize(apiName + "_icon");
      const file = `${baseName}${extFromUrl(iconUrl)}`;
      if (await downloadSteamIcon(appid, iconUrl, path.join(imgDir, file))) {
        iconRel = `img/${file}`;
      }
    }
    if (iconGrayUrl) {
      const baseName =
        sanitize(
          path
            .basename(new URL(iconGrayUrl).pathname)
            .replace(/\.[^.]+$/, ""),
        ) || sanitize(apiName + "_gray");
      const file = `${baseName}${extFromUrl(iconGrayUrl)}`;
      if (await downloadSteamIcon(appid, iconGrayUrl, path.join(imgDir, file))) {
        iconGrayRel = `img/${file}`;
      }
    }

    achievements.push({
      hidden,
      displayName,
      description,
      icon: iconRel,
      icon_gray: iconGrayRel,
      name: apiName,
    });
  }
  return achievements;
}

function uniqueLangsWithEnglish(langs) {
  const s = new Set(langs || []);
  s.add("english");
  return Array.from(s);
}
async function buildAchievementsFromScrape(
  appid,
  imgDir,
  meta = {},
  sharedSession = null,
) {
  emitProgress({
    appid,
    phase: STEAM_SCRAPE_SOURCE === "steamdb" ? "fetchSteamDb" : "fetchSteamCommunity",
    detail: "Fetching SteamCommunity / SteamDB",
    percent: 24,
  });
  let scraped = [];
  let scrapedTitle = "";
  let session = typeof sharedSession === "function" ? null : sharedSession;
  let sourceUsed = "";
  let missingLanguages = [];
  let attemptedSource = "Steam scraping";
  const collectEvidence = (data, source) => {
    if (!meta.evidence) return;
    setFallbackGameName(meta.evidence, data?.title);
    if ((Array.isArray(data) ? data : data?.rows)?.length)
      meta.evidence.source = source;
    if (data?.outcome === "identified-no-achievements") {
      meta.evidence.noAchievements = true;
      meta.evidence.source = source;
    } else if (data?.outcome === "ambiguous") meta.evidence.ambiguous = true;
  };
  const runSteamDb = async () => {
    attemptedSource = "SteamDB";
    emitProgress({ appid, phase: "fetchSteamDb", detail: "Fetching SteamDB", percent: 24 });
    if (!session && typeof sharedSession === "function") session = await sharedSession();
    const data = session
      ? await scrapeSteamDB(appid, session)
      : await scrapeSteamDB(appid);
    collectEvidence(data, "steamdb");
    emit("info", "steam-scrape:source", { appid, source: "steamdb" });
    sourceUsed = "steamdb";
    if (Array.isArray(data)) {
      scraped = data;
    } else {
      scraped = data?.rows || [];
      scrapedTitle = data?.title || "";
    }
  };
  const runSteamCommunity = async () => {
    attemptedSource = "SteamCommunity";
    emitProgress({ appid, phase: "fetchSteamCommunity", detail: "Fetching SteamCommunity", percent: 24 });
    const data = await fetchSteamCommunity(appid);
    collectEvidence(data, "steamcommunity");
    emit("info", "steam-scrape:source", { appid, source: "steamcommunity" });
    sourceUsed = "steamcommunity";
    scraped = data.rows || [];
    scrapedTitle = data.title || "";
    missingLanguages = data.missingLanguages || [];
  };
  try {
    if (STEAM_SCRAPE_SOURCE === "steamcommunity") {
      await runSteamCommunity();
    } else if (STEAM_SCRAPE_SOURCE === "steamdb") {
      await runSteamDb();
    } else {
      try {
        await runSteamCommunity();
      } catch (error) {
        if (meta.evidence) meta.evidence.errors.push(String(error.message || error));
        warn(`[${appid}] SteamCommunity failed: ${error.message || error} -> trying SteamDB`);
      }
      if (!scraped.length) await runSteamDb();
    }
  } catch (error) {
    if (meta.evidence) meta.evidence.errors.push(String(error.message || error));
    warn(`[${appid}] ${attemptedSource} failed: ${error.message || error} -> continue`);
    scraped = [];
  }

  const results = [];
  const downloadTasks = [];
  const urlToRel = new Map();

  const registerUrl = (url, fallbackName) => {
    if (!url) return "";
    if (urlToRel.has(url)) return urlToRel.get(url) || "";
    let baseName = "";
    try {
      baseName = sanitize(
        path.basename(new URL(url).pathname).replace(/\.[^.]+$/, ""),
      );
    } catch {
      baseName = sanitize(fallbackName || "ach_icon");
    }
    const file = `${baseName}${extFromUrl(url)}`;
    const rel = `img/${file}`;
    urlToRel.set(url, rel);
    downloadTasks.push({ url, dest: path.join(imgDir, file) });
    return rel;
  };

  for (const a of scraped) {
    const enNorm = normalizeHidden(a.descEN || "");
    const hidden = enNorm.hidden ? 1 : a.hidden ? 1 : 0;

    const iconRel = registerUrl(a.iconUrl, `${a.apiName}_icon`);
    const iconGrayRel = a.iconGrayUrl
      ? registerUrl(a.iconGrayUrl, `${a.apiName}_gray`)
      : iconRel;

    results.push({
      hidden,
      displayName: { ...a.displayName, english: a.nameEN || "" },
      description: { ...a.description, english: enNorm.clean },
      icon: iconRel,
      icon_gray: iconGrayRel,
      name: a.apiName,
    });
  }

  if (downloadTasks.length) {
    await mapWithConcurrency(downloadTasks, 10, async (task) => {
      if (!task || !task.url) return;
      await downloadSteamIcon(appid, task.url, task.dest);
    });
  }

  for (const entry of results) {
    for (const field of ["icon", "icon_gray"]) {
      if (entry[field] && !isSteamImageFile(path.join(imgDir, path.basename(entry[field])))) entry[field] = "";
    }
  }

  const platform = mapExophasePlatformForScrape(meta, "steam");
  const title = (meta && meta.title) || scrapedTitle || "";
  const extraLanguages = sourceUsed === "steamcommunity"
    ? EXOPHASE_LANGS.filter((lang) => missingLanguages.includes(lang)) : EXOPHASE_LANGS;
  if (title && platform && results.length && extraLanguages.length) {
    emitProgress({ appid, phase: "fetchExtraLanguages", detail: "Fetching extra languages", percent: 64 });
    emit("info", "steam-scrape:exophase:start", { appid, title, platform });
    let exoData = null;
    let lastError = null;
    try {
      exoData = await fetchExophaseAchievementsMultiLang({
        title, platform, schemaAchievements: results,
        langKeys: extraLanguages, langMap: EXOPHASE_LANG_MAP, page: session?.page,
        logger: schemaLogger,
      });
    } catch (error) { lastError = error; }
    if (exoData) {
      await enrichScrapedWithExophase(results, exoData, imgDir, appid);
      emitProgress({
        appid,
        phase: "fetchExtraLanguages",
        detail: "Extra languages merged",
        percent: 78,
      });
    } else if (lastError) {
      warn("steam-scrape:exophase:failed", {
        appid,
        title, platform, code: lastError.code,
        error: lastError?.message || String(lastError),
      });
    }
  }

  return {
    achievements: results,
    source: sourceUsed,
    rarityMap: new Map(scraped.filter((row) => normalizeRarityPercent(row.rarityPercent) !== null)
      .map((row) => [row.apiName, normalizeRarityPercent(row.rarityPercent)])),
  };
}

/* ---------- Process ---------- */
function setFallbackGameName(evidence, displayName) {
  setSchemaDownloadName(displayName);
  if (!evidence || String(evidence.displayName || "").trim()) return;
  if (typeof displayName === "string" && displayName.trim()) {
    evidence.displayName = displayName.trim();
  }
}

async function processOneApp(appMeta, apiKey, outBaseDir, options = {}) {
  // results
  const meta =
    typeof appMeta === "object" && appMeta !== null
      ? appMeta
      : { uplayId: String(appMeta), steamId: String(appMeta), strip: false };
  const { uplayId, steamId, strip } = meta;
  const wantsGog =
    (meta && meta.platform === "gog") ||
    (!options.emulatorCascade && (PLATFORM_MODE === "gog" || GOG_MODE));
  const wantsEpic = meta && meta.platform === "epic";
  const folderId = String(uplayId);
  const appid = String(steamId);
  const base = outBaseDir
    ? path.resolve(outBaseDir)
    : path.join(process.cwd(), "_OUTPUT");
  const targetPlatform = wantsGog
    ? "gog"
    : wantsEpic
      ? "epic"
      : options.emulatorCascade
        ? meta.platform || "steam"
        : OUTPUT_PLATFORM;
  const epicNamespace = options.epicIdentity?.namespace || EPIC_NAMESPACE;
  const outDir = path.join(base, targetPlatform, folderId);
  const imgDir = path.join(outDir, "img");
  await fs.mkdir(imgDir, { recursive: true });

  const achievements = [];
  let steamRarityFallback = null;
  const epicRarityByApi = new Map();
  let steamLaunchMetadata = null;
  let steamLaunchMetadataSent = false;
  let steamSession = null;

  const canUseSchemaParse =
    getSchemaParsePlatform().supported &&
    !DISABLE_SCHEMA_PARSE &&
    !wantsGog &&
    !wantsEpic &&
    /^\d+$/.test(String(appid || ""));

  if (DISABLE_SCHEMA_PARSE && !wantsGog && !wantsEpic) {
    info("schema-parse:disabled-by-flag", {
      appid,
    });
  }

  const schemaParseBatchResults =
    options.schemaParseBatchResults instanceof Map
      ? options.schemaParseBatchResults
      : null;
  emitProgress({
    appid: folderId,
    phase: "preparing",
    detail: "Preparing schema generation",
    percent: 4,
  });
  const ensureSteamSession = async () => {
    if (!steamSession) {
      steamSession = await createSteamScrapeSession(appid);
    }
    return steamSession;
  };
  const closeSteamSession = async () => {
    if (!steamSession) return;
    await steamSession.close();
    steamSession = null;
  };
  const trySchemaParse = async (percent = 68) => {
    if (!canUseSchemaParse) return false;
    emit("info", "schema-parse:start", {
      appid,
      source:
        schemaParseBatchResults && schemaParseBatchResults.has(folderId)
          ? "batch"
          : "single",
    });
    emitProgress({
      appid: folderId,
      phase: "schemaParse",
      detail: "Generating local Steam schema",
      percent,
    });
    try {
      const result =
        schemaParseBatchResults && schemaParseBatchResults.has(folderId)
          ? schemaParseBatchResults.get(folderId)
          : await generateSteamSchemaWithSchemaParse({
              generationId: process.env?.ACHIEVEMENTS_SCHEMA_PARSE_OPERATION || `cli-${process.pid}`,
              appid,
              outDir,
              userDataDir: USERDATA_DIR,
              reason: "achievements-generator",
              onQueueState: ({ state }) =>
                emitProgress({
                  appid: folderId,
                  phase:
                    state === "queued" ? "waitingSchemaParse" : "schemaParse",
                  detail:
                    state === "queued" ? "" : "Generating local Steam schema",
                  percent,
                }),
            });
      setSchemaDownloadName(result?.displayName);
      reportSchemaDownloadDiagnostics(result, "schema-parse");
      if (!result?.ok || !Array.isArray(result.achievements)) {
        if (options.evidence) {
          setFallbackGameName(options.evidence, result?.displayName);
          if (result?.status === "identified-no-achievements") {
            options.evidence.noAchievements = true;
            options.evidence.source = "schema-parse";
            return true;
          }
          // Two independent metadata sources confirm that this Steam ID does
          // not exist. A scraper error must not overturn that confirmation.
          if (
            result?.status === "not-found" &&
            options.evidence.storeNotFound &&
            !options.evidence.displayName
          ) {
            options.evidence.notFound = true;
            options.evidence.source = "steam-store+schema-parse";
            return true;
          }
          if (result?.status === "technical-error")
            options.evidence.errors.push(result.error || result.reason);
          else if (result?.status !== "not-found")
            options.evidence.ambiguous = true;
        }
        return false;
      }
      achievements.push(...result.achievements);
      if (options.evidence) options.evidence.source = "schema-parse";
      setFallbackGameName(options.evidence, result.displayName);
      if (result.launchMetadata) {
        steamLaunchMetadata = result.launchMetadata;
      }
      emit("info", "schema-parse:used", {
        appid,
        count: result.achievements.length,
        itemName: String(result.displayName || "").trim() || undefined,
        source:
          schemaParseBatchResults && schemaParseBatchResults.has(folderId)
            ? "batch"
            : "single",
      });
      if (result.displayName || result.launchMetadata) {
        emitLaunchMetadata({
          appid,
          ...(result.launchMetadata || {}),
          folderId,
          displayName:
            String(
              options.evidence?.displayName || result.displayName || "",
            ).trim() || undefined,
        });
      }
      return true;
    } catch (err) {
      if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(err?.code)) throw err;
      // Process deadlines are not proof of a network problem. Only the
      // schema request diagnostics extracted by the adapter are reported.
      reportSchemaDownloadDiagnostics(err?.downloadWarnings, "schema-parse");
      if (options.evidence)
        options.evidence.errors.push(String(err.message || err));
      warn("schema-parse:failed", {
        appid,
        error: err?.message || String(err),
        ...buildCommandFailureMeta(err),
      });
      return false;
    }
  };

  const trySteamKeyless = async (percent) => {
    if (STEAM_SCRAPE_SOURCE !== "auto" || !/^\d+$/.test(appid)) return false;
    const maps = {};
    const langs = ["english", ...uniqueLangsWithEnglish(STEAM_LANGS).filter((lang) => lang !== "english")];
    for (let index = 0; index < langs.length; index++) {
      const lang = langs[index];
      emitProgress({ appid: folderId, phase: "fetchSteamApi", detail: "Fetching Steam achievements",
        current: index, total: langs.length, percent });
      try {
        maps[lang] = await fetchAchievementsLang(appid, "", lang);
      } catch (error) {
        if (options.evidence) options.evidence.errors.push(String(error.message || error));
        warn("steam-keyless:failed", { appid, lang, error: error.message });
      }
      // Do not issue every language request when the base schema is unavailable.
      if (lang === "english" && !maps.english?.size) return false;
      if (STEAM_API_GAP_MS > 0) await sleep(STEAM_API_GAP_MS);
    }
    const generated = await buildSteamAchievementsFromMaps(appid, imgDir, maps, langs);
    if (!generated.length) return false;
    achievements.push(...generated);
    steamRarityFallback = { source: "steam-game-achievements", map: new Map(
      [...maps.english].filter(([, row]) => row.rarityPercent !== null)
        .map(([name, row]) => [name, row.rarityPercent])) };
    if (options.evidence) options.evidence.source = "steam-keyless";
    emit("info", "steam-keyless:used", { appid, count: generated.length, languages: Object.keys(maps) });
    return true;
  };

  try {
    if (wantsGog) {
      return processGogApp(folderId, outBaseDir);
    }
    if (wantsEpic) {
      emitProgress({
        appid: folderId,
        phase: "fetchEpic",
        detail: "Fetching Epic achievements",
        percent: 18,
      });
      const langsToFetch = [...EPIC_LANGS];
      if (HAS_CUSTOM_LANG_SELECTION) {
        const supportedSet = new Set(Object.keys(EPIC_LOCALE_MAP));
        const unsupported = LANGS.filter((lang) => !supportedSet.has(lang));
        if (unsupported.length) {
          emit("warn", "epic:langs-unsupported", {
            appid,
            requested: LANGS,
            unsupported,
          });
        }
      }
      const perLangByApi = {};

      await Promise.all(
        (options.emulatorCascade ? ["english"] : langsToFetch).map(
          async (lang) => {
            const locale = epicLocaleForLang(lang);
            try {
              const items = await fetchEpicAchievements(
                epicNamespace || appid,
                locale,
              );
              perLangByApi[lang] = buildEpicAchievementMap(items);
              if (
                items.length &&
                !perLangByApi[lang].size &&
                options.evidence
              ) {
                options.evidence.ambiguous = true;
              }
            } catch (e) {
              emit("warn", `[${appid}] Epic API failed for ${lang}`, {
                appid,
                lang: locale,
                error: String(e?.message || e),
              });
              perLangByApi[lang] = new Map();
              if (options.evidence && !/\b404\b/.test(String(e.message || e)))
                options.evidence.errors.push(String(e.message || e));
            }
          },
        ),
      );

      if (!hasEpicAchievementRows(perLangByApi)) {
        try {
          const fallback = await fetchEpicArtifactAchievementsFallback(
            appid,
            langsToFetch,
            epicNamespace,
            options.emulatorCascade,
          );
          if (fallback?.identity) {
            emit("info", "epic:artifact-identity-resolved", {
              appid,
              artifactId: fallback.identity.artifactId || null,
              catalogItemId: fallback.identity.catalogItemId || null,
              namespace: fallback.identity.namespace || null,
              productId: fallback.productId || null,
              source: fallback.source || null,
            });
          }
          if (options.evidence && fallback) {
            options.evidence.errors.push(...(fallback.errors || []));
            if (fallback.confirmedEmpty && !options.evidence.ambiguous) {
              options.evidence.noAchievements = true;
              options.evidence.source = "epic-schema";
            }
          }
          if (hasEpicAchievementRows(fallback?.perLangByApi)) {
            for (const lang of langsToFetch) {
              perLangByApi[lang] = fallback.perLangByApi[lang] || new Map();
            }
          }
        } catch (e) {
          if (options.evidence)
            options.evidence.errors.push(String(e.message || e));
          emit("warn", "epic:artifact-fallback-failed", {
            appid,
            error: String(e?.message || e),
          });
        }
      }

      if (options.emulatorCascade && hasEpicAchievementRows(perLangByApi)) {
        await Promise.all(
          langsToFetch
            .filter((lang) => lang !== "english")
            .map(async (lang) => {
              if (perLangByApi[lang]?.size) return;
              try {
                const rows = await fetchEpicAchievements(
                  epicNamespace || appid,
                  epicLocaleForLang(lang),
                );
                const map = buildEpicAchievementMap(rows);
                if (map.size) perLangByApi[lang] = map;
              } catch (error) {
                warn("epic:localization-failed", {
                  appid,
                  lang,
                  error: String(error.message || error),
                });
              }
            }),
        );
      }

      let enMap = perLangByApi["english"];
      if (!enMap || enMap.size === 0) {
        enMap =
          Object.values(perLangByApi).find((m) => m && m.size > 0) || new Map();
      }

      for (const [apiName, enEntry = {}] of enMap.entries()) {
        const displayName = {};
        const description = {};
        let hidden = enEntry.hidden ? 1 : 0;
        let rarityPercent = normalizeRarityPercent(enEntry?.rarityPercent);

        displayName.english = enEntry.displayName || "";
        description.english = enEntry.description || "";

        for (const lang of langsToFetch) {
          if (lang === "english") continue;
          const entry = perLangByApi[lang]?.get(apiName);
          if (entry?.displayName) displayName[lang] = entry.displayName;
          if (entry?.description) description[lang] = entry.description;
          if (entry?.hidden) hidden = 1;
          if (rarityPercent === null) {
            rarityPercent = normalizeRarityPercent(entry?.rarityPercent);
          }
        }

        let iconUrl = enEntry.icon || "";
        let iconGrayUrl = enEntry.icon_gray || "";
        if (!iconUrl || !iconGrayUrl) {
          for (const lang of langsToFetch) {
            const entry = perLangByApi[lang]?.get(apiName);
            if (!iconUrl && entry?.icon) iconUrl = entry.icon;
            if (!iconGrayUrl && entry?.icon_gray) iconGrayUrl = entry.icon_gray;
          }
        }

        let iconRel = "";
        let iconGrayRel = "";
        if (iconUrl) {
          const baseName =
            sanitize(
              path.basename(new URL(iconUrl).pathname).replace(/\.[^.]+$/, ""),
            ) || sanitize(apiName);
          const file = `${baseName}${extFromUrl(iconUrl)}`;
          await download(iconUrl, path.join(imgDir, file));
          iconRel = `img/${file}`;
        }
        if (iconGrayUrl) {
          const baseName =
            sanitize(
              path
                .basename(new URL(iconGrayUrl).pathname)
                .replace(/\.[^.]+$/, ""),
            ) || sanitize(apiName + "_gray");
          const file = `${baseName}${extFromUrl(iconGrayUrl)}`;
          await download(iconGrayUrl, path.join(imgDir, file));
          iconGrayRel = `img/${file}`;
        } else {
          iconGrayRel = iconRel;
        }

        achievements.push({
          hidden,
          displayName,
          description,
          icon: iconRel,
          icon_gray: iconGrayRel,
          name: apiName,
          ...(enEntry.StatsThresholds?.length ? { StatsThresholds: enEntry.StatsThresholds } : {}),
        });
        if (rarityPercent !== null) {
          epicRarityByApi.set(String(apiName), rarityPercent);
        }
      }
    } else if (apiKey) {
      // ===== API-ONLY =====
      // 1) langs
      const langsToFetch = options.emulatorCascade
        ? [
            "english",
            ...uniqueLangsWithEnglish(STEAM_LANGS).filter(
              (lang) => lang !== "english",
            ),
          ]
        : uniqueLangsWithEnglish(STEAM_LANGS);
      emitProgress({
        appid: folderId,
        phase: "fetchSteamApi",
        detail: "Fetching Steam achievements",
        current: 0,
        total: langsToFetch.length,
        percent: 12,
      });

      // 2) keyed schema first -> fallback achievements endpoint
      const perLangByApi = {};
      for (let index = 0; index < langsToFetch.length; index += 1) {
        const lang = langsToFetch[index];
        let map = null;
        try {
          map = await fetchSchemaLang(appid, apiKey, lang);
        } catch (error) {
          if (options.evidence)
            options.evidence.errors.push(String(error.message || error));
          map = null;
        }
        const schemaMap = map;
        setFallbackGameName(options.evidence, schemaMap?.displayName);
        if (map && map.size) {
          perLangByApi[lang] = map;
          if (lang === "english" && options.evidence)
            options.evidence.source = "steam-schema-api";
        } else {
          emit("info", "steam-schema:fallback-achievements", { appid, lang });
          try {
            map = await fetchAchievementsLang(appid, apiKey, lang);
          } catch (error) {
            if (options.evidence)
              options.evidence.errors.push(String(error.message || error));
            map = null;
          }
          if (
            lang === "english" &&
            !map?.size &&
            (map?.noAchievements || schemaMap?.noAchievements) &&
            options.evidence?.displayName
          ) {
            return {
              outDir,
              count: 0,
              outcome: "identified-no-achievements",
              source: map?.noAchievements ? "steam-api" : "steam-schema-api",
            };
          }
          perLangByApi[lang] = map || new Map();
          if (lang === "english" && map?.size && options.evidence)
            options.evidence.source = "steam-api";
        }
        setFallbackGameName(options.evidence, map?.displayName);
        if (options.emulatorCascade && lang === "english" && !map?.size) break;
        if (STEAM_API_GAP_MS > 0) {
          await sleep(STEAM_API_GAP_MS);
        }
        emitProgress({
          appid: folderId,
          phase: "fetchSteamApi",
          detail: "Fetching Steam achievements",
          current: index + 1,
          total: langsToFetch.length,
          percent: 12 + Math.round(((index + 1) / langsToFetch.length) * 56),
        });
      }

      achievements.push(...await buildSteamAchievementsFromMaps(appid, imgDir, perLangByApi, langsToFetch));
      if (achievements.length === 0) {
        const usedSchemaParse = await trySchemaParse(70) || await trySteamKeyless(72);
        if (!usedSchemaParse) {
          emitProgress({
            appid: folderId,
            phase: STEAM_SCRAPE_SOURCE === "steamdb" ? "fetchSteamDb" : "fetchSteamCommunity",
            detail: "Falling back to SteamCommunity / SteamDB",
            percent: 72,
          });
          const scrapeResult = await buildAchievementsFromScrape(
            appid,
            imgDir,
            {
              platform: meta?.platform || targetPlatform,
              evidence: options.evidence,
            },
            ensureSteamSession,
          );
          achievements.push(...(scrapeResult?.achievements || []));
          if (scrapeResult?.rarityMap?.size) steamRarityFallback = { source: "steamcommunity", map: scrapeResult.rarityMap };
          if (scrapeResult?.source === "steamdb") {
            steamLaunchMetadata = await fetchSteamDbLaunchMetadata(
              appid,
              await ensureSteamSession(),
            );
          }
        }
      }
    } else {
      // ===== SCHEMA PARSE -> KEYLESS STEAM -> STEAMCOMMUNITY -> STEAMDB =====
      const usedSchemaParse = await trySchemaParse(18) || await trySteamKeyless(20);
      if (!usedSchemaParse) {
        emitProgress({
          appid: folderId,
          phase: STEAM_SCRAPE_SOURCE === "steamdb" ? "fetchSteamDb" : "fetchSteamCommunity",
          detail: "Fetching SteamCommunity / SteamDB",
          percent: 18,
        });
        const scrapeResult = await buildAchievementsFromScrape(
          appid,
          imgDir,
          {
            platform: meta?.platform || targetPlatform,
            evidence: options.evidence,
          },
          ensureSteamSession,
        );
        achievements.push(...(scrapeResult?.achievements || []));
        if (scrapeResult?.rarityMap?.size) steamRarityFallback = { source: "steamcommunity", map: scrapeResult.rarityMap };
        if (scrapeResult?.source === "steamdb") {
          steamLaunchMetadata = await fetchSteamDbLaunchMetadata(
            appid,
            await ensureSteamSession(),
          );
        }
      }
    }
  } finally {
    await closeSteamSession();
  }

  const gogCredentialsReady =
    fsSync.existsSync(GOG_TOKENS_FILE) || (GOG_USER && GOG_PASS);
  if (
    !options.emulatorCascade &&
    achievements.length === 0 &&
    gogCredentialsReady
  ) {
    try {
      return await processGogApp(folderId, outBaseDir);
    } catch (err) {
      warn(`[${folderId}] GOG fallback failed`, {
        appid: folderId,
        error: err?.message || String(err),
      });
    }
  }

  // 3) write JSON file
  await fs.mkdir(outDir, { recursive: true });
  emitProgress({
    appid: folderId,
    phase: "writingSchema",
    detail: "Writing achievements schema",
    percent: 88,
  });
  const finalAchievements = strip
    ? normalizeUplaySchema(achievements)
    : achievements.map((ach) => ({
        ...ach,
        name: normalizeAchievementName(ach.name),
      }));
  const count = finalAchievements.length;
  if (count > 0) {
    await fs.writeFile(
      path.join(outDir, "achievements.json"),
      JSON.stringify(finalAchievements, null, 2),
      "utf8",
    );
  }

  if (
    count > 0 &&
    !wantsGog &&
    !wantsEpic &&
    /^\d+$/.test(String(appid || ""))
  ) {
    await writeAchievementPercentagesSidecar(
      outDir,
      appid,
      finalAchievements,
      strip,
      steamRarityFallback,
    );
  }
  if (count > 0 && wantsEpic) {
    await writeEpicAchievementPercentagesSidecar(
      outDir,
      appid,
      finalAchievements,
      epicRarityByApi,
      epicNamespace,
    );
  }
  emitProgress({
    appid: folderId,
    phase: "finalizing",
    detail: "Finalizing schema",
    percent: 96,
  });

  if (count === 0) {
    await cleanupEmptyGeneratedSchemaArtifacts(outDir);
    if (options.emulatorCascade) {
      // The cascade emits the final typed result after considering all sources.
      emit("info", "generation:empty-schema", {
        appid: folderId,
        confirmedEmpty: options.evidence?.noAchievements === true,
        notFound: options.evidence?.notFound === true,
        hasTechnicalErrors: !!options.evidence?.errors?.length,
      });
    } else {
      emit(
        "info",
        `⏭ [${folderId}] Achievements schema skipped. No Achievements found!`,
      );
      emitProgress({
        appid: folderId,
        phase: "completed",
        detail: "No achievements found",
        percent: 100,
      });
    }
  } else {
    if (
      !steamLaunchMetadataSent &&
      steamLaunchMetadata &&
      !wantsGog &&
      !wantsEpic
    ) {
      emitLaunchMetadata({
        appid,
        ...steamLaunchMetadata,
        folderId,
      });
      steamLaunchMetadataSent = true;
    }
    await completeGamePresentation({ platform: targetPlatform, appid: folderId, config_path: outDir,
      ...(targetPlatform === "uplay" ? { steamAppId: appid } : {}),
      ...(wantsEpic && options.epicIdentity?.storeSlug ? { epic_store_slug: options.epicIdentity.storeSlug } : {}) });
    emit("info", `✅ [${folderId}] Achievements schema done.`);
    emitProgress({
      appid: folderId,
      phase: "completed",
      detail: "Achievements schema generated",
      percent: 100,
    });

    // RPCS3: attempt Exophase multilanguage (trophies)
    if (meta.platform === "rpcs3") {
      const title = meta.title || meta.name || folderId;
      emit("info", "rpcs3:exophase:start", { appid: folderId, title });
      try {
        const exoData = await fetchExophaseAchievementsMultiLang({
          title, platform: "rpcs3", schemaAchievements: finalAchievements,
          langKeys: EXOPHASE_LANGS, langMap: EXOPHASE_LANG_MAP,
          logger: schemaLogger, outputDir: outDir, mergeIntoSchema: true, expectedCount: count,
        });
        emit("info", "rpcs3:exophase:merged", { appid: folderId, slug: exoData.usedSlug, expected: count });
      } catch (error) {
        warn("rpcs3:exophase:failed", { appid: folderId, title, platform: "rpcs3", code: error.code, error: error.message });
      }
    }
  }

  //console.log(`✔ [${appid}] ${count} achievements -> ${path.join(outDir, 'achievements.json')}`);
  return { outDir, count, launchMetadata: steamLaunchMetadata || null };
}

function buildSchemaParseBatchItem(appMeta, outBaseDir) {
  const meta =
    typeof appMeta === "object" && appMeta !== null
      ? appMeta
      : { uplayId: String(appMeta), steamId: String(appMeta) };
  const wantsGog =
    (meta && meta.platform === "gog") || PLATFORM_MODE === "gog" || GOG_MODE;
  const wantsEpic = meta && meta.platform === "epic";
  const folderId = String(meta.uplayId || meta.steamId || "").trim();
  const appid = String(meta.steamId || "").trim();
  if (!folderId || wantsGog || wantsEpic || !/^\d+$/.test(appid)) {
    return null;
  }
  const base = outBaseDir
    ? path.resolve(outBaseDir)
    : path.join(process.cwd(), "_OUTPUT");
  const targetPlatform = OUTPUT_PLATFORM;
  return {
    appid,
    resultKey: folderId,
    outDir: path.join(base, targetPlatform, folderId),
  };
}

/* ---------- Epic artifact/App ID fallback ---------- */
function buildEpicAchievementMap(items) {
  const map = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const parsed = parseEpicAchievement(item);
    if (!parsed?.apiName) continue;
    map.set(parsed.apiName, parsed);
  }
  return map;
}

function hasEpicAchievementRows(perLangByApi) {
  return Object.values(perLangByApi || {}).some(
    (map) => map instanceof Map && map.size > 0,
  );
}

async function fetchEpicArtifactAchievementsFallback(
  appid,
  langsToFetch,
  knownNamespace = "",
  classify = false,
) {
  const identity = knownNamespace
    ? { namespace: knownNamespace }
    : await resolveEpicArtifactIdentity(appid);
  const sandboxId = String(identity?.namespace || "").trim();
  if (!identity || !sandboxId) return null;

  const langs =
    Array.isArray(langsToFetch) && langsToFetch.length
      ? langsToFetch
      : ["english"];
  const seedLang = langs.includes("english") ? "english" : langs[0];
  let seedItems = [];
  let seedSource = "";
  let productId = "";
  const errors = [];
  let confirmedEmpty = false;

  try {
    const publicResult = await fetchEpicPublicProductAchievements(sandboxId, {
      locale: epicLocaleForLang(seedLang),
      timeoutMs: 15000,
    });
    seedItems = publicResult.achievements || [];
    if (classify && !Array.isArray(publicResult.raw?.achievements)) {
      errors.push("Epic public achievements response is incomplete");
    }
    if (
      classify &&
      Array.isArray(publicResult.raw?.achievements) &&
      !seedItems.length
    )
      confirmedEmpty = true;
    productId = String(publicResult.productId || "").trim();
    if (seedItems.length) seedSource = "public-sandbox";
  } catch (error) {
    if (/\b404\b/.test(String(error.message || error))) confirmedEmpty = true;
    else errors.push(String(error.message || error));
  }

  if (!seedItems.length) {
    try {
      const sandboxResult = await fetchEpicAchievementSchemaBySandbox(
        sandboxId,
        {
          locale: epicGraphqlLocaleForLang(seedLang),
          timeoutMs: 15000,
        },
      );
      seedItems = sandboxResult.achievements || [];
      if (classify) {
        const raw = sandboxResult.raw;
        // Epic returns a successful record with every selected field null for
        // a known sandbox without an achievements product (e.g. Truck).
        const emptyRecord =
          raw &&
          [
            "productId",
            "sandboxId",
            "totalAchievements",
            "totalProductXP",
            "achievements",
          ].every((key) => Object.hasOwn(raw, key) && raw[key] === null);
        const total =
          typeof raw?.totalAchievements === "number" ||
          (typeof raw?.totalAchievements === "string" &&
            /^\d+$/.test(raw.totalAchievements))
            ? Number(raw.totalAchievements)
            : null;
        const hasRows = Array.isArray(raw?.achievements);
        const emptyRows =
          hasRows && raw.achievements.length === 0 && !(total > 0);
        const zeroTotal =
          total === 0 && (raw?.achievements === null || emptyRows);
        const validEmpty = emptyRecord || emptyRows || zeroTotal;
        const validRows =
          hasRows && raw.achievements.length > 0 && seedItems.length > 0;
        emit("info", "epic:sandbox-achievements:response", {
          appid,
          sandboxId,
          totalAchievements: raw?.totalAchievements ?? null,
          achievementsType:
            raw?.achievements === null
              ? "null"
              : hasRows
                ? "array"
                : typeof raw?.achievements,
          rowCount: hasRows ? raw.achievements.length : null,
          outcome: validRows
            ? "achievements-found"
            : validEmpty
              ? "identified-no-achievements"
              : "incomplete",
        });
        if (validEmpty && !seedItems.length) confirmedEmpty = true;
        else if (!validRows)
          errors.push("Epic sandbox achievements response is incomplete");
      }
      productId = String(sandboxResult.productId || productId || "").trim();
      if (seedItems.length) seedSource = "sandbox";
    } catch (error) {
      if (/schema-missing|\b404\b/.test(String(error.message || error)))
        confirmedEmpty = true;
      else errors.push(String(error.message || error));
    }
  }

  if (!seedItems.length) {
    return {
      identity,
      productId,
      source: "",
      perLangByApi: {},
      errors,
      confirmedEmpty: confirmedEmpty && errors.length === 0,
    };
  }

  const perLangByApi = {
    [seedLang]: buildEpicAchievementMap(seedItems),
  };
  await Promise.all(
    langs
      .filter((lang) => lang !== seedLang)
      .map(async (lang) => {
        let items = [];
        const publicLookupId = productId || sandboxId;
        try {
          const publicResult = await fetchEpicPublicProductAchievements(
            publicLookupId,
            {
              locale: epicLocaleForLang(lang),
              timeoutMs: 15000,
            },
          );
          items = publicResult.achievements || [];
          if (!productId) {
            productId = String(publicResult.productId || "").trim();
          }
        } catch {}
        if (!items.length) {
          try {
            const sandboxResult = await fetchEpicAchievementSchemaBySandbox(
              sandboxId,
              {
                locale: epicGraphqlLocaleForLang(lang),
                timeoutMs: 15000,
              },
            );
            items = sandboxResult.achievements || [];
            if (!productId) {
              productId = String(sandboxResult.productId || "").trim();
            }
          } catch {}
        }
        perLangByApi[lang] = buildEpicAchievementMap(items);
      }),
  );

  return {
    identity,
    productId,
    source: seedSource,
    perLangByApi,
  };
}

function readDiscoveryBlacklistState() {
  try {
    const prefs = JSON.parse(
      fsSync.readFileSync(path.join(USERDATA_DIR, "preferences.json"), "utf8"),
    );
    return createBlacklistState(prefs);
  } catch {
    return createBlacklistState();
  }
}
function getDiscoveryBlacklistMatch(appid, platform, aliases = []) {
  return getBlacklistMatch(
    appid,
    platform,
    readDiscoveryBlacklistState(),
    aliases,
  );
}

const terminalAppIds = new Set();
function emitGenerationOutcome(result) {
  const appid = String(result.appid);
  if (terminalAppIds.has(appid)) return result;
  terminalAppIds.add(appid);
  result.blacklistScope = blacklistScope(result);
  emit("info", "generation:result", result);
  if (HAS_IPC) process.send({ type: "achgen:result", result });
  const status = result.status;
  emitProgress({
    appid,
    phase:
      status === "achievements-found"
        ? "completed"
        : ["technical-error", "ambiguous"].includes(status)
          ? "failed"
          : "skipped",
    detail:
      status === "achievements-found"
        ? "Achievements schema generated"
        : generationDetail(result),
    percent: 100,
    status,
    platform: result.platform || null,
  });
  return result;
}

async function processEmulatorApp(meta, apiKey, base) {
  const startedAt = Date.now();
  const appid = String(meta.uplayId);
  const attempts = [];
  const platformResults = [];
  let hasKnownIdentity = false;
  let hasUnknownBlacklist = false;
  const finish = (status, details = {}) => {
    const result = generationResult(appid, status, {
      ...details,
      attempts,
      platformResults,
      hasKnownIdentity,
      hasUnknownBlacklist,
      durationMs: Date.now() - startedAt,
    });
    return emitGenerationOutcome(result);
  };
  const attempt = async (platform, fn) => {
    const start = Date.now();
    try {
      const result = await fn();
      attempts.push({
        platform,
        status: result.status,
        reason: result.reason,
        source: result.source,
        displayName: result.displayName,
        durationMs: Date.now() - start,
        errors: result.errors,
        error: result.error,
      });
      emit("info", "generation:platform-result", {
        appid,
        ...attempts[attempts.length - 1],
      });
      return result;
    } catch (error) {
      if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(error?.code)) throw error;
      const result = {
        platform,
        status: "technical-error",
        error: String(error.message || error),
      };
      attempts.push({ ...result, durationMs: Date.now() - start });
      emit("warn", "generation:platform-result", {
        appid,
        ...attempts[attempts.length - 1],
      });
      return result;
    }
  };

  const { hasMapping, initialProviders, providers } =
    getEmulatorProviderPlan(meta);
  if (meta.platform === "uplay" && !hasMapping)
    emit("info", "generation:uplay-unmapped", { appid });
  // Keep the existing hinted order. Only clear negative lookups extend it to
  // the omitted providers before a global blacklist decision. Technical or
  // ambiguous failures do not justify extending the original discovery flow.
  const checkedProviders = new Set();
  const preflight = getEmulatorGenerationPreflight(
    meta,
    readDiscoveryBlacklistState(),
    {
      explicitPlatform: EXPLICIT_PLATFORM ? PLATFORM_MODE : null,
    },
  );
  if (preflight.skip) {
    attempts.push(...(preflight.result.attempts || []));
    hasKnownIdentity = preflight.result.hasKnownIdentity === true;
    hasUnknownBlacklist = preflight.result.hasUnknownBlacklist === true;
    return finish("blacklisted", preflight.result);
  }
  for (const provider of providers) {
    if (
      !initialProviders.includes(provider) &&
      attempts.some(
        (entry) =>
          !["not-found", "not-applicable", "blacklisted"].includes(
            entry.status,
          ),
      )
    )
      break;
    const platform = provider === "steam" && hasMapping ? "uplay" : provider;
    const blacklistMatch = getDiscoveryBlacklistMatch(appid, platform);
    if (blacklistMatch?.scope === "global")
      return finish("blacklisted", { platform, matchedScope: "global" });
    if (blacklistMatch) {
      hasKnownIdentity ||= blacklistMatch.identified;
      hasUnknownBlacklist ||= blacklistMatch.status === "unknown";
      checkedProviders.add(provider);
      attempts.push({
        platform,
        status: "blacklisted",
        cachedStatus: blacklistMatch.status,
        durationMs: 0,
      });
      emit("info", "generation:platform-skipped-blacklist", {
        appid,
        ...attempts[attempts.length - 1],
      });
      if (blacklistMatch.identified)
        return finish("blacklisted", {
          platform,
          matchedScope: "platform",
          reason: "known-blacklisted-identity",
        });
      continue;
    }
    let identifiedName = "";
    setSchemaDownloadName(schemaWarningGameName(meta, platform), {
      clear: true,
    });
    const result = await attempt(platform, async () => {
      if (provider === "steam") {
        const identity = await schemaProviderRequest("steam-store", () =>
          probeSteamGame(meta.steamId),
        );
        if (identity.status === "not-applicable")
          return { ...identity, platform };
        const mapping = hasMapping
          ? uplayToSteam.get(String(meta.uplayId))
          : null;
        const mappedName = [mapping?.steam_name, mapping?.uplay_name].find(
          (name) => typeof name === "string" && name.trim(),
        );
        identifiedName = identity.displayName || mappedName?.trim() || "";
        setSchemaDownloadName(identifiedName);
        if (identity.status === "identified-no-achievements")
          return { ...identity, platform };
        const evidence = {
          errors: [],
          ambiguous: false,
          displayName: identifiedName,
          storeNotFound: identity.status === "not-found",
        };
        if (identity.status === "technical-error")
          evidence.errors.push(identity.error);
        const generated = await processOneApp(
          { ...meta, platform, strip: hasMapping },
          apiKey,
          base,
          { emulatorCascade: true, evidence },
        );
        if (generated.count > 0)
          return {
            ...generated,
            platform,
            status: "achievements-found",
            displayName: evidence.displayName,
            source: generated.source || evidence.source,
          };
        if (
          generated.outcome === "identified-no-achievements" ||
          evidence.noAchievements
        ) {
          return {
            status: "identified-no-achievements",
            platform,
            identified: !!evidence.displayName,
            displayName: evidence.displayName,
            count: 0,
            source: generated.source || evidence.source,
          };
        }
        if (evidence.notFound)
          return { platform, status: "not-found", source: evidence.source };
        return {
          platform,
          status: evidence.errors.length
            ? "technical-error"
            : evidence.ambiguous || evidence.displayName
              ? "ambiguous"
              : "not-found",
          identified: !!evidence.displayName,
          displayName: evidence.displayName,
          errors: evidence.errors,
        };
      }
      if (provider === "gog") {
        if (!/^\d+$/.test(appid)) return { platform, status: "not-applicable" };
        const identity = await schemaProviderRequest("gog-catalog", () =>
          probeGogGame(appid),
        );
        if (identity.status !== "identified") return identity;
        identifiedName = identity.displayName;
        setSchemaDownloadName(identifiedName);
        const generated = await processGogApp(appid, base);
        return {
          ...generated,
          platform,
          identified: true,
          displayName: identity.displayName,
          status:
            generated.count > 0
              ? "achievements-found"
              : "identified-no-achievements",
        };
      }
      const discovery = await schemaProviderRequest("epic-catalog", () =>
        resolveEpicGameIdentityDetailed(appid),
      );
      if (!discovery.identity) return { ...discovery, platform };
      const identity = discovery.identity;
      identifiedName = identity.title;
      setSchemaDownloadName(identifiedName);
      const aliases = getEpicIdentityAliases(identity);
      const aliasBlacklist = getDiscoveryBlacklistMatch(
        appid,
        platform,
        aliases,
      );
      if (aliasBlacklist)
        return {
          status: "blacklisted",
          platform,
          identified: true,
          matchedScope: aliasBlacklist.scope,
        };
      const evidence = {
        errors: [],
        ambiguous: false,
        displayName: identity.title,
      };
      const generated = await processOneApp(
        { uplayId: appid, steamId: appid, platform },
        apiKey,
        base,
        { emulatorCascade: true, evidence, epicIdentity: identity },
      );
      return {
        ...generated,
        platform,
        identified: true,
        displayName: identity.title,
        aliases,
        epicIdentity: identity,
        status:
          generated.count > 0
            ? "achievements-found"
            : evidence.noAchievements
              ? "identified-no-achievements"
              : evidence.errors.length
                ? "technical-error"
                : "ambiguous",
        errors: evidence.errors,
      };
    });
    checkedProviders.add(provider);
    if (identifiedName || result.identified) hasKnownIdentity = true;
    if (
      result.status === "not-found" &&
      !identifiedName &&
      !result.identified &&
      !result.error &&
      !result.errors?.length &&
      result.ambiguous !== true &&
      result.hasTechnicalErrors !== true
    ) {
      platformResults.push(
        generationResult(appid, "not-found", {
          platform,
          platformChecked: true,
          identified: false,
          source: result.source || `${provider}-discovery`,
          durationMs: attempts[attempts.length - 1].durationMs,
        }),
      );
    }
    if (
      [
        "achievements-found",
        "identified-no-achievements",
        "blacklisted",
      ].includes(result.status)
    ) {
      return finish(result.status, result);
    }
    // A confirmed identity must not be reassigned to a different platform
    // because its achievement provider failed or returned an ambiguous payload.
    if (identifiedName || result.identified) {
      return finish(result.status, {
        ...result,
        identified: true,
        displayName: result.displayName || identifiedName,
      });
    }
  }
  const hasTechnicalErrors = attempts.some(
    (entry) => entry.status === "technical-error",
  );
  const ambiguous = attempts.some((entry) => entry.status === "ambiguous");
  const allProvidersChecked = ["steam", "gog", "epic"].every((provider) =>
    checkedProviders.has(provider),
  );
  return finish(
    hasTechnicalErrors
      ? "technical-error"
      : ambiguous
        ? "ambiguous"
        : hasKnownIdentity || hasUnknownBlacklist
          ? "blacklisted"
          : "not-found",
    {
      exhausted: allProvidersChecked,
      allProvidersChecked,
      checkedProviders: Array.from(checkedProviders),
      hasTechnicalErrors,
      ambiguous,
    },
  );
}

/* ---------- MAIN (multi-APPID) ---------- */
function completeGenerator(exitCode) {
  process.exitCode = exitCode;
  emit("info", "generation:complete", {
    exitCode,
    appCount: resolvedAppIds.length,
  });
  // A browser/driver whose close timed out must not keep this worker or its
  // IPC channel alive after every game's result has been sent.
  const exitTimer = setTimeout(() => process.exit(exitCode), 3000);
  exitTimer.unref();
  if (HAS_IPC && process.connected) {
    try {
      process.send({ type: "achgen:complete", ok: exitCode === 0 }, () => {
        if (process.connected) process.disconnect();
      });
    } catch {
      if (process.connected) process.disconnect();
    }
  }
}

(async () => {
  try {
    const apiKey = await readApiKey();
    emit(
      "info",
      apiKey
        ? "ℹ Steam API key loaded"
        : "ℹ Steam API key not found. Running in Schema Parse / Steam JSON / SteamCommunity / SteamDB mode.",
    );
    let schemaParseBatchResults = null;
    if (
      !EMULATOR_CASCADE &&
      !DISABLE_SCHEMA_PARSE &&
      getSchemaParsePlatform().supported &&
      !apiKey &&
      resolvedAppIds.length > 1
    ) {
      const batchItems = resolvedAppIds
        .map((meta) => buildSchemaParseBatchItem(meta, OUT_BASE))
        .filter(Boolean);
      if (batchItems.length > 1) {
        try {
          emit("info", "schema-parse:batch:start", {
            count: batchItems.length,
          });
          const batchResult = await generateSteamSchemasWithSchemaParseBatch({
            generationId: process.env?.ACHIEVEMENTS_SCHEMA_PARSE_OPERATION || `cli-${process.pid}`,
            items: batchItems,
            userDataDir: USERDATA_DIR,
            reason: "achievements-generator-batch",
            onQueueState: ({ state }) =>
              emitProgress({
                appid: batchItems[0]?.resultKey || batchItems[0]?.appid,
                phase:
                  state === "queued" ? "waitingSchemaParse" : "schemaParse",
                detail:
                  state === "queued" ? "" : "Generating local Steam schema",
                percent: 18,
              }),
            onProgress: (progress = {}) => {
              const current =
                Number.isFinite(Number(progress.current)) &&
                Number(progress.current) > 0
                  ? Number(progress.current)
                  : 0;
              const total =
                Number.isFinite(Number(progress.total)) &&
                Number(progress.total) > 0
                  ? Number(progress.total)
                  : batchItems.length;
              emitProgress({
                appid: String(progress.appid || ""),
                itemName: String(
                  progress.itemName || progress.displayName || "",
                ),
                current,
                total,
                phase: String(progress.phase || "schemaParse"),
                detail:
                  String(progress.detail || "").trim() ||
                  "Generating local Steam schema",
                percent: Number.isFinite(Number(progress.percent))
                  ? Number(progress.percent)
                  : total > 0
                    ? Math.round((current / total) * 78)
                    : 8,
              });
            },
          });
          schemaParseBatchResults = batchResult?.results || null;
          const successCount = Array.from(
            schemaParseBatchResults?.values?.() || [],
          ).filter((entry) => entry?.ok).length;
          if (batchResult?.batchError) {
            warn("schema-parse:batch-failed", {
              error:
                batchResult?.batchError?.message ||
                "schema_parse batch completed with partial failures",
              count: batchItems.length,
              ...buildCommandFailureMeta(batchResult?.batchError),
              successCount,
            });
          } else {
            emit("info", "schema-parse:batch-used", {
              count: batchItems.length,
              successCount,
            });
          }
        } catch (err) {
          if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(err?.code)) throw err;
          warn("schema-parse:batch-failed", {
            error: err?.message || String(err),
            count: batchItems.length,
            ...buildCommandFailureMeta(err),
          });
        }
      }
    }

    let failedApps = 0;
    const appResults = await Promise.allSettled(
      resolvedAppIds.map((meta) =>
        appLimit(() =>
          runAppWithDownloadWarnings(meta, async () => {
            try {
              return await (EMULATOR_CASCADE
                ? processEmulatorApp(meta, apiKey, OUT_BASE)
                : processOneApp(meta, apiKey, OUT_BASE, {
                    schemaParseBatchResults,
                  }));
            } catch (error) {
              if (["SCHEMA_PARSE_CANCELLED", "GENERATION_CANCELLED"].includes(error?.code)) throw error;
              failedApps++;
              reportSchemaDownloadError(error);
              return emitGenerationOutcome(
                generationResult(String(meta.uplayId), "technical-error", {
                  platform: meta.platform || OUTPUT_PLATFORM,
                  error: String(error.message || error),
                }),
              );
            }
          }),
        ),
      ),
    );
    const rejectedApp = appResults.find((entry) => entry.status === "rejected");
    if (rejectedApp) throw rejectedApp.reason;
    completeGenerator(failedApps ? 1 : 0);
  } catch (e) {
    emit("error", String(e?.message || e));
    completeGenerator(1);
  }
})();
