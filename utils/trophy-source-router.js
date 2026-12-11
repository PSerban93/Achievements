"use strict";
const { mapCandidate, selectResult } = require("./exophase-achievement-groups");
const { matchEquivalent, verifiedOptions } = require("./platinum-equivalence");
const { normalizePlatform } = require("./pocketpsn");
const english = value => typeof value === "string" ? value : value?.english || "";
const isPlatinum = row => row.trophyType === "platinum";
function createRouter({ pocket, exophase }) {
  return async function fetchCandidates(options) {
    const platform = normalizePlatform(options.platform);
    if (!options.preferPocket || !platform) return exophase(options);
    options = { ...options, platform };
    const fallback = cause => {
      if (!/^ps[345]$/.test(platform)) throw Object.assign(new Error("PocketPSN could not verify this platform"), { code: "TROPHY_PLATFORM_UNRESOLVED", cause });
      return exophase(options);
    };
    let result;
    try {
      result = await pocket.load({ ...options, knownPages: options.pocketCandidates || [],
        langKeys: options.selectionPurpose === "groups" ? ["english"] : options.langKeys });
      if (options.selectionPurpose === "groups") {
        const mapped = result.candidates.map(c => mapCandidate(options.schemaAchievements, c, options.platform, options.title)).filter(Boolean);
        if (mapped.some(row => row.groups.length)) { selectResult(mapped, [options.platform]); return result; }
        // A verified empty list may be incomplete at this provider. Preserve the existing fallback.
        result = null;
      }
      if (result && options.selectionPurpose !== "groups") {
        const count = result.items.filter(isPlatinum).length;
        if (result.incomplete || count > 1) throw Error("pocketpsn-platinum-unresolved");
        if (!count) return { ...result, noPlatinum: true };
      }
    } catch (error) {
      if (options.signal?.aborted) throw error;
      options.logger?.info?.("trophy-source:fallback", { title: options.title, platform: options.platform, from: "pocketpsn", code: error.code || "unresolved" });
      return fallback(error);
    }
    if (!result) return fallback();
    const requested = result.platinumLanguages.requested;
    const missing = requested.filter(lang => !result.platinumLanguages.loaded.includes(lang));
    if (!missing.length) return result;
    try {
      if (!/^ps[345]$/.test(platform)) throw Object.assign(new Error("Exophase does not provide this platform route"), { code: "TROPHY_PLATFORM_UNRESOLVED" });
      const fallback = await exophase({ ...options, langKeys: ["english", ...missing], limitPlatinumLanguages: true });
      const a = result.items.filter(isPlatinum)[0], b = fallback.items.filter(isPlatinum);
      if (b.length !== 1) throw Error("translation-platinum-ambiguous");
      // Providers use different IDs. Establish equivalence through the English list.
      const schema = result.items.map(row => ({ name: row.awardId, displayName: row.titles, description: row.descriptions }));
      const checked = verifiedOptions(schema, fallback.items, [result.gameTitle, fallback.gameTitle]);
      const match = matchEquivalent(schema, b[0], checked);
      if (match.entry?.name !== a.awardId) throw Error("translation-platinum-mismatch");
      for (const lang of missing) {
        const title = b[0].titles?.[lang], description = b[0].descriptions?.[lang];
        if (title?.trim() && description?.trim() && (title !== english(a.titles) || description !== english(a.descriptions))) {
          a.titles[lang] = title; a.descriptions[lang] = description;
          result.platinumLanguages.loaded.push(lang); result.platinumLanguages.sources[lang] = "exophase";
        }
      }
      result.platinumLanguages.available = [...new Set([...result.platinumLanguages.available, ...(fallback.platinumLanguages?.available || [])])];
      result.platinumLanguages.failed = missing.filter(lang => !result.platinumLanguages.loaded.includes(lang) && fallback.platinumLanguages?.failed?.includes(lang));
      result.platinumLanguages.unavailable = missing.filter(lang => !result.platinumLanguages.loaded.includes(lang) && !result.platinumLanguages.failed.includes(lang));
      result.fallbackIcon = b[0].icon_url;
      result.translationSourceUrl = fallback.baseUrl;
    } catch (error) {
      if (options.signal?.aborted) throw error;
      // Missing translations cannot erase a verified English Platinum or existing translations.
      result.platinumLanguages.failed = [...new Set([...result.platinumLanguages.failed, ...missing])];
      result.platinumLanguages.unavailable = (result.platinumLanguages.unavailable || []).filter(lang => !result.platinumLanguages.failed.includes(lang));
      options.logger?.info?.("trophy-source:translation-failed", { title: options.title, languages: missing, code: error.code || "unresolved" });
    }
    return result;
  };
}
module.exports = { createRouter };
