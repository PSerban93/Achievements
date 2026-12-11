"use strict";
const { normalizeAchievementLanguage } = require("./achievement-language");
function requested(values = ["english"]) {
  return [...new Set(["english", ...values.map(value => normalizeAchievementLanguage(value)).filter(Boolean)])];
}
function covered(metadata, languages, now = Date.now()) {
  if (!metadata) return false;
  if (!["exophase", "pocketpsn"].includes(metadata.source)) return true;
  const data = metadata.translations, entry = metadata.achievement || {};
  if (!data) return false;
  const hasText = value => typeof value === "string" && !!value.trim();
  return requested(languages).every(lang => lang === "english" || hasText(entry.displayName?.[lang]) && hasText(entry.description?.[lang]) ||
    data.version === 1 && data.available?.length && !data.available.includes(lang) ||
    data.version === 2 && data.requested?.includes(lang) && (data.unavailable?.includes(lang) ||
      data.failed?.includes(lang) && now - data.checkedAt < 60000));
}
module.exports = { requested, covered };
