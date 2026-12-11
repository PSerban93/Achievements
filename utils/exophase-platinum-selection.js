"use strict";
const { createHash } = require("crypto");
const { selectCatalogResult } = require("./exophase-catalog");
const { matchEquivalent, verifiedOptions } = require("./platinum-equivalence");
const { httpError, isRateLimited, isAwardsAccessDenied } = require("./exophase-request-errors");

const normalize = value => String(value || "").normalize("NFC").replace(/\s+/g, " ").trim();
const platinumCount = result => (result.items || []).filter(item => /^(?:p|platinum)$/i.test(item.trophyType || "")).length;
function listIdentity(result) {
  if (!result.items?.length || result.comparison.compared > result.items.length) return null;
  const rows = result.items.map(item => [normalize(item.title), normalize(item.description), normalize(item.trophyType).toLowerCase()]);
  if (rows.some(row => !row[0] || !row[1] || !/^(?:p|platinum|gold|silver|bronze)$/.test(row[2]))) return null;
  return JSON.stringify(rows.map(row => JSON.stringify(row)).sort());
}
function platinumDetails(result, source = "exophase") {
  const entries = (result.items || []).filter(item => /^(?:p|platinum)$/i.test(item.trophyType || ""));
  if (entries.length !== 1) return null;
  const item = entries[0], title = normalize(item.title), description = normalize(item.description);
  try {
    const icon = new URL(item.icon_url);
    if (!title || !description || icon.protocol !== "https:" || icon.hostname !== (source === "pocketpsn" ? "img.pocketpsn.com" : "m.exophase.com") || icon.port || icon.username || icon.password) return null;
    return { text: JSON.stringify([title, description]), icon: icon.href };
  } catch { return null; }
}
async function fingerprintImage(url, deadline, imagePage, requestCooldown) {
  const limited = requestCooldown?.error(); if (limited) throw limited;
  const remaining = Math.min(10000, deadline - Date.now());
  if (remaining <= 0) return null;
  let response;
  try { response = await require("axios").get(url, { responseType: "arraybuffer", timeout: remaining,
    maxContentLength: 4 * 1024 * 1024, maxBodyLength: 4 * 1024 * 1024, maxRedirects: 0 }); }
  catch (error) {
    if (error.response?.status === 429) throw httpError(429, "Exophase image requests are temporarily limited", error.response.headers?.["retry-after"]);
    throw error;
  }
  const bytes = Buffer.from(response.data || []);
  if (!/^image\//i.test(response.headers?.["content-type"] || "") || !bytes.length) return null;
  if (imagePage) return imagePage.evaluate(async ({ base64, type }) => {
    // PNG metadata/encoding may differ between regions while the icon's pixels
    // are identical. Decode in the existing renderer; never rewrite the asset.
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], { type }));
    try {
      if (!bitmap.width || !bitmap.height || bitmap.width > 512 || bitmap.height > 512) return null;
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const digest = await crypto.subtle.digest("SHA-256", pixels);
      return `${bitmap.width}x${bitmap.height}:` + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    } finally { bitmap.close(); }
  }, { base64: bytes.toString("base64"), type: response.headers["content-type"] });
  return createHash("sha256").update(bytes).digest("hex");
}

