"use strict";

// Deliberately scoped to Epic Official. Keep the existing Epic generator intact.
const EPIC_LOCALE_MAP = Object.freeze({
  english: "en", french: "fr", german: "de", italian: "it", japanese: "ja",
  koreana: "ko", polish: "pl", brazilian: "pt-BR", russian: "ru",
  spanish: "es-ES", latam: "es-MX", schinese: "zh-CN", tchinese: "zh-TW",
});
const EPIC_GRAPHQL_LOCALE_MAP = Object.freeze({
  english: "en-US", french: "fr-FR", german: "de-DE", italian: "it-IT",
  japanese: "ja-JP", koreana: "ko-KR", polish: "pl-PL", brazilian: "pt-BR",
  russian: "ru-RU", spanish: "es-ES", latam: "es-MX", schinese: "zh-CN",
  tchinese: "zh-TW",
});

function schemaLanguages(value) {
  const requested = Array.isArray(value) ? value : Object.keys(EPIC_LOCALE_MAP);
  return [...new Set(["english", ...requested.map(language => String(language).trim().toLowerCase())])]
    .filter(language => Object.hasOwn(EPIC_LOCALE_MAP, language));
}

function accessStatus(error) {
  return Number(error?.response?.status || error?.status ||
    String(error?.message || "").match(/\b(403|429)\b/)?.[1] || 0);
}

async function localizeEpicOfficialSchema(schema, options) {
  const { parseAchievement, fetchPublic, fetchSandbox, logger } = options;
  const base = new Map();
  for (const raw of schema.achievements) {
    const entry = parseAchievement(raw);
    if (entry) base.set(entry.apiName, entry);
  }
  const translations = new Map();
  if (!base.size) return translations;
  const cache = new Map();
  const publicIds = [...new Set([schema.sandboxId, schema.productId, options.appid]
    .map(value => String(value || "").trim()).filter(Boolean))];
  let blocked = false;

  async function request(route, id, locale) {
    const key = JSON.stringify([route, id, locale]);
    if (cache.has(key)) return cache.get(key);
    let result = null;
    try {
      result = await (route === "public" ? fetchPublic : fetchSandbox)(id, {
        locale, timeoutMs: options.timeoutMs || 15000,
      });
    } catch (error) {
      const status = accessStatus(error);
      blocked ||= status === 403 || status === 429;
      logger?.warn?.("epic-official:localization:request-failed", {
        appid: options.appid, route, locale, status: status || null,
        code: String(error?.code || error?.name || "error"),
      });
    }
    cache.set(key, result);
    return result;
  }

  for (const language of schemaLanguages(options.schemaLanguages)) {
    if (language === "english" || blocked) continue;
    const merged = new Map();
    let accepted = null;
    const locales = [...new Set([EPIC_LOCALE_MAP[language], EPIC_GRAPHQL_LOCALE_MAP[language]])];
    const candidates = [
      ...locales.map(locale => ({ route: "public", locale, ids: publicIds })),
      ...locales.map(locale => ({ route: "graphql", locale, ids: [schema.sandboxId].filter(Boolean) })),
    ];
    for (const { route, locale, ids } of candidates) {
      if (blocked) break;
      let localized = new Map();
      for (const id of ids) {
        const result = await request(route, id, locale);
        if (blocked) break;
        if (!result || (result.productId && schema.productId && result.productId !== schema.productId) ||
            (result.sandboxId && schema.sandboxId && result.sandboxId !== schema.sandboxId)) continue;
        const rows = new Map();
        let duplicate = false;
        for (const raw of Array.isArray(result.achievements) ? result.achievements : []) {
          const entry = parseAchievement(raw, true);
          if (!entry || !base.has(entry.apiName)) continue;
          if (rows.has(entry.apiName)) { duplicate = true; break; }
          rows.set(entry.apiName, entry);
        }
        if (!duplicate && rows.size) { localized = rows; break; }
      }
      let different = false;
      for (const [id, row] of localized) {
        const original = base.get(id);
        const text = merged.get(id) || {};
        for (const field of ["displayName", "description"]) {
          if (typeof row[field] === "string" && row[field].trim() && row[field].trim() !== String(original[field] || "").trim()) {
            text[field] ||= row[field];
            different = true;
          }
        }
        if (Object.keys(text).length) merged.set(id, text);
      }
      // Identical English text alone is not proof of a translation. Try aliases.
      const complete = localized.size === base.size && [...base].every(([id, original]) => {
        const row = localized.get(id);
        return typeof row?.displayName === "string" && row.displayName.trim() &&
          (!original.description || (typeof row.description === "string" && row.description.trim()));
      });
      if (different) accepted = { route, locale };
      if (different && complete) break;
    }
    if (merged.size) translations.set(language, merged);
    logger?.info?.("epic-official:localization:result", {
      appid: options.appid, language, translatedAchievements: merged.size,
      source: accepted?.route || null, locale: accepted?.locale || null, blocked,
    });
  }
  return translations;
}

function mergeEpicOfficialText(parsed, previous, translations) {
  const result = {};
  for (const field of ["displayName", "description"]) {
    const saved = previous?.[field];
    result[field] = saved && typeof saved === "object" && !Array.isArray(saved)
      ? Object.fromEntries(Object.entries(saved).filter(([language, value]) => language !== "english" &&
        typeof value === "string" && value.trim())) : {};
    result[field].english = parsed[field] || (field === "displayName" ? parsed.apiName : "");
    for (const [language, rows] of translations) {
      const value = rows.get(parsed.apiName)?.[field];
      if (value) result[field][language] = value;
    }
  }
  return result;
}

module.exports = { EPIC_LOCALE_MAP, EPIC_GRAPHQL_LOCALE_MAP, schemaLanguages,
  localizeEpicOfficialSchema, mergeEpicOfficialText };
