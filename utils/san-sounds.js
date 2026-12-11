"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SanSounds = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const profiles = Object.freeze(["main", "rare", "platinum", "xenia", "x360recomp", "ps3recomp", "ps4recomp", "rpcs3", "shadps4", "kytyps5"]);
  const soundKey = profile => profile === "main" ? "sanSound" : `${profile}SanSound`;
  const presetKey = profile => profile === "main" ? "sanPreset" : `${profile}SanPreset`;
  const regularKey = profile => profile === "main" ? "sound" : `${profile}Sound`;
  function parse(value) {
    if (typeof value !== "string") return null;
    const match = /^san:([a-f0-9]{16}):([A-Za-z0-9_-]+)$/.exec(value);
    if (!match) return null;
    try {
      const bytes = match[2].replace(/-/g, "+").replace(/_/g, "/");
      const entry = (typeof Buffer !== "undefined" ? Buffer.from(bytes, "base64").toString("utf8")
        : new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(bytes), c => c.charCodeAt(0)))).replace(/\\/g, "/");
      if (!entry || /[\x00-\x1f:]/.test(entry) || entry.startsWith("/") || entry.split("/").some(p => !p || p === ".." || p === ".")) return null;
      return { preset: match[1], entry };
    } catch { return null; }
  }
  function same(a, b) {
    const x = parse(a), y = parse(b);
    return !!x && !!y && x.preset === y.preset && x.entry === y.entry;
  }
  function select(value, preset, available) {
    const parsed = parse(value);
    if (!preset || parsed?.preset !== preset) return "";
    if (!available) return value;
    return available.find(sound => same(sound.value, value))?.value || "";
  }
  function normalizePatch(patch, current = {}) {
    const next = { ...patch };
    for (const profile of profiles) {
      const pk = presetKey(profile), sk = soundKey(profile);
      if (!(pk in next) && !(sk in next)) continue;
      next[sk] = select(sk in next ? next[sk] : current[sk], pk in next ? next[pk] : current[pk]);
    }
    return next;
  }
  return { profiles, soundKey, presetKey, regularKey, parse, same, select, normalizePatch };
});
