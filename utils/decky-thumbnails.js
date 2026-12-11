"use strict";
const fs = require("fs");
function createThumbnails({ nativeImage }) {
  const cache = new Map();
  return function thumbnail(file) {
    if (!file || typeof file !== "string") return "";
    try {
      const info = fs.statSync(file);
      if (!info.isFile() || info.size > 8 * 1024 * 1024) return "";
      const signature = `${info.size}:${info.mtimeMs}`, previous = cache.get(file);
      if (previous?.signature === signature) { cache.delete(file); cache.set(file, previous); return previous.value; }
      const image = nativeImage.createFromPath(file);
      const value = image.isEmpty() ? "" : image.resize({ width:48, height:48, quality:"good" }).toDataURL();
      cache.set(file, { signature, value: value.length <= 24 * 1024 ? value : "" });
      while (cache.size > 256) cache.delete(cache.keys().next().value);
      return cache.get(file).value;
    } catch { return ""; }
  };
}
function uiLabels(t) {
  const custom = {app:"Open application",overlay:"Show overlay",previous:"Previous",next:"Next",loading:"Loading…",disconnected:"Achievements is disconnected"};
  const result = Object.fromEntries(Object.entries(custom).map(([key,fallback]) => [key,t(`platform.decky.${key}`,{},fallback)]));
  for (const [key,id,fallback] of [["refresh","settings.changelogs.refresh","Refresh"],["search","aria.achievementsSearchToggle","Search achievements"],["all","achievements.statusFilterAll","All"],["locked","overlay.statusLocked","Locked"],["unlocked","overlay.statusUnlocked","Unlocked"],["pinned","achievementPins.pinned","Pinned"],["pin","achievementPins.pin","Pin"],["unpin","achievementPins.unpin","Unpin"],["empty","overlay.noFilterResults","No achievements match the selected filter."],["noConfig","overlayEmptyMessage","Select a game configuration to view achievements"]]) result[key]=t(id,{count:1},fallback);
  return result;
}
module.exports = { createThumbnails, uiLabels };
