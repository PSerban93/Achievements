"use strict";

// Read-only data for the Game Bar dashboard widget: the library, and the
// trophies of any game in it. Browsing never changes the active game.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { resolveTrophyModeTier, normalizeRarityPercent } = require("./trophy-mode");

const DASHBOARD_WIDGET_PACKAGE_FAMILY_NAME =
  "Achievements.GameBarDashboard_fxnh4xczsmjkt";
const CACHE_FOLDER = "dashboard-cache";
const LIBRARY_TTL_MS = 60 * 1000;
const GAME_TTL_MS = 15 * 1000;
const COVER_RETRY_MS = 6 * 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const UNUSED_IMAGE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".ico"]);
const GRADES = { platinum: "platinum", p: "platinum", gold: "gold", g: "gold",
  silver: "silver", s: "silver", bronze: "bronze", b: "bronze" };
const PLATFORM_NAMES = {
  steam: "Steam", "steam-official": "Steam", uplay: "Ubisoft Connect",
  "ubisoft-official": "Ubisoft Connect", epic: "Epic Games", "epic-official": "Epic Games",
  gog: "GOG", "gog-official": "GOG", ea: "EA", "ea-official": "EA",
  "xbox-pc": "Xbox PC", xboxpc: "Xbox PC", retroachievements: "RetroAchievements",
  xenia: "Xenia", x360recomp: "Xbox 360 Recomp", rpcs3: "RPCS3", ps3recomp: "PS3 Recomp",
  ps4recomp: "PS4 Recomp", shadps4: "shadPS4", kytyps5: "KytyPS5", pcports: "PC Port",
  markerpatch: "PC Port", madnesspatch: "PC Port", xlivelessness: "XLiveLessNess",
};

const hash = (value) =>
  crypto.createHash("sha256").update(value).digest("hex").slice(0, 24);
const finite = (value) =>
  value === null || value === undefined || value === "" || !Number.isFinite(Number(value))
    ? null : Number(value);

// Config names end with their platform ("Portal (Steam)"); the widget shows it separately.
function gameName(config, configName, localized) {
  const name = String(localized || config.name || configName).trim();
  return name.replace(/\s+\((?:Steam|Epic|GOG|EA|Uplay|Ubisoft|Xbox PC|PC Port|(?:PS3|PS4|Xbox 360) Recomp)(?: Official)?(?: \d+)?\)$/i, "") || name;
}

function platformName(platform) {
  const key = String(platform || "").trim().toLowerCase();
  return Object.hasOwn(PLATFORM_NAMES, key) ? PLATFORM_NAMES[key] : key;
}

function trophyGrade(achievement, rarityPercent, preferences) {
  const native = String(achievement?.trophyType || achievement?.trophy_type || "")
    .trim().toLowerCase();
  if (Object.hasOwn(GRADES, native)) return { grade: GRADES[native], gradeSource: "native" };
  const { tier, source } = resolveTrophyModeTier({ ...preferences,
    rarityPct: rarityPercent, isPlatinum: achievement?.isPlatinum === true });
  return { grade: tier, gradeSource: source };
}

// Xbox 360 ports create their progress file with the first unlock. Until then the
// game has no summary, although its achievements are already known.
async function untouchedGame(config) {
  const profiles = Object.values(config.x360_recomp_progress || {});
  if (!config.config_path || !profiles.length || profiles.some((entry) => entry?.format !== "pending")) return null;
  const schema = JSON.parse(await fs.promises.readFile(path.join(config.config_path, "achievements.json"), "utf8"));
  return Array.isArray(schema) ? { platform: config.platform, unlocked: 0, total: schema.length } : null;
}

async function mapLimit(items, limit, worker) {
  const output = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; output[index] = await worker(items[index]); }
  }));
  return output;
}

