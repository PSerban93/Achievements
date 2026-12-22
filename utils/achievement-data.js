const { integrationPlatform } = require("./config-platform-groups");
const fs = require("fs");
const path = require("path");
const { canonicalPath } = require("./posix-path-identity");
const ini = require("ini");
const CRC32 = require("crc-32");
const { createUplayNameResolver, alignUplaySnapshot, mergeUplaySnapshotEntries } = require("./uplay-achievement-identity");
const parseStatsBin = require("./parseStatsBin");
const {
  getMarkerPatchStateFile,
  isMarkerPatchConfig,
  readMarkerPatchSnapshot,
} = require("./markerpatch");
const {
  getLatestMadnessPatchStateFile,
  getMadnessPatchCheckpointRoot,
  isMadnessPatchConfig,
  readMadnessPatchSnapshot,
} = require("./madnesspatch");
const {
  isXLiveLessNessConfig,
  listAllXLiveLessNessStateFiles,
  readXLiveLessNessSnapshot,
} = require("./xlivelessness");
const xliveSteamworks = require("./xlive-steamworks");

function parseIniWithEncoding(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    const looksUtf16le = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe;
    const looksUtf16be = buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff;
    const hasNulls = buf.includes(0x00);

    const decode = (enc) => {
      const text = buf.toString(enc);
      const clean = text.replace(/^\uFEFF/, "");
      return ini.parse(clean);
    };

    if (looksUtf16le) return decode("utf16le");
    if (looksUtf16be) return decode("utf16be");

    // Try utf8 first; if we see NUL bytes, fallback to utf16le (UniverseLAN often Unicode)
    try {
      if (!hasNulls) return decode("utf8");
    } catch {
      /* fallthrough */
    }
    return decode("utf16le");
  } catch {
    return null;
  }
}

function hexLE32FromAny(raw) {
  const hex = String(raw ?? "").replace(/[^0-9a-f]/gi, "");
  if (hex.length < 8) return undefined;
  try {
    const buf = Buffer.from(hex.slice(0, 8), "hex");
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return view.getUint32(0, true);
  } catch {
    return undefined;
  }
}

function normalizeEpoch(t) {
  if (!Number.isFinite(t) || t <= 0) return 0;
  return t < 10_000_000_000 ? t * 1000 : t;
}

function parseType2Section(sec) {
  const get = (...keys) => {
    for (const k of keys) if (k in (sec || {})) return sec[k];
    return undefined;
  };

  const achRaw = get(
    "Achieved",
    "achieved",
    "ACHIEVED",
    "Earned",
    "earned",
    "Unlock",
    "unlock",
    "UNLOCK",
    "Unlocked",
    "unlocked",
    "UNLOCKED",
  );
  const achieved =
    typeof achRaw === "boolean"
      ? achRaw
      : typeof achRaw === "number"
        ? achRaw === 1
        : typeof achRaw === "string"
          ? ["1", "true", "yes"].includes(achRaw.trim().toLowerCase())
          : false;

  const curRaw = get("CurProgress", "curProgress", "progress", "Progress");
  const maxRaw = get(
    "MaxProgress",
    "maxProgress",
    "max_progress",
    "Max",
    "max",
  );

  const cur =
    typeof curRaw === "string" && /^[0-9]$/.test(curRaw)
      ? Number(curRaw)
      : Number.isFinite(Number(curRaw))
        ? Number(curRaw)
        : undefined;
  const max =
    typeof maxRaw === "string" && /^[0-9]$/.test(maxRaw)
      ? Number(maxRaw)
      : Number.isFinite(Number(maxRaw))
        ? Number(maxRaw)
        : undefined;

  const tRaw = get(
    "UnlockTime",
    "unlockTime",
    "UnlockedTime",
    "unlockedTime",
    "UNLOCKEDTIME",
    "timestamp",
    "earned_time",
    "earnedTime",
    "Time",
    "time",
  );
  const tNum = Number(tRaw);
  const time = Number.isFinite(tNum) ? tNum : 0;

  return {
    earned: achieved,
    earned_time: normalizeEpoch(time),
    ...(cur !== undefined ? { progress: cur } : {}),
    ...(max !== undefined ? { max_progress: max } : {}),
  };
}

function parseType1Section(sec) {
  const curRaw =
    sec.CurProgress ?? sec.curProgress ?? sec.progress ?? sec.Progress;
  const maxRaw =
    sec.MaxProgress ??
    sec.maxProgress ??
    sec.max_progress ??
    sec.Max ??
    sec.max;
  const timeRaw =
    sec.Time ??
    sec.UnlockTime ??
    sec.unlockTime ??
    sec.UnlockedTime ??
    sec.unlockedTime ??
    sec.UNLOCKEDTIME ??
    sec.timestamp ??
    sec.time;
  const unlockedRaw =
    sec.Unlock ??
    sec.unlock ??
    sec.UNLOCK ??
    sec.Unlocked ??
    sec.unlocked ??
    sec.UNLOCKED;

  const stateHex = hexLE32FromAny(sec.State);
  const curHex = hexLE32FromAny(curRaw);
  const maxHex = hexLE32FromAny(maxRaw);
  const timeHex = hexLE32FromAny(timeRaw);

  const toNumber = (raw) =>
    raw !== undefined && raw !== null && raw !== "" ? Number(raw) : undefined;

  const curVal = curHex !== undefined ? curHex : toNumber(curRaw);
  const maxVal = maxHex !== undefined ? maxHex : toNumber(maxRaw);
  const timeVal = timeHex !== undefined ? timeHex : toNumber(timeRaw);
  const unlocked =
    typeof unlockedRaw === "boolean"
      ? unlockedRaw
      : typeof unlockedRaw === "number"
        ? unlockedRaw === 1
        : typeof unlockedRaw === "string"
          ? ["1", "true", "yes"].includes(unlockedRaw.trim().toLowerCase())
          : false;

  const earned =
    String(sec.achieved ?? sec.Achieved ?? "").trim() === "1" ||
    unlocked ||
    (typeof stateHex === "number" && stateHex > 0) ||
    (typeof curVal === "number" &&
      typeof maxVal === "number" &&
      maxVal > 0 &&
      curVal >= maxVal);

  return {
    earned,
    earned_time: normalizeEpoch(timeVal || 0),
    ...(curVal !== undefined ? { progress: curVal } : {}),
    ...(maxVal !== undefined ? { max_progress: maxVal } : {}),
  };
}

function parseAchievementIniSection(sec) {
  const hasType2 =
    "Achieved" in sec ||
    "achieved" in sec ||
    "Unlocked" in sec ||
    "unlocked" in sec ||
    "Unlock" in sec ||
    "unlock" in sec ||
    "UnlockTime" in sec ||
    "unlocktime" in sec ||
    "UnlockedTime" in sec ||
    "unlockedTime" in sec ||
    "UNLOCKEDTIME" in sec;
  const hasType1 =
    "State" in sec ||
    "Time" in sec ||
    "CurProgress" in sec ||
    "MaxProgress" in sec ||
    "curProgress" in sec ||
    "maxProgress" in sec ||
    "Progress" in sec ||
    "Max" in sec ||
    "max" in sec;

  if (hasType2 && !hasType1) return parseType2Section(sec);
  if (hasType2 && hasType1) return parseType2Section(sec);
  return parseType1Section(sec);
}