// This exception is intentionally separate from the schema/rarity selector.
// A region may change rarity, IDs and URLs without changing the Platinum award.
async function selectPlatinumCatalogResult(results, { hashImage = fingerprintImage, deadline = Date.now() + 30000, logger, imagePage, schemaAchievements = [], requestCooldown, source = "exophase" } = {}) {
  const eligible = results.filter(result => result.comparison.hasReference ? result.comparison.valid : result.candidate.rank === 2);
  // Select only after schema/title verification. A trophy-less variant must
  // not prevent another verified edition from supplying its Platinum.
  const withPlatinum = eligible.filter(result => platinumCount(result) === 1);
  const candidates = withPlatinum.length ? withPlatinum : eligible;
  const deterministic = values => values.slice().sort((a, b) => a.candidate.baseUrl.localeCompare(b.candidate.baseUrl))[0];
  if (eligible.length && eligible.every(result => result.comparison.hasReference && result.comparison.valid && platinumCount(result) === 0)) {
    const selected = eligible.slice().sort((a, b) => b.candidate.rank - a.candidate.rank ||
      b.comparison.pairMatches - a.comparison.pairMatches || b.comparison.matches - a.comparison.matches ||
      a.candidate.baseUrl.localeCompare(b.candidate.baseUrl))[0];
    logger?.info(`${source}:platinum:none`, { candidates: eligible.map(result => result.candidate.baseUrl).sort(), count: selected.items.length });
    return { ...selected, noPlatinum: true };
  }
  let ambiguity;
  try { return selectCatalogResult(candidates); }
  catch (error) { if (error.code !== "EXOPHASE_AMBIGUOUS") throw error; ambiguity = error; }
  const valid = candidates.filter(result => result.comparison.hasReference && result.comparison.valid)
    .sort((a, b) => b.candidate.rank - a.candidate.rank || b.comparison.pairMatches - a.comparison.pairMatches || b.comparison.matches - a.comparison.matches);
  const best = valid[0];
  if (!best) throw ambiguity;
  const tied = valid.filter(result => result.candidate.rank === best.candidate.rank &&
    result.comparison.pairMatches === best.comparison.pairMatches && result.comparison.matches === best.comparison.matches);
  if (tied.length < 2) throw ambiguity;
  const details = tied.map(result => platinumDetails(result, source));
  const identities = tied.map(listIdentity);
  if (identities[0] && identities.every(identity => identity === identities[0]) && details.every(Boolean)) {
    const selected = deterministic(tied);
    logger?.info(`${source}:platinum:identical-lists`, { baseUrl: selected.candidate.baseUrl,
      candidates: tied.map(result => result.candidate.baseUrl).sort(), count: selected.items.length });
    return selected;
  }
  const local = tied.map(result => {
    const awards = result.items.filter(item => /^(?:p|platinum)$/i.test(item.trophyType || ""));
    return awards.length === 1 ? matchEquivalent(schemaAchievements, awards[0],
      verifiedOptions(schemaAchievements, result.items, [result.gameTitle, result.candidate.title])) : { entry: null };
  });
  if (local.some(match => match.entry || match.ambiguous)) {
    // Resolve regional ties only when every verified list identifies the same
    // unique achievement already present in this game's schema.
    if (!local[0].entry || local.some(match => match.entry?.name !== local[0].entry.name)) throw ambiguity;
    const selected = tied.slice().sort((a, b) => a.candidate.baseUrl.localeCompare(b.candidate.baseUrl))[0];
    logger?.info(`${source}:platinum:local-equivalent`, { baseUrl: selected.candidate.baseUrl,
      achievementId: local[0].entry.name, candidates: tied.map(result => result.candidate.baseUrl).sort(),
      matches: selected.comparison.matches, compared: selected.comparison.compared });
    return selected;
  }
  if (details.some(item => !item || item.text !== details[0].text)) throw ambiguity;
  const icons = [...new Set(details.map(item => item.icon))];
  if (icons.length > 1) {
    let hashes;
    try {
      hashes = [];
      for (const icon of icons) {
        const limited = requestCooldown?.error(); if (limited) throw limited;
        hashes.push(await hashImage(icon, deadline, imagePage, requestCooldown));
      }
    }
    catch (error) {
      if (isRateLimited(error) || isAwardsAccessDenied(error)) { requestCooldown?.record(error.retryAt, error); throw error; }
      logger?.info(`${source}:platinum:equivalence-unverified`, { reason: "icon-request-failed", error: error.message }); throw ambiguity;
    }
    if (hashes.some(hash => !hash || hash !== hashes[0])) throw ambiguity;
  }
  const selected = tied.slice().sort((a, b) => a.candidate.baseUrl.localeCompare(b.candidate.baseUrl))[0];
  logger?.info(`${source}:platinum:regional-equivalent`, { baseUrl: selected.candidate.baseUrl,
    candidates: tied.map(result => result.candidate.baseUrl).sort(), matches: selected.comparison.matches,
    compared: selected.comparison.compared, iconComparison: icons.length === 1 ? "same-url" : imagePage ? "pixels-sha256" : "sha256", rarityUsedForIdentity: false });
  return selected;
}
module.exports = { selectPlatinumCatalogResult };