function createDashboard(options) {
  const {
    localStateDirectory, configsDir, listConfigNames, getSummary, readPresentation,
    getArtwork, getCoverPath, resolveIcon, getRarity, getPlaytime, getPlaytimeTotals,
    localize, resolveLanguage, normalizeEarnedTime, normalizePlatform, getPreferences,
    getRunningConfigName, ensureCover, getGeneration, logger = null, now = Date.now,
  } = options;
  const cacheDirectory = path.join(localStateDirectory, CACHE_FOLDER);
  let library = null, libraryBuild = null, lastCleanup = 0;
  const games = new Map(), usedImages = new Map(), coverAttempts = new Map();

  // The sandboxed widget can only open files inside its own LocalState.
  async function stageImage(file) {
    const source = String(file || "").trim();
    const extension = path.extname(source).toLowerCase();
    if (!source || !IMAGE_EXTENSIONS.has(extension)) return null;
    let temporary = "";
    try {
      const stat = await fs.promises.stat(source);
      if (!stat.isFile() || !stat.size || stat.size > MAX_IMAGE_BYTES) return null;
      const name = hash(`${path.resolve(source)}|${stat.size}|${stat.mtimeMs}`) + extension;
      const target = path.join(cacheDirectory, name);
      const existing = await fs.promises.stat(target).catch(() => null);
      if (existing?.size !== stat.size) {
        await fs.promises.mkdir(cacheDirectory, { recursive: true });
        temporary = `${target}.${crypto.randomUUID()}.tmp`;
        await fs.promises.copyFile(source, temporary);
        await fs.promises.rename(temporary, target);
        temporary = "";
      }
      usedImages.set(name, now());
      return `ms-appdata:///local/${CACHE_FOLDER}/${name}`;
    } catch (error) {
      if (temporary) await fs.promises.unlink(temporary).catch(() => {});
      if (error?.code !== "ENOENT") logger?.warn?.("gamebar-dashboard:image-failed", { error: error.message });
      return null;
    }
  }

  async function removeUnusedImages() {
    if (now() - lastCleanup < 60 * 60 * 1000) return;
    lastCleanup = now();
    const names = await fs.promises.readdir(cacheDirectory).catch(() => []);
    await mapLimit(names, 8, async (name) => {
      if (usedImages.has(name)) return;
      const file = path.join(cacheDirectory, name);
      const stat = await fs.promises.stat(file).catch(() => null);
      if (stat && now() - stat.ctimeMs > UNUSED_IMAGE_AGE_MS) await fs.promises.unlink(file).catch(() => {});
    });
  }

  // Achievements normally downloads a cover when its own window shows the game.
  function requestCover(name, config) {
    if (now() - (coverAttempts.get(name) ?? -Infinity) < COVER_RETRY_MS) return;
    coverAttempts.set(name, now());
    Promise.resolve().then(() => ensureCover(name, config)).then((saved) => {
      // null: the config changed meanwhile, so the next refresh tries again.
      if (saved === null) coverAttempts.delete(name);
      if (!saved) return;
      if (library) library.builtAt = 0;
      games.delete(name);
    }).catch((error) => logger?.warn?.("gamebar-dashboard:cover-failed", { configName: name, error: error.message }));
  }

  async function buildLibrary() {
    const [names, summary] = await Promise.all([listConfigNames(), getSummary()]);
    const playtimes = getPlaytimeTotals();
    const rows = await mapLimit([...names], 6, async (name) => {
      let entry = summary?.entries?.[name];
      try {
        const config = JSON.parse(await fs.promises.readFile(path.join(configsDir, `${name}.json`), "utf8"));
        if (!(Number(entry?.total) > 0)) entry = await untouchedGame(config);
        if (!(Number(entry?.total) > 0)) return null;
        const playtime = playtimes?.[name] || {};
        requestCover(name, config);
        const total = Number(entry.total), unlocked = Math.min(total, Number(entry.unlocked) || 0);
        return {
          configName: name,
          name: gameName(config, name, localize(config.displayName, resolveLanguage(name, config))),
          platform: platformName(normalizePlatform(config) || entry.platform),
          unlocked, total, percent: Math.floor(unlocked / total * 100),
          platinum: entry.platinum === true,
          lastActivityMs: Math.max(Number(entry.updated) || 0, Number(playtime.updatedAt) || 0),
          playtimeMs: Number(playtime.totalMs) || 0,
          coverUri: await stageImage(getCoverPath(config)),
        };
      } catch { return null; }
    });
    const list = rows.filter(Boolean).sort((a, b) =>
      b.lastActivityMs - a.lastActivityMs || a.name.localeCompare(b.name));
    void removeUnusedImages();
    return { games: list, builtAt: now(), generation: getGeneration() };
  }

  async function getLibrary(knownRevision) {
    if (!library || library.generation !== getGeneration() || now() - library.builtAt > LIBRARY_TTL_MS) {
      libraryBuild ||= buildLibrary().then((value) => { library = value; })
        .finally(() => { libraryBuild = null; });
      await libraryBuild;
    }
    const preferences = getPreferences() || {};
    const payload = { activeConfigName: getRunningConfigName() || null,
      language: String(preferences.uiLanguage || preferences.language || "english"), games: library.games };
    const revision = hash(JSON.stringify(payload));
    return revision === knownRevision
      ? { status: "not-modified", revision }
      : { status: "ok", revision, library: payload };
  }

  async function buildGame(configName) {
    const context = await readPresentation(configName);
    if (!context) return null;
    const { config, schemaRoot, snapshot } = context;
    const schema = Array.isArray(context.schema) ? context.schema : [];
    const language = resolveLanguage(configName, config);
    const preferences = getPreferences() || {};
    const rarities = getRarity(schemaRoot);
    const seen = new Set(), rows = [];
    for (const achievement of schema) {
      const id = String(achievement?.name || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const state = snapshot?.[id] && typeof snapshot[id] === "object" ? snapshot[id] : {};
      const unlocked = state.earned === true || state.earned === 1 || state.manual === true;
      const gray = achievement.icon_gray || achievement.icongray;
      const rarityPercent = normalizeRarityPercent(
        rarities?.get?.(id) ?? achievement.rarityPct ?? achievement.rarity?.pct ?? null);
      rows.push({ unlocked, added: achievement.synthetic_platinum === true, record: {
        id, name: localize(achievement.displayName, language) || id,
        description: localize(achievement.description, language) || "",
        // The widget covers hidden trophies and reveals them only on request.
        concealed: Number(achievement.hidden) === 1 && !unlocked && preferences.showHiddenDescription !== true,
        unlocked, earnedTimeMs: unlocked ? normalizeEarnedTime(state.earned_time) : null,
        rarityPercent, progress: finite(state.progress), maxProgress: finite(state.max_progress),
        ...trophyGrade(achievement, rarityPercent, preferences),
      }, icon: resolveIcon(schemaRoot, unlocked ? achievement.icon || gray : gray || achievement.icon) });
    }
    const achievements = await mapLimit(rows, 8, async (row) =>
      ({ ...row.record, imageUri: await stageImage(row.icon) }));
    const artwork = (await getArtwork(config).catch(() => null)) || {};
    const [heroUri, coverUri] = await Promise.all([stageImage(artwork.hero),
      stageImage(artwork.cover || getCoverPath(config))]);
    return { configName, name: gameName(config, configName, localize(config.displayName, language)),
      platform: platformName(normalizePlatform(config)), heroUri, coverUri,
      playtimeMs: Number(getPlaytime(configName)?.totalMs) || 0,
      // An added completion platinum is not part of the game's own total.
      unlocked: rows.filter((row) => row.unlocked && !row.added).length,
      total: rows.filter((row) => !row.added).length, achievements };
  }

  async function getGame(configName, knownRevision) {
    if (!(await listConfigNames()).has(configName)) return { status: "error", error: "unknown-game" };
    let cached = games.get(configName);
    if (!cached || cached.generation !== getGeneration() || now() - cached.builtAt > GAME_TTL_MS) {
      const generation = getGeneration(), game = await buildGame(configName);
      if (!game) return { status: "error", error: "unknown-game" };
      cached = { game, generation, builtAt: now(), revision: hash(JSON.stringify(game)) };
      games.delete(configName); games.set(configName, cached);
      if (games.size > 12) games.delete(games.keys().next().value);
    }
    return cached.revision === knownRevision
      ? { status: "not-modified", revision: cached.revision }
      : { status: "ok", revision: cached.revision, game: cached.game };
  }

  return {
    handle: (request) => request.type === "get-library"
      ? getLibrary(request.knownRevision) : getGame(request.configName, request.knownRevision),
  };
}

module.exports = { createDashboard, DASHBOARD_WIDGET_PACKAGE_FAMILY_NAME, platformName, trophyGrade };