function parseOnlineFixStatsIni(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  try {
    if (fs.statSync(filePath).size === 0) return {};
  } catch {
    return null;
  }
  const parsed = parseIniWithEncoding(filePath);
  if (!parsed || typeof parsed !== "object") return null;
  if (!Object.keys(parsed).length) return {};

  const statsKey = Object.keys(parsed).find(
    (key) =>
      String(key || "")
        .trim()
        .toLowerCase() === "stats",
  );
  if (!statsKey || !parsed[statsKey] || typeof parsed[statsKey] !== "object") {
    return null;
  }

  const values = {};
  for (const [rawName, rawValue] of Object.entries(parsed[statsKey])) {
    const name = String(rawName || "").trim();
    const value = Number(rawValue);
    if (!name || !Number.isFinite(value)) continue;
    values[name] = value;
  }
  return values;
}

function roundProgressNumber(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.round(numeric * 100) / 100;
}

function buildOnlineFixSnapshot(
  schemaEntries,
  unlockedAchievements,
  statValues,
  fallback = {},
  options = {},
) {
  const schema = Array.isArray(schemaEntries) ? schemaEntries : [];
  const unlocked =
    unlockedAchievements && typeof unlockedAchievements === "object"
      ? unlockedAchievements
      : {};
  const previous = fallback && typeof fallback === "object" ? fallback : {};
  const stats = statValues && typeof statValues === "object" ? statValues : {};
  const statsAreAuthoritative = options?.statsAreAuthoritative === true;
  const statsByLowerName = new Map(
    Object.entries(stats).map(([name, value]) => [
      String(name || "")
        .trim()
        .toLowerCase(),
      value,
    ]),
  );
  const snapshot = {};

  for (const achievement of schema) {
    const name = String(achievement?.name || achievement?.api || "").trim();
    if (!name) continue;

    const unlockedEntry = unlocked[name];
    const isEarned =
      unlockedEntry?.earned === true || unlockedEntry?.earned === 1;
    const entry = {
      earned: isEarned,
      earned_time: isEarned ? Number(unlockedEntry?.earned_time) || 0 : 0,
    };

    const progress = achievement?.progress;
    const operation = String(progress?.value?.operation || "")
      .trim()
      .toLowerCase();
    const operand = String(progress?.value?.operand1 || "").trim();
    const maxProgress = Number(progress?.max_val);
    const minProgress = Number(progress?.min_val);
    if (
      operation === "statvalue" &&
      operand &&
      Number.isFinite(maxProgress) &&
      maxProgress > 0
    ) {
      const rawStat = statsByLowerName.get(operand.toLowerCase());
      const previousProgress = Number(previous?.[name]?.progress);
      const defaultProgress = Number.isFinite(minProgress) ? minProgress : 0;
      const rawProgress = Number.isFinite(Number(rawStat))
        ? Number(rawStat)
        : !statsAreAuthoritative && Number.isFinite(previousProgress)
          ? previousProgress
          : defaultProgress;
      const isFloatProgress =
        !Number.isInteger(rawProgress) || !Number.isInteger(maxProgress);
      const clampedProgress = Math.max(0, Math.min(rawProgress, maxProgress));
      entry.progress = isFloatProgress
        ? roundProgressNumber(clampedProgress)
        : clampedProgress;
      entry.max_progress = isFloatProgress
        ? roundProgressNumber(maxProgress)
        : maxProgress;
      if (isFloatProgress) entry.progress_is_float = true;
    }

    snapshot[name] = entry;
  }

  for (const [name, unlockedEntry] of Object.entries(unlocked)) {
    if (!name || snapshot[name]) continue;
    const isEarned =
      unlockedEntry?.earned === true || unlockedEntry?.earned === 1;
    snapshot[name] = {
      earned: isEarned,
      earned_time: isEarned ? Number(unlockedEntry?.earned_time) || 0 : 0,
    };
  }

  return snapshot;
}

function flattenIniSections(obj) {
  const out = {};
  const isLeaf = (o) =>
    o &&
    typeof o === "object" &&
    ("State" in o ||
      "Time" in o ||
      "CurProgress" in o ||
      "MaxProgress" in o ||
      "Achieved" in o ||
      "achieved" in o ||
      "Unlock" in o ||
      "unlock" in o ||
      "Unlocked" in o ||
      "unlocked" in o ||
      "UnlockTime" in o ||
      "UnlockedTime" in o ||
      "timestamp" in o);

  const walk = (node, parts) => {
    if (!node || typeof node !== "object") return;
    if (isLeaf(node)) {
      out[parts.join(".")] = node;
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === "Steam") continue;
      walk(v, parts.concat(k));
    }
  };

  for (const [k, v] of Object.entries(obj || {})) {
    if (k === "Steam") continue;
    walk(v, [k]);
  }

  return out;
}

function normSectionTitle(s) {
  return String(s || "")
    .normalize("NFKC")
    .replace(/\u2026/g, "...")
    .replace(/\s/g, " ")
    .trim()
    .toLowerCase();
}

function buildNameOnlyIndex(configArray) {
  const byName = new Map();
  for (const a of configArray || []) {
    if (!a || !a.name) continue;
    const canonical = String(a.name);
    byName.set(normSectionTitle(canonical), canonical);
    if (!/^ach_/i.test(canonical)) {
      const alias = `ach_${canonical}`;
      byName.set(normSectionTitle(alias), canonical);
    }
  }
  return byName;
}

function buildDisplayToNameIndex(configArray) {
  const byDisp = new Map();
  for (const a of configArray || []) {
    if (!a || !a.name) continue;
    const dn = a.displayName;
    if (typeof dn === "string") {
      byDisp.set(normSectionTitle(dn), a.name);
    } else if (dn && typeof dn === "object") {
      for (const v of Object.values(dn)) {
        if (typeof v === "string" && v.trim()) {
          byDisp.set(normSectionTitle(v), a.name);
        }
      }
    }
  }
  return byDisp;
}

