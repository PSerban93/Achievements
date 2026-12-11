"use strict";
const { createHash } = require("crypto");
const appId = value => /^[1-9]\d{0,9}$/.test(String(value || "")) ? String(value) : "";
function descriptor(group) {
  // Named source sections do not need a purchasable DLC AppID. Keep updates
  // and numbered trophy sets too; only the base/aggregate list stays ordinary.
  if (/^(?:base|main) game$|^(?:all|other) achievements$/i.test(group.title)) return null;
  return group.dlcAppId ? { key: `dlc:${group.dlcAppId}`, title: group.title, type: "dlc", dlcAppId: group.dlcAppId }
    : { key: `game:${createHash("sha256").update(group.title.normalize("NFC").toLowerCase()).digest("hex").slice(0, 24)}`,
      title: group.title, type: "game-group" };
}
function normalizeResponse(response) {
  if (!response || !Array.isArray(response.groups) || response.groups.length > 500 ||
      (response.groups.length && !["dlc", "dlcandupdate", "game"].includes(response.groupBy))) throw new Error("invalid-response");
  let names = 0;
  const groups = response.groups.map(group => {
    const title = group?.dlcAppName || group?.name;
    if (!group || typeof title !== "string" || !title.trim() || title.length > 1000 || !Array.isArray(group.achievementApiNames) ||
        group.achievementApiNames.some(name => typeof name !== "string" || !name || name.length > 512) ||
        (group.dlcAppId != null && Number(group.dlcAppId) !== 0 && !appId(group.dlcAppId))) throw new Error("invalid-response");
    names += group.achievementApiNames.length;
    return { title: title.trim(), dlcAppId: appId(group.dlcAppId), apiNames: [...new Set(group.achievementApiNames)],
      ...(!appId(group.dlcAppId) || response.groupBy === "game" ? { type: "game-group" } : {}) };
  });
  if (names > 50000) throw new Error("invalid-response");
  return groups;
}
module.exports = { normalizeResponse, descriptor };
