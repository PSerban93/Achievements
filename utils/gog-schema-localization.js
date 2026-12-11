"use strict";

const { ensureGogAccessToken } = require("./gog-auth");

const GOG_LOCALES = Object.freeze({
  english: "en-US", arabic: "ar-SA", bulgarian: "bg-BG", schinese: "zh-Hans",
  tchinese: "zh-Hant", czech: "cs-CZ", danish: "da-DK", dutch: "nl-NL",
  finnish: "fi-FI", french: "fr-FR", german: "de-DE", greek: "el-GR",
  hungarian: "hu-HU", indonesian: "id-ID", italian: "it-IT", japanese: "ja-JP",
  koreana: "ko-KR", norwegian: "nb-NO", polish: "pl-PL", portuguese: "pt-PT",
  brazilian: "pt-BR", romanian: "ro-RO", russian: "ru-RU", spanish: "es-ES",
  latam: "es-MX", swedish: "sv-SE", thai: "th-TH", turkish: "tr-TR",
  ukrainian: "uk-UA", vietnamese: "vi-VN",
});

function schemaLanguages(value) {
  const selected = Array.isArray(value) ? value : Object.keys(GOG_LOCALES);
  return [...new Set(["english", ...selected.map(lang => String(lang).trim().toLowerCase())])]
    .filter(lang => Object.hasOwn(GOG_LOCALES, lang));
}

function requestError(code, status = 0) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  return error;
}

function createGogAchievementsClient(options = {}) {
  const request = options.fetch || globalThis.fetch;
  const timeoutMs = options.timeoutMs || 15000;
  let tokenPromise, cookiePromise;
  const token = () => tokenPromise ||= Promise.resolve().then(() =>
    options.getAccessToken ? options.getAccessToken() : ensureGogAccessToken(options));
  const cookiePrefix = () => cookiePromise ||= (async () => {
    // This anonymous request receives only a locale cookie. It never receives
    // the account token and does not change the user's website/Galaxy language.
    const response = await request("https://www.gog.com/user/changeLanguage/en", {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw requestError("gog-locale-unavailable", response.status);
    const cookies = response.headers.getSetCookie?.() || [response.headers.get("set-cookie") || ""];
    for (const cookie of cookies) {
      const match = String(cookie).match(/(?:^|,\s*)gog_lc=([A-Za-z]{2}_[A-Za-z]{3}_)[A-Za-z0-9-]+(?:;|$)/);
      if (match) return `gog_lc=${match[1]}`;
    }
    throw requestError("gog-locale-unavailable");
  })();

  return {
    async fetch(productId, language = "english") {
      if (!/^\d+$/.test(String(productId)) || !Object.hasOwn(GOG_LOCALES, language))
        throw requestError("gog-invalid-schema-request");
      const auth = await token();
      if (!auth?.access_token || !/^\d+$/.test(String(auth.user_id)))
        throw requestError("gog-token-missing");
      const headers = { Authorization: `Bearer ${auth.access_token}`, "Accept-Language": GOG_LOCALES[language] };
      try { headers.Cookie = await cookiePrefix() + GOG_LOCALES[language]; }
      catch (error) {
        // Keep the existing English generation path available when the website
        // is down. Never label that English fallback as a different language.
        if (language !== "english") throw error;
      }
      const response = await request(`https://gameplay.gog.com/clients/${productId}/users/${auth.user_id}/achievements`, {
        headers, signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 404) return { items: [], httpStatus: 404 };
      if (!response.ok) throw requestError("gog-achievements-request-failed", response.status);
      const data = await response.json();
      if (!Array.isArray(data?.items)) throw requestError("gog-achievements-response-invalid");
      return { items: data.items, httpStatus: response.status };
    },
  };
}

function dictionary(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return { ...value };
  return typeof value === "string" && value ? { english: value } : {};
}

function preserveGogTranslations(rows, previous, preferPreviousEnglish = false) {
  const saved = new Map((Array.isArray(previous) ? previous : []).map(row => [String(row?.name || ""), row]));
  return rows.map(row => {
    const old = saved.get(String(row.name));
    const result = { ...row };
    for (const field of ["displayName", "description"]) {
      const before = dictionary(old?.[field]), current = dictionary(row[field]);
      result[field] = { ...before, ...current };
      for (const language of Object.keys(current)) {
        if (!String(current[language] || "").trim() && before[language]) result[field][language] = before[language];
      }
      if (preferPreviousEnglish && before.english) result[field].english = before.english;
    }
    return result;
  });
}

function uniqueEntries(items) {
  const found = new Map(), duplicates = new Set();
  for (const item of items || []) {
    const key = String(item?.achievement_key || "").trim();
    if (!key || duplicates.has(key)) continue;
    if (found.has(key)) { found.delete(key); duplicates.add(key); }
    else found.set(key, item);
  }
  return found;
}

async function localizeGogSchema(rows, options = {}) {
  const result = preserveGogTranslations(rows, options.previousSchema, options.preferPreviousEnglish);
  if (!result.length || options.skipLocalization) return result;
  const client = options.client || createGogAchievementsClient(options);
  const report = (level, event, data) => options.log?.(level, event, { appid: String(options.productId), ...data });
  let english;
  try {
    english = uniqueEntries(options.englishItems || (await client.fetch(options.productId, "english")).items);
  } catch (error) {
    report("warn", "gog:schema-localization-unavailable", { code: error.code || "request-failed", status: error.status || 0 });
    return result;
  }
  for (const row of result) {
    const entry = english.get(String(row.name));
    if (!entry) continue;
    if (typeof entry.name === "string" && entry.name.trim()) row.displayName.english = entry.name;
    if (typeof entry.description === "string" && entry.description.trim()) row.description.english = entry.description;
  }
  if (!result.some(row => english.has(String(row.name)))) return result;
  for (const language of schemaLanguages(options.languages).filter(lang => lang !== "english")) {
    try {
      const translated = uniqueEntries((await client.fetch(options.productId, language)).items);
      let count = 0;
      for (const row of result) {
        const base = english.get(String(row.name)), entry = translated.get(String(row.name));
        if (!base || !entry) continue;
        let changed = false;
        for (const [field, source] of [["displayName", "name"], ["description", "description"]]) {
          const value = entry[source];
          // GOG silently falls back to English for unsupported languages or
          // individual untranslated fields. Preserve any saved translation.
          if (typeof value === "string" && value.trim() && value.trim() !== String(base[source] || "").trim()) {
            row[field][language] = value; changed = true;
          }
        }
        if (changed) count++;
      }
      report("info", "gog:schema-language", { language, count, total: result.length });
    } catch (error) {
      const status = Number(error.status || error.response?.status || 0);
      report("warn", "gog:schema-language-failed", { language, status, code: error.code || "request-failed" });
      if ([401, 403, 429].includes(status) || status >= 500 || error.code === "gog-locale-unavailable") break;
    }
  }
  return result;
}

module.exports = { GOG_LOCALES, schemaLanguages, createGogAchievementsClient, preserveGogTranslations, localizeGogSchema };