function getNameIndexFromConfigPath(
  configPath,
  schemaOverride = null,
  appid = null,
  options = {},
) {
  try {
    const candidates = [];
    if (schemaOverride) candidates.push(schemaOverride);
    if (configPath) {
      candidates.push(path.join(configPath, "achievements.json"));
      if (appid) {
        candidates.push(
          path.join(configPath, String(appid), "achievements.json"),
        );
      }
    }
    for (const candidate of candidates) {
      if (!candidate || !fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
      const arr = Array.isArray(parsed) ? parsed : parsed?.achievements;
      if (!Array.isArray(arr)) continue;
      return {
        byName: buildNameOnlyIndex(arr),
        byDisp: buildDisplayToNameIndex(arr),
        ...(options.platform === "uplay" ? { resolveUplayName: createUplayNameResolver(arr) } : {}),
      };
    }
  } catch {}
  return { byName: new Map(), byDisp: new Map() };
}

function canonNameFromIniSection(sectionTitle, nameIndex) {
  const key = normSectionTitle(sectionTitle);
  if (nameIndex?.resolveUplayName) {
    return nameIndex.resolveUplayName(sectionTitle) || nameIndex.byDisp.get(key) || sectionTitle;
  }
  return (
    nameIndex?.byDisp.get(key) || nameIndex?.byName.get(key) || sectionTitle
  );
}

function resolveConfigSchemaPath(meta, fallbackConfigPath = null) {
  const appid =
    meta?.appid != null && String(meta.appid).trim().length
      ? String(meta.appid).trim()
      : "";
  const normalizedPlatform = integrationPlatform(meta);
  const baseCandidates = [];
  if (typeof meta?.config_path === "string" && meta.config_path.length) {
    baseCandidates.push(meta.config_path);
  }
  if (fallbackConfigPath) baseCandidates.push(fallbackConfigPath);

  for (const base of baseCandidates) {
    if (!base) continue;
    const candidates = new Set();
    candidates.add(path.join(base, "achievements.json"));
    if (appid) {
      candidates.add(path.join(base, appid, "achievements.json"));
      if (normalizedPlatform) {
        candidates.add(
          path.join(base, normalizedPlatform, appid, "achievements.json"),
        );
      }
      [
        "uplay",
        "ubisoft-official",
        "ea-official",
        "steam",
        "epic",
        "epic-official",
        "gog",
        "gog-official",
        "xbox-pc",
        "retroachievements",
        "x360recomp",
        "ps3recomp", "ps4recomp",
        "pcports",
        "xenia",
        "rpcs3",
        "shadps4",
        "kytyps5",
      ].forEach((plat) =>
        candidates.add(path.join(base, plat, appid, "achievements.json")),
      );
    }
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

function readAchievementSchemaArray(
  configMeta,
  configPathOverride = null,
  fullSchemaPath = null,
) {
  const candidates = [
    fullSchemaPath,
    resolveConfigSchemaPath(configMeta, configPathOverride),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (Array.isArray(parsed)) return parsed;
    } catch {
      /* try the next schema candidate */
    }
  }
  return [];
}

function buildCrcNameMap(achievements) {
  const map = {};
  for (const ach of achievements || []) {
    if (!ach?.name) continue;
    const crc = CRC32.str(ach.name) >>> 0;
    const hex = crc.toString(16).padStart(8, "0").toLowerCase();
    map[hex] = ach;
  }
  return map;
}

function getSafeLocalizedText(input, lang = "english") {
  if (input === null || input === undefined) return "Hidden";
  if (typeof input === "string") {
    return input.trim() !== "" ? input.trim() : "Hidden";
  }
  if (typeof input === "object") {
    const requestedLang = String(lang || "english").trim();
    const requestedLower = requestedLang.toLowerCase();
    if (
      requestedLang &&
      typeof input[requestedLang] === "string" &&
      input[requestedLang].trim() !== ""
    ) {
      return input[requestedLang];
    }
    const caseInsensitiveKey = Object.keys(input).find((key) => {
      return (
        String(key || "").toLowerCase() === requestedLower &&
        typeof input[key] === "string" &&
        input[key].trim() !== ""
      );
    });
    if (caseInsensitiveKey) {
      return input[caseInsensitiveKey];
    }
    return (
      input.english ||
      Object.values(input).find(
        (v) => typeof v === "string" && v.trim() !== "",
      ) ||
      "Hidden"
    );
  }
  return "Hidden";
}
function canonNameFromEntry(rawName, nameIndex) {
  const key = normSectionTitle(rawName);
  if (nameIndex?.resolveUplayName) {
    return nameIndex.resolveUplayName(rawName) || nameIndex.byDisp.get(key) || rawName;
  }
  return nameIndex?.byName.get(key) || nameIndex?.byDisp.get(key) || rawName;
}

function buildTenokeSnapshot(
  schemaEntries,
  achievementsMap,
  statsMap,
  nameIndex,
  fallback = {},
) {
  const schema = Array.isArray(schemaEntries) ? schemaEntries : [];
  const previous = fallback && typeof fallback === "object" ? fallback : {};
  const achievements =
    achievementsMap instanceof Map ? achievementsMap : new Map();
  const stats = statsMap instanceof Map ? statsMap : new Map();
  const statsByLowerName = new Map(
    Array.from(stats.entries(), ([name, value]) => [
      String(name || "")
        .trim()
        .toLowerCase(),
      value,
    ]),
  );
  const achievementsByLowerName = new Map();

  for (const [rawName, data] of achievements.entries()) {
    const rawKey = String(rawName || "")
      .trim()
      .toLowerCase();
    if (rawKey) achievementsByLowerName.set(rawKey, data);

    const canonical = canonNameFromEntry(rawName, nameIndex);
    const canonicalKey = String(canonical || "")
      .trim()
      .toLowerCase();
    if (canonicalKey) achievementsByLowerName.set(canonicalKey, data);
  }

  const snapshot = {};
  for (const achievement of schema) {
    const name = String(achievement?.name || achievement?.api || "").trim();
    if (!name) continue;

    const achData = achievementsByLowerName.get(name.toLowerCase()) || {};
    const isEarned = achData.unlocked === true;
    const entry = {
      earned: isEarned,
      earned_time: isEarned ? normalizeEpoch(achData.time || 0) : 0,
    };

    const progress = achievement?.progress;
    const operation = String(progress?.value?.operation || "")
      .trim()
      .toLowerCase();
    const operand = String(progress?.value?.operand1 || "").trim();
    const maxProgress = Number(progress?.max_val);
    const minProgress = Number(progress?.min_val);
    const mappedStat =
      operation === "statvalue" && operand
        ? statsByLowerName.get(operand.toLowerCase())
        : undefined;
    const previousProgress = Number(previous?.[name]?.progress);
    const explicitProgress = Number(achData.progress);

    if (
      operation === "statvalue" &&
      operand &&
      Number.isFinite(maxProgress) &&
      maxProgress > 0
    ) {
      const defaultProgress = Number.isFinite(minProgress) ? minProgress : 0;
      const rawProgress = Number.isFinite(Number(mappedStat))
        ? Number(mappedStat)
        : Number.isFinite(explicitProgress)
          ? explicitProgress
          : Number.isFinite(previousProgress)
            ? previousProgress
            : defaultProgress;
      const isFloatProgress =
        !Number.isInteger(rawProgress) || !Number.isInteger(maxProgress);
      const clampedProgress = Math.max(0, Math.min(rawProgress, maxProgress));
      entry.progress = isFloatProgress
        ? roundProgressNumber(clampedProgress)
        : clampedProgress;
      entry.max_progress = isFloatProgress
        ? roundProgressNumber(maxProgress)
        : maxProgress;
      if (isFloatProgress) entry.progress_is_float = true;
    } else if (Number.isFinite(explicitProgress)) {
      // Older Tenoke formats can store progress directly on the achievement.
      entry.progress = explicitProgress;
    }

    snapshot[name] = entry;
  }

  // Preserve achievements unknown to the schema, but never expose orphan stats
  // as achievement entries when a schema is available.
  for (const [rawName, achData] of achievements.entries()) {
    const canonical = canonNameFromEntry(rawName, nameIndex);
    if (!canonical || snapshot[canonical]) continue;
    const isEarned = achData?.unlocked === true;
    const entry = {
      earned: isEarned,
      earned_time: isEarned ? normalizeEpoch(achData?.time || 0) : 0,
    };
    if (Number.isFinite(Number(achData?.progress))) {
      entry.progress = Number(achData.progress);
    }
    snapshot[canonical] = entry;
  }

  return snapshot;
}

function parseTenokeAchievementsIni(
  filePath,
  nameIndex,
  schemaEntries = [],
  fallback = {},
) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const lines = raw.split(/\r?\n/);
    let section = "";
    const statsMap = new Map();
    const achievementsMap = new Map();

    const toBool = (value) => {
      const v = String(value || "")
        .trim()
        .toLowerCase();
      return v === "true" || v === "1" || v === "yes";
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("#"))
        continue;

      const sectionMatch = trimmed.match(/^\[(.+?)\]$/);
      if (sectionMatch) {
        section = sectionMatch[1].trim().toUpperCase();
        continue;
      }

      const kvMatch = trimmed.match(/^"([^"]+)"\s*=\s*(.+)$/);
      if (!kvMatch) continue;

      const entryName = kvMatch[1];
      const value = kvMatch[2].trim();

      if (section === "STATS") {
        const numeric = Number(value.replace(/,$/, ""));
        if (Number.isFinite(numeric)) statsMap.set(entryName, numeric);
        continue;
      }

      if (section === "ACHIEVEMENTS") {
        let unlocked = false;
        let time = 0;
        let progress = undefined;

        if (value.startsWith("{") && value.endsWith("}")) {
          const inner = value.slice(1, -1);
          for (const part of inner.split(",")) {
            const [rawKey, rawVal] = part.split("=").map((p) => p && p.trim());
            if (!rawKey) continue;
            const key = rawKey.toLowerCase();
            if (key === "unlocked") {
              unlocked = toBool(rawVal);
            } else if (key === "time") {
              const t = Number(rawVal);
              if (Number.isFinite(t)) time = t;
            } else if (key === "progress" || key === "value") {
              const p = Number(rawVal);
              if (Number.isFinite(p)) progress = p;
            }
          }
        }

        achievementsMap.set(entryName, { unlocked, time, progress });
      }
    }

    if (Array.isArray(schemaEntries) && schemaEntries.length) {
      return buildTenokeSnapshot(
        schemaEntries,
        achievementsMap,
        statsMap,
        nameIndex,
        fallback,
      );
    }

    const allNames = new Set([...statsMap.keys(), ...achievementsMap.keys()]);

    const result = {};
    for (const rawName of allNames) {
      const canonical = canonNameFromEntry(rawName, nameIndex);
      const statVal = statsMap.get(rawName);
      const achData = achievementsMap.get(rawName) || {};

      const entry = {
        earned: achData.unlocked === true,
        earned_time: normalizeEpoch(achData.time || 0),
      };

      const progressValue =
        achData.progress !== undefined ? achData.progress : statVal;
      if (Number.isFinite(progressValue)) entry.progress = progressValue;

      result[canonical] = entry;
    }

    return Object.keys(result).length ? result : null;
  } catch {
    return null;
  }
}

