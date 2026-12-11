"use strict";

const english = value => typeof value === "string" ? value : value?.english || value?.English || "";
const normalized = value => String(value || "").replace(/[™®©]/g, "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const completionTitle = value => /^(?:(?:all|every) (?:other )?(?:achievements?|trophies?)(?: (?:obtained|earned|unlocked|collected))?|(?:obtain|earn|unlock|collect) (?:all|every) (?:other )?(?:achievements?|trophies?))$/.test(normalized(value));
function verifiedOptions(schema, items, gameTitles = []) {
  const local = schema.filter(row => !row.synthetic_platinum && !completionTitle(english(row.displayName)));
  const remote = items.filter(row => !/^(?:p|platinum)$/i.test(row.trophyType || "") && !completionTitle(english(row.title || row.titles)));
  const comparison = require("./exophase-catalog").compareAchievements(local, remote.map(row => ({
    title: english(row.title || row.titles), description: english(row.description || row.descriptions),
  })));
  return { verified: comparison.valid && comparison.matches >= 3 &&
    comparison.matches / Math.max(local.length, remote.length, 1) >= 0.9, gameTitles };
}
function completionDescription(value, gameTitles) {
  const description = normalized(value).replace(/\b(?:obtain(?:ed)?|earn(?:ed)?|unlock(?:ed)?|collect(?:ed)?)\b/g, "obtain")
    .replace(/\b(?:every|all)\b/g, "all").replace(/\b(?:trophies|trophy|achievements)\b/g, "achievement")
    .replace(/\bother\b/g, "").replace(/\s+/g, " ").trim();
  const match = /^obtain all(?: (.*?))? achievement$/.exec(description);
  if (!match) return false;
  if (!match[1] || /^(?:the|in the|in this) game$/.test(match[1])) return true;
  // Edition words are relaxed only inside an explicit completion condition,
  // after the rest of the achievement list independently verifies the game.
  const title = text => normalized(text).replace(/\b(?:remastered|remake|complete edition|enhanced edition|definitive edition|game of the year edition)\b/g, "").replace(/\s+/g, " ").trim();
  return gameTitles.some(value => title(value) && title(match[1]) === title(value));
}

// Shared by regional-list selection and enrichment: reuse the same local ID,
// first by title + completion wording, then by a unique title.
function matchEquivalent(schema, remote, { verified = false, gameTitles = [] } = {}) {
  const title = normalized(english(remote.titles || remote.displayName || remote.title));
  if (!title) return { entry: null, rule: "" };
  const goal = value => normalized(value).replace(/\b(?:collect|obtain|earn|unlock)\b/g, "obtain")
    .replace(/\b(?:every|all)\b/g, "all").replace(/\b(?:trophies|trophy|achievements)\b/g, "achievement")
    .replace(/\bother\b/g, "").replace(/\s+/g, " ").trim();
  const description = goal(english(remote.descriptions || remote.description));
  const sameTitle = schema.filter(entry => normalized(english(entry.displayName)) === title);
  const candidates = sameTitle.filter(entry => description && goal(english(entry.description)) === description);
  if (candidates.length === 1) return { entry: candidates[0], rule: "title-description" };
  if (sameTitle.length === 1) return { entry: sameTitle[0], rule: "title" };
  if (sameTitle.length > 1) return { entry: null, rule: "", ambiguous: true };
  if (verified && completionTitle(english(remote.titles || remote.displayName || remote.title)) &&
      completionDescription(english(remote.descriptions || remote.description), gameTitles)) {
    const equivalent = schema.filter(entry => !entry.synthetic_platinum && completionTitle(english(entry.displayName)) &&
      completionDescription(english(entry.description), gameTitles));
    if (equivalent.length === 1) return { entry: equivalent[0], rule: "verified-completion" };
    if (equivalent.length > 1) return { entry: null, rule: "", ambiguous: true };
  }
  return { entry: null, rule: "", ambiguous: sameTitle.length > 1 };
}

module.exports = { matchEquivalent, verifiedOptions };
