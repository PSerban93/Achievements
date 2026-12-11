"use strict";
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./config-platform-groups"));
  else root.ArtworkUpdate = factory(root.ConfigPlatformGroups);
})(typeof globalThis !== "undefined" ? globalThis : this, groups => {
  function type(payload) {
    if (["cover", "header", "hero"].includes(payload?.artworkType)) return payload.artworkType;
    return payload?.variant === "hero" ? "hero" : payload?.variant === "landscape" ? "header" : "cover";
  }
  function matches(config, payload) {
    if (!config) return false;
    const name = payload?.configName || payload?.name;
    const id = typeof payload === "string" ? payload : payload?.appid;
    if (!name && !id) return false;
    if (name && config.name !== name) return false;
    if (id && String(config.appid || config.appId || config.steamAppId || "") !== String(id)) return false;
    if (payload?.imagePlatform && config.imagePlatform) return payload.imagePlatform === config.imagePlatform;
    return !payload?.platform || groups.groupPlatform(config.platform) === groups.groupPlatform(payload.platform);
  }
  function metadataPatch(config, payload) {
    if (!matches(config, payload) || !payload?.image || typeof payload.image.path !== "string") return null;
    const kind = type(payload), image = payload.image;
    if (kind === "hero") return null;
    if (kind === "header") {
      if (config.custom_header_path) return null;
      return { headerImagePath: image.path, headerImageMtime: Number(image.mtimeMs) || 0 };
    }
    const customChange = Object.hasOwn(payload, "custom") && !!payload.configName;
    if (config.custom_cover_path && !customChange) return null;
    return { portraitImagePath: image.path, portraitImageMtime: Number(image.mtimeMs) || 0,
      ...(customChange ? { custom_cover_path: payload.custom ? image.path : "" } : {}) };
  }
  return { type, matches, metadataPatch };
});