function mergeEarnedTimeFromCached(snapshot, cached) {
  if (!snapshot || typeof snapshot !== "object") return snapshot || {};
  if (!cached || typeof cached !== "object") return snapshot;
  let changed = false;
  const merged = { ...snapshot };
  for (const [key, entry] of Object.entries(merged)) {
    if (!entry || typeof entry !== "object") continue;
    const cacheEntry = cached[key];
    if (!cacheEntry || typeof cacheEntry !== "object") continue;
    const entryTime = Number(entry.earned_time || 0);
    const cacheTime = Number(cacheEntry.earned_time || 0);
    if (entry.earned && entryTime <= 0 && cacheTime > 0) {
      merged[key] = { ...entry, earned_time: cacheEntry.earned_time };
      changed = true;
    }
  }
  return changed ? merged : snapshot;
}

const RUNE_UPLAY_EMU = "rune-uplay";
const RUNE_UPLAY_ACHIEVEMENTS_FILE = "achievements.cfg";
const RUNE_UPLAY_MAX_FILE_BYTES = 2 * 1024 * 1024;

function isRuneUplayConfig(configMeta) {
  return (
    String(configMeta?.platform || "").trim().toLowerCase() === "uplay" &&
    String(configMeta?.emu || "").trim().toLowerCase() === RUNE_UPLAY_EMU
  );
}

function parseRuneKeyValuesText(rawText, options = {}) {
  const text = String(rawText || "").replace(/^\uFEFF/, "");
  const tokens = [];
  let index = 0;

  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "/" && text[index + 1] === "/") {
      index += 2;
      while (index < text.length && text[index] !== "\n") index += 1;
      continue;
    }
    if (char === "{" || char === "}") {
      tokens.push(char);
      index += 1;
      continue;
    }
    if (char !== '"') {
      throw new Error("rune-uplay:unexpected-token");
    }

    index += 1;
    let value = "";
    let closed = false;
    while (index < text.length) {
      const current = text[index++];
      if (current === '"') {
        closed = true;
        break;
      }
      if (current === "\\" && index < text.length) {
        const escaped = text[index++];
        value += escaped === "n" ? "\n" : escaped === "t" ? "\t" : escaped;
      } else {
        value += current;
      }
    }
    if (!closed) throw new Error("rune-uplay:unterminated-string");
    tokens.push(value);
    if (tokens.length > 100000) throw new Error("rune-uplay:too-many-tokens");
  }

  let tokenIndex = 0;
  const parseObject = (depth = 0) => {
    if (depth > 16) throw new Error("rune-uplay:max-depth");
    const result = {};
    while (tokenIndex < tokens.length) {
      const key = tokens[tokenIndex++];
      if (key === "}") {
        if (options.rejectDuplicates && depth === 0) throw new Error("rune-uplay:unexpected-close-brace");
        return result;
      }
      if (key === "{") throw new Error("rune-uplay:unexpected-open-brace");
      if (options.rejectDuplicates && Object.hasOwn(result, key)) throw new Error("rune-uplay:duplicate-key");
      if (tokenIndex >= tokens.length) {
        throw new Error("rune-uplay:missing-value");
      }
      const next = tokens[tokenIndex++];
      if (next === "{") result[key] = parseObject(depth + 1);
      else if (next === "}") throw new Error("rune-uplay:unexpected-close-brace");
      else result[key] = next;
    }
    if (depth > 0) throw new Error("rune-uplay:missing-close-brace");
    return result;
  };

  return parseObject();
}

