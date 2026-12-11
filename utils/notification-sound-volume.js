"use strict";

(function expose(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.NotificationSoundVolume = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const profiles = Object.freeze([
    "main", "rare", "platinum", "xenia", "x360recomp", "ps3recomp",
    "ps4recomp", "rpcs3", "shadps4", "kytyps5",
  ]);
  function normalize(value, fallback = 100) {
    if (value == null || value === "" || typeof value === "boolean") return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.min(200, Math.round(number))) : fallback;
  }
  function preferenceKey(profile) {
    return `${profiles.includes(profile) ? profile : "main"}SoundVolume`;
  }
  function read(profile, prefs = {}) {
    return normalize(prefs[preferenceKey(profile)], normalize(prefs.soundVolume));
  }
  function fromSelect(id) {
    return profiles.find(profile => id === `settings-${profile === "main" ? "sound" : `${profile}Sound`}Select`) || "main";
  }
  return { profiles, normalize, preferenceKey, read, fromSelect };
});