function readRuneUplayAchievementsCfg(filePath, fallback = {}, nameIndex = null) {
  const previous = fallback && typeof fallback === "object" ? fallback : {};
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return { valid: false, reason: "missing", snapshot: previous };
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return { valid: false, reason: "not-file", snapshot: previous };
    }
    if (stat.size > RUNE_UPLAY_MAX_FILE_BYTES) {
      return { valid: false, reason: "too-large", snapshot: previous };
    }
    const parsed = parseRuneKeyValuesText(fs.readFileSync(filePath, "utf8"));
    const achievements = parsed?.achievements;
    if (!achievements || typeof achievements !== "object" || Array.isArray(achievements)) {
      return { valid: false, reason: "missing-achievements-root", snapshot: previous };
    }

    const snapshot = {};
    for (const [rawId, rawEntry] of Object.entries(achievements)) {
      const rawName = String(rawId || "").trim();
      const id = nameIndex?.resolveUplayName?.(rawName) || (/^\d+$/.test(rawName) ? rawName : "");
      if (!id || !rawEntry || typeof rawEntry !== "object") continue;
      const earnedValue = String(rawEntry.earned ?? "").trim().toLowerCase();
      const earned = earnedValue === "1" || earnedValue === "true" || earnedValue === "yes";
      const rawTime = Number(rawEntry.time ?? rawEntry.earned_time ?? 0);
      const entry = {
        earned,
        earned_time: earned && Number.isFinite(rawTime) ? normalizeEpoch(rawTime) : 0,
      };
      snapshot[id] = Object.hasOwn(snapshot, id) ? mergeUplaySnapshotEntries(snapshot[id], entry) : entry;
    }
    return { valid: true, reason: null, snapshot };
  } catch (error) {
    return {
      valid: false,
      reason: error?.message || "parse-failed",
      snapshot: previous,
    };
  }
}

function alignUplaySnapshotToConfig(snapshot, configMeta, fullSchemaPath = null) {
  if (String(configMeta?.platform || "").trim().toLowerCase() !== "uplay") return snapshot;
  const index = getNameIndexFromConfigPath(configMeta.config_path, fullSchemaPath, configMeta.appid, { platform: "uplay" });
  return index.resolveUplayName ? alignUplaySnapshot(snapshot, index.resolveUplayName) : snapshot;
}

function hasAchievementProgressFields(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  return [
    "achieved", "Achieved", "ACHIEVED", "earned", "unlocked", "Unlocked",
    "UnlockTime", "unlockTime", "timestamp", "earned_time", "earnedTime",
    "unlock_time", "time", "CurProgress", "curProgress", "progress", "Progress",
    "MaxProgress", "maxProgress", "max_progress", "Max", "max",
  ].some((key) => Object.hasOwn(item, key) &&
    ["boolean", "number", "string"].includes(typeof item[key]));
}

function looksLikeSaveJson(json) {
  if (!json || typeof json !== "object") return false;
  return Object.values(json).some(hasAchievementProgressFields);
}

// Keep the same source order for selection, boot seeding and live reads. A
// definition-only JSON is never a save. An unreadable/partial save retains its
// priority so a temporary write cannot switch monitoring to another source.
function getSaveSourceDirectories(saveBase, appid) {
  const id = String(appid ?? "").trim();
  return [
    ...(id ? [path.join(saveBase, "steam_settings", id), path.join(saveBase, id),
      path.join(saveBase, "remote", id)] : []),
    saveBase,
  ];
}

// Validate ownership only. Missing/empty files remain eligible for the existing
// watcher and parser flows. Other providers keep their own source rules.
function inspectLocalAchievementSource(config, filePath, { directory = false } = {}) {
  const epicStats = require("./nemirtingas-epic-stats");
  if (!directory && epicStats.isConfig(config) && path.basename(String(filePath || "")).toLowerCase() === "stats.json") {
    return { applies: true, allowed: epicStats.isStatsFile(config, filePath),
      savePath: config.save_path, filePath, reason: "epic-stat-source" };
  }
  const platform = integrationPlatform(config) || "steam";
  const provider = String(config?.achievement_source?.provider || config?.achievement_provider || "").trim().toLowerCase();
  const emu = String(config?.emu || "").trim().toLowerCase();
  const applies = !!config && ["steam", "uplay"].includes(platform) && emu !== "lumaplay" &&
    provider !== "ff7-achievement-dat" && !config?.ff7_achievement_file;
  if (!applies) return { applies: false, allowed: true };
  const savePath = String(config?.save_path || "").trim();
  const source = String(filePath || "").trim();
  const result = { applies: true, allowed: false, savePath, filePath: source, reason: "outside-configured-source" };
  if (!savePath || !source) return { ...result, reason: "source-not-configured" };
  const key = value => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
  const same = (a, b) => {
    if (key(a) === key(b)) return true;
    const left = canonicalPath(a), right = canonicalPath(b);
    return !!left && !!right && key(left) === key(right);
  };
  const accept = () => ({ ...result, allowed: true, reason: "configured-source" });
  const runeFile = String(config?.rune_uplay_achievements_file || "").trim();
  if (platform === "uplay" && runeFile) {
    return (same(source, runeFile) || directory && same(source, path.dirname(runeFile))) ? accept() : result;
  }
  const stateNames = new Set(["achievements.json", "achievements.ini", "user_stats.ini", "stats.ini", "stats.bin", "achievements.cfg"]);
  if (stateNames.has(path.basename(savePath).toLowerCase())) {
    return (same(source, savePath) || directory && same(source, path.dirname(savePath))) ? accept() : result;
  }
  const appid = String(config?.appid ?? "").trim();
  const tenoke = emu === "tenoke" || config?.__tenoke === true || config?.tenokeLinked === true;
  const outside = relative => relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative);
  const aliasesPossible = outside(path.relative(key(savePath), key(source)));
  for (const root of getSaveSourceDirectories(savePath, appid)) {
    let relative = path.relative(key(root), key(source));
    if (outside(relative)) {
      if (!aliasesPossible) continue;
      const realRoot = canonicalPath(root);
      const realParent = canonicalPath(path.dirname(source));
      const realSource = canonicalPath(source) || (realParent && path.join(realParent, path.basename(source)));
      if (!realRoot || !realSource) continue;
      relative = path.relative(key(realRoot), key(realSource));
      if (outside(relative)) continue;
    }
    const parts = relative.split(path.sep).filter(Boolean);
    // A broad parent may contain many AppIDs. Only this game's child is valid.
    if (key(root) === key(savePath) && path.basename(savePath) !== appid && parts.length &&
        /^\d+$/.test(parts[0]) && parts[0] !== appid) continue;
    const names = parts.map(part => part.toLowerCase());
    if (key(root) === key(savePath) && ["steam_settings", "remote"].includes(names[0]) && parts.length > 1 &&
        /^\d+$/.test(parts[1]) && parts[1] !== appid) continue;
    if (directory) {
      if (!parts.length || parts.length <= 2 || tenoke && parts.length <= 6) return accept();
      continue;
    }
    const base = names[names.length - 1];
    if (parts.length === 1 && ["achievements.json", "achievements.ini", "user_stats.ini", "stats.bin"].includes(base)) return accept();
    if (parts.length === 1 && path.basename(root).toLowerCase() === "stats" && base === "stats.ini") return accept();
    if (platform === "uplay" && parts.length === 1 && base === "achievements.cfg") return accept();
    if (parts.length === 2 && names[0] === "stats" && ["achievements.ini", "stats.ini"].includes(base)) return accept();
    if (parts.length <= 3 && base === "achievements.ini") return accept();
    if (base === "user_stats.ini" && (parts.length === 2 && names[0] === "steamdata" || tenoke && parts.length <= 7)) return accept();
  }
  return result;
}

function resolveSaveFilePath(saveBase, appid) {
  const id = String(appid ?? "").trim();
  const candidates = getSaveSourceDirectories(saveBase, appid).map(dir => path.join(dir, "achievements.json"));
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return file;
    }
    if (looksLikeSaveJson(parsed)) return file;
    // Empty/invalid state may be a save being replaced. The reader will keep
    // its previous snapshot; only recognisable definitions can be skipped.
    const entries = parsed && typeof parsed === "object" ? Object.values(parsed) : [];
    const definitionsOnly = entries.length > 0 && entries.every((entry) =>
      entry && typeof entry === "object" &&
      ("displayName" in entry || "description" in entry || "icon" in entry || "icon_gray" in entry));
    if (!definitionsOnly) return file;
  }
  return id ? path.join(saveBase, id, "achievements.json") : path.join(saveBase, "achievements.json");
}

function loadAchievementsFromSaveFile(saveDir, fallback = {}, options = {}) {
  const epicStats = require("./nemirtingas-epic-stats");
  if (epicStats.isConfig(options.configMeta)) {
    const meta = options.configMeta;
    const root = meta.save_path && !["achievements.json", "stats.json"].includes(path.basename(meta.save_path).toLowerCase())
      ? meta.save_path : saveDir;
    const snapshot = loadAchievementsFromSaveFileRaw(root, fallback, options);
    const schema = readAchievementSchemaArray(meta, options.selectedConfigPath, options.fullSchemaPath);
    return epicStats.readProgress(meta, schema, snapshot, fallback, resolveSaveFilePath(root, meta.appid));
  }
  if (String(options?.configMeta?.platform || "").trim().toLowerCase() !== "uplay") {
    return loadAchievementsFromSaveFileRaw(saveDir, fallback, options);
  }
  const meta = options.configMeta;
  const nameIndex = getNameIndexFromConfigPath(meta.config_path || options.selectedConfigPath,
    options.fullSchemaPath, meta.appid, { platform: "uplay" });
  const align = (snapshot) => nameIndex.resolveUplayName ? alignUplaySnapshot(snapshot, nameIndex.resolveUplayName) : snapshot;
  const previous = align(fallback);
  return align(loadAchievementsFromSaveFileRaw(saveDir, previous, { ...options, uplayNameIndex: nameIndex }));
}

function loadAchievementsFromSaveFileRaw(saveDir, fallback = {}, options = {}) {
  const {
    configMeta = null,
    selectedConfigPath = null,
    fullSchemaPath = null,
  } = options || {};

  const appid = configMeta?.appid != null ? String(configMeta.appid) : null;
  const configPathOverride =
    (configMeta && configMeta.config_path) || selectedConfigPath || null;
  const normalizedPlatform = integrationPlatform(configMeta);
  const sourceAllowed = file => !configMeta?.save_path || inspectLocalAchievementSource(configMeta, file).allowed;
  const acceptSource = file => {
    if (!sourceAllowed(file)) return false;
    try { options.onSourceResolved?.(file); } catch {}
    return true;
  };
  if (configMeta?.save_path && !inspectLocalAchievementSource(configMeta, saveDir, { directory: true }).allowed) return fallback;

  if (require("./fh2-achievements").isConfig(configMeta)) {
    const parsed = require("./fh2-achievements").loadConfigSnapshot(configMeta, fallback);
    return parsed.valid ? parsed.snapshot : fallback;
  }
  if (normalizedPlatform === "x360recomp") {
    const parsed = require("./x360-recomp-state").loadConfigSnapshot(configMeta, fallback);
    return parsed.valid ? parsed.snapshot : fallback;
  }
  if (normalizedPlatform === "ps4recomp") {
    const parsed = require("./ps4-recomp").loadConfigSnapshot(configMeta, fallback);
    return parsed.valid ? parsed.snapshot : fallback;
  }
  if (normalizedPlatform === "ps3recomp") {
    const parsed = require("./ps3-recomp").loadConfigSnapshot(configMeta, fallback);
    return parsed.valid ? parsed.snapshot : fallback;
  }
  if (normalizedPlatform === "pcports") {
    const parsed = require("./pc-ports").loadConfigSnapshot(configMeta, fallback);
    return parsed.valid ? parsed.snapshot : fallback;
  }
  if (normalizedPlatform === "kytyps5") {
    const parsed = require("./kytyps5-trophy").loadConfigSnapshot(configMeta, fallback);
    return parsed.valid ? parsed.snapshot : fallback;
  }

  const runeAchievementsFile =
    String(configMeta?.rune_uplay_achievements_file || "").trim() ||
    (saveDir ? path.join(saveDir, RUNE_UPLAY_ACHIEVEMENTS_FILE) : "");
  if (
    isRuneUplayConfig(configMeta) ||
    (normalizedPlatform === "uplay" &&
      runeAchievementsFile &&
      fs.existsSync(runeAchievementsFile))
  ) {
    if (!acceptSource(runeAchievementsFile)) return fallback;
    const parsed = readRuneUplayAchievementsCfg(
      runeAchievementsFile,
      fallback || {},
      options.uplayNameIndex,
    );
    return parsed.valid
      ? mergeEarnedTimeFromCached(parsed.snapshot, fallback || {})
      : fallback || {};
  }

  if (normalizedPlatform === "markerpatch" || isMarkerPatchConfig(configMeta)) {
    const stateFile =
      getMarkerPatchStateFile(configMeta) ||
      (saveDir ? path.join(saveDir, "settings.txt") : "");
    const parsed = readMarkerPatchSnapshot(stateFile, fallback || {}, configMeta);
    const snapshot = parsed.valid ? parsed.snapshot : fallback || {};
    return mergeEarnedTimeFromCached(snapshot, fallback || {});
  }

  if (
    normalizedPlatform === "madnesspatch" ||
    isMadnessPatchConfig(configMeta)
  ) {
    const checkpointRoot =
      getMadnessPatchCheckpointRoot(configMeta) || saveDir || "";
    const stateFile = getLatestMadnessPatchStateFile(checkpointRoot);
    if (!stateFile) return fallback || {};
    const parsed = readMadnessPatchSnapshot(stateFile, fallback || {}, configMeta);
    const snapshot = parsed.valid ? parsed.snapshot : fallback || {};
    return mergeEarnedTimeFromCached(snapshot, fallback || {});
  }

  if (xliveSteamworks.isConfig(configMeta)) {
    const file = configMeta.xls_active_state_file || xliveSteamworks.listAllStateFiles(configMeta)[0]?.filePath;
    if (!file || !xliveSteamworks.isExpectedStateFile(configMeta, file)) return fallback || {};
    const parsed = xliveSteamworks.readSnapshot(file, fallback || {});
    return parsed.valid ? parsed.snapshot : fallback || {};
  }

  if (
    normalizedPlatform === "xlivelessness" ||
    isXLiveLessNessConfig(configMeta)
  ) {
    const configuredStateFile = String(
      configMeta?.xlln_active_state_file || "",
    ).trim();
    const stateFile =
      (configuredStateFile && fs.existsSync(configuredStateFile)
        ? configuredStateFile
        : "") || listAllXLiveLessNessStateFiles(configMeta)[0]?.filePath || "";
    if (!stateFile) return fallback || {};
    const parsed = readXLiveLessNessSnapshot(stateFile, fallback || {});
    const snapshot = parsed.valid ? parsed.snapshot : fallback || {};
    return mergeEarnedTimeFromCached(snapshot, fallback || {});
  }

  const nameIndex = options.uplayNameIndex || getNameIndexFromConfigPath(
    configPathOverride,
    fullSchemaPath,
    appid,
  );

  const findCaseInsensitive = (dir, target, options = {}) => {
    const maxDepth = Number.isFinite(options.maxDepth)
      ? Math.max(0, options.maxDepth)
      : 0;
    const targetLc = String(target || "").toLowerCase();
    if (!dir || !targetLc) return null;
    const stack = [{ dir, depth: 0 }];

    while (stack.length) {
      const { dir: curDir, depth } = stack.pop();
      try {
        const entries = fs.readdirSync(curDir, { withFileTypes: true });
        for (const ent of entries) {
          if (ent.isFile() && ent.name.toLowerCase() === targetLc && sourceAllowed(path.join(curDir, ent.name))) {
            return path.join(curDir, ent.name);
          }
        }
        if (depth < maxDepth) {
          for (const ent of entries) {
            if (ent.isDirectory()) {
              stack.push({
                dir: path.join(curDir, ent.name),
                depth: depth + 1,
              });
            }
          }
        }
      } catch {
        /* ignore this branch */
      }
    }
    return null;
  };

  const saveJsonPath = resolveSaveFilePath(saveDir, appid);
  if (normalizedPlatform === "gog-official") {
    const gameplayDbPath =
      findCaseInsensitive(saveDir, "gameplay.db") ||
      path.join(saveDir, "gameplay.db");
    if (fs.existsSync(gameplayDbPath)) {
      try {
        const {
          readGogGameplayDb,
          buildGogOfficialSnapshot,
        } = require("./gog-galaxy-local");
        const parsed = readGogGameplayDb(gameplayDbPath);
        const snapshot = buildGogOfficialSnapshot(parsed?.achievements || []);
        return snapshot && Object.keys(snapshot).length
          ? snapshot
          : fallback || {};
      } catch {
        return fallback || {};
      }
    }
  }
  if (normalizedPlatform === "ubisoft-official") {
    const spoolFilePath =
      (appid &&
        (findCaseInsensitive(saveDir, `${appid}.spool`) ||
          path.join(saveDir, `${appid}.spool`))) ||
      "";
    if (spoolFilePath && fs.existsSync(spoolFilePath)) {
      try {
        const {
          buildUbisoftOfficialSnapshot,
          readUbisoftSpoolFile,
        } = require("./ubisoft-connect-local");
        const parsed = readUbisoftSpoolFile(spoolFilePath);
        const snapshot = buildUbisoftOfficialSnapshot(parsed?.records || []);
        return snapshot && Object.keys(snapshot).length
          ? snapshot
          : fallback || {};
      } catch {
        return fallback || {};
      }
    }
  }
  if (normalizedPlatform === "ea-official") {
    try {
      const {
        buildEaOfficialSnapshot,
        readEaDesktopVerboseLog,
        resolveEaOfficialAchievementSetForAppId,
        resolveEaOfficialVerboseLogPath,
      } = require("./ea-desktop-local");
      const logFilePath = resolveEaOfficialVerboseLogPath(configMeta || {}, {
        savePath: saveDir,
      });
      if (logFilePath && fs.existsSync(logFilePath)) {
        const parsed = readEaDesktopVerboseLog(logFilePath);
        const entry = resolveEaOfficialAchievementSetForAppId(appid, {
          achievementSet:
            configMeta?.ea_achievement_set ||
            configMeta?.eaAchievementSet ||
            "",
          parsedLog: parsed,
          logFilePath,
        });
        const achievementSet =
          entry?.achievementSet ||
          configMeta?.ea_achievement_set ||
          configMeta?.eaAchievementSet ||
          "";
        const snapshot = buildEaOfficialSnapshot(
          entry || achievementSet,
          parsed,
          fallback || {},
        );
        return snapshot && Object.keys(snapshot).length
          ? snapshot
          : fallback || {};
      }
    } catch {
      return fallback || {};
    }
  }
  // UniverseLAN sometimes nests the ini; allow a shallow search (depth 2)
  const iniPath =
    findCaseInsensitive(saveDir, "achievements.ini", { maxDepth: 2 }) ||
    path.join(saveDir, "achievements.ini");
  const tenokeIniDirect = path.join(saveDir, "user_stats.ini");
  const tenokeIniNested = path.join(saveDir, "SteamData", "user_stats.ini");
  const tenokeIniPath = fs.existsSync(tenokeIniDirect)
    ? tenokeIniDirect
    : tenokeIniNested;
  const isStatsDir = path.basename(saveDir).toLowerCase() === "stats";
  const statsDir = path.join(saveDir, "Stats");
  const statsIni =
    findCaseInsensitive(statsDir, "achievements.ini", { maxDepth: 2 }) ||
    path.join(statsDir, "achievements.ini");
  const onlineFixIniPath = isStatsDir ? iniPath : statsIni;
  const onlineFixStatsDir = isStatsDir ? saveDir : statsDir;
  const onlineFixStatsPath =
    findCaseInsensitive(onlineFixStatsDir, "stats.ini") ||
    path.join(onlineFixStatsDir, "stats.ini");
  const binPath = path.join(saveDir, "stats.bin");
  const fromIniSection = (sec) => parseAchievementIniSection(sec);

  if (fs.existsSync(saveJsonPath)) {
    if (!acceptSource(saveJsonPath)) return fallback;
    try {
      const parsed = JSON.parse(fs.readFileSync(saveJsonPath, "utf-8"));
      if (!looksLikeSaveJson(parsed)) return fallback || {};

      const out = {};
      const hasRawUnlockTime = (item) =>
        item && typeof item.unlock_time !== "undefined";
      const put = (name, item) => {
        if (!name || !hasAchievementProgressFields(item)) return;
        const achRaw =
          item?.achieved ?? item?.Achieved ?? item?.ACHIEVED ?? item?.earned ??
          item?.unlocked ?? item?.Unlocked;
        const earned =
          typeof achRaw === "boolean"
            ? achRaw
            : typeof achRaw === "number"
              ? achRaw === 1
              : typeof achRaw === "string"
                ? ["1", "true", "yes"].includes(achRaw.trim().toLowerCase())
                : false;
        const prog =
          item?.CurProgress ??
          item?.curProgress ??
          item?.progress ??
          item?.Progress;
        const maxp =
          item?.MaxProgress ??
          item?.maxProgress ??
          item?.max_progress ??
          item?.Max ??
          item?.max;
        const tsRaw =
          item?.UnlockTime ??
          item?.unlockTime ??
          item?.timestamp ??
          item?.earned_time ??
          item?.earnedTime ??
          item?.unlock_time ??
          item?.time;
        const ts = Number(tsRaw) || 0;

        out[name] = {
          earned: earned || normalizeEpoch(ts) > 0,
          earned_time: ts,
          ...(prog !== undefined ? { progress: Number(prog) } : {}),
          ...(maxp !== undefined ? { max_progress: Number(maxp) } : {}),
        };
      };

      if (Array.isArray(parsed)) {
        parsed.forEach((item) =>
          put(
            item?.name ||
              item?.Name ||
              item?.id ||
              item?.AchievementId ||
              item?.achievementId,
            item,
          ),
        );
      } else if (parsed && typeof parsed === "object") {
        for (const [name, item] of Object.entries(parsed)) put(name, item);
      }

      const normalized = {};
      for (const [rawName, entry] of Object.entries(out)) {
        if (!rawName) continue;
        const canonical = canonNameFromEntry(rawName, nameIndex);
        if (!canonical) continue;
        normalized[canonical] = nameIndex.resolveUplayName && Object.hasOwn(normalized, canonical)
          ? mergeUplaySnapshotEntries(normalized[canonical], entry) : entry;
      }

      if (Object.keys(normalized).length) return normalized;

      // Epic-style: array of objects with AchievementId + UnlockTime
      const epicOut = {};
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!hasAchievementProgressFields(item)) continue;
          const rawName =
            item.AchievementId ||
            item.achievementId ||
            item.id ||
            item.ID ||
            item.name ||
            item.Name;
          if (!rawName) continue;
          const t =
            Number(
              item.UnlockTime ??
                item.unlock_time ??
                item.unlockTime ??
                item.timestamp ??
                item.time,
            ) || 0;
          const earned =
            item.Achieved === true ||
            item.achieved === true ||
            item.Achieved === 1 ||
            item.achieved === 1 ||
            normalizeEpoch(t) > 0;
          const canonical = canonNameFromEntry(rawName, nameIndex);
          epicOut[canonical || rawName] = {
            earned,
            earned_time: normalizeEpoch(t),
          };
        }
      }
      if (Object.keys(epicOut).length) return epicOut;

      // GOG-style: flat object with unlock_time +/- unlocked
      const gogOut = {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [rawName, item] of Object.entries(parsed)) {
          if (!rawName || !hasAchievementProgressFields(item)) continue;
          const t =
            Number(
              item.unlock_time ??
                item.UnlockTime ??
                item.unlockTime ??
                item.timestamp ??
                item.time,
            ) || 0;
          const earned =
            item.unlocked === true ||
            item.unlocked === 1 ||
            normalizeEpoch(t) > 0;
          const canonical = canonNameFromEntry(rawName, nameIndex);
          gogOut[canonical || rawName] = {
            earned,
            earned_time: normalizeEpoch(t),
          };
        }
      }
      if (Object.keys(gogOut).length) return gogOut;

      return fallback || {};
    } catch {
      return fallback || {};
    }
  }

  if (fs.existsSync(tenokeIniPath)) {
    if (!acceptSource(tenokeIniPath)) return fallback;
    const schemaEntries = readAchievementSchemaArray(
      configMeta,
      configPathOverride,
      fullSchemaPath,
    );
    const tenokeData = parseTenokeAchievementsIni(
      tenokeIniPath,
      nameIndex,
      schemaEntries,
      fallback,
    );
    if (tenokeData) return tenokeData;
  }

  if (fs.existsSync(onlineFixIniPath) || fs.existsSync(onlineFixStatsPath)) {
    try {
      const converted = {};
      if (fs.existsSync(onlineFixIniPath)) {
        if (!acceptSource(onlineFixIniPath)) return fallback;
        const parsed = parseIniWithEncoding(onlineFixIniPath);
        if (!parsed || typeof parsed !== "object") return fallback || {};
        const flat = flattenIniSections(parsed);
        for (const [secTitle, secObj] of Object.entries(flat)) {
          const key = canonNameFromIniSection(secTitle, nameIndex);
          if (!key) continue;
          converted[key] = fromIniSection(secObj || {});
        }
      }

      const hasOnlineFixStats = fs.existsSync(onlineFixStatsPath);
      if (hasOnlineFixStats && !acceptSource(onlineFixStatsPath)) return fallback;
      const stats = hasOnlineFixStats
        ? parseOnlineFixStatsIni(onlineFixStatsPath)
        : {};
      if (stats === null) return fallback || {};

      const schemaEntries = readAchievementSchemaArray(
        configMeta,
        configPathOverride,
        fullSchemaPath,
      );
      if (!schemaEntries.length) {
        return Object.keys(converted).length ? converted : fallback || {};
      }
      return buildOnlineFixSnapshot(schemaEntries, converted, stats, fallback, {
        statsAreAuthoritative: hasOnlineFixStats,
      });
    } catch {
      return fallback || {};
    }
  }

  if (fs.existsSync(iniPath)) {
    if (!acceptSource(iniPath)) return fallback;
    try {
      const parsed = parseIniWithEncoding(iniPath);
      const flat = flattenIniSections(parsed);
      const converted = {};
      for (const [secTitle, secObj] of Object.entries(flat)) {
        const key = canonNameFromIniSection(secTitle, nameIndex);
        if (!key) continue;
        const entry = fromIniSection(secObj || {});
        converted[key] = nameIndex.resolveUplayName && Object.hasOwn(converted, key)
          ? mergeUplaySnapshotEntries(converted[key], entry) : entry;
      }
      return converted;
    } catch {
      return fallback || {};
    }
  }

  if (fs.existsSync(binPath)) {
    if (!acceptSource(binPath)) return fallback;
    try {
      const schemaPath =
        resolveConfigSchemaPath(configMeta, configPathOverride) ||
        fullSchemaPath ||
        (configPathOverride
          ? path.join(configPathOverride, "achievements.json")
          : null);

      let crcMap = {};
      if (schemaPath && fs.existsSync(schemaPath)) {
        const configJson = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
        crcMap = buildCrcNameMap(configJson);
      }

      const raw = parseStatsBin(binPath);
      const converted = {};
      for (const [crc, item] of Object.entries(raw)) {
        const key = crcMap[crc.toLowerCase()]?.name || crc.toLowerCase();
        converted[key] = {
          earned: item.earned,
          earned_time: item.earned_time,
        };
      }
      return converted;
    } catch {
      return fallback || {};
    }
  }

  return fallback || {};
}

module.exports = {
  RUNE_UPLAY_ACHIEVEMENTS_FILE,
  RUNE_UPLAY_EMU,
  isRuneUplayConfig,
  parseRuneKeyValuesText,
  readRuneUplayAchievementsCfg,
  mergeEarnedTimeFromCached,
  loadAchievementsFromSaveFile,
  hasAchievementProgressFields,
  looksLikeSaveJson,
  resolveSaveFilePath,
  alignUplaySnapshotToConfig,
  parseAchievementIniSection,
  parseOnlineFixStatsIni,
  buildOnlineFixSnapshot,
  parseTenokeAchievementsIni,
  buildTenokeSnapshot,
  flattenIniSections,
  canonNameFromIniSection,
  getNameIndexFromConfigPath,
  inspectLocalAchievementSource,
  normalizeEpoch,
  hexLE32FromAny,
  getSafeLocalizedText,
  buildCrcNameMap,
  resolveConfigSchemaPath,
};
