"use strict";

// The config platform is a UI group. Providers still own their state format,
// schema directory and cache namespace; grouping must not move any of them.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ConfigPlatformGroups = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const groups = Object.freeze({
    markerpatch: "pcports",
    madnesspatch: "pcports",
    "xlive-steamworks": "xlivelessness",
  });
  const clean = value => String(value || "").trim().toLowerCase();
  const groupPlatform = value => Object.hasOwn(groups, clean(value)) ? groups[clean(value)] : clean(value);
  function integrationPlatform(config, fallback = "") {
    if (!config || typeof config !== "object") return clean(fallback);
    const platform = clean(config.platform || fallback);
    const provider = clean(config.achievement_source?.provider || config.achievement_provider);
    if (Object.hasOwn(groups, provider) || provider === "xlivelessness") return provider;
    const schemaProvider = /(?:^|[\\/])schema[\\/](markerpatch|madnesspatch|xlive-steamworks)[\\/]/i
      .exec(String(config.config_path || ""))?.[1]?.toLowerCase();
    // Older/manual Steam-labelled configs can already point to the bridge.
    // Its Steam AppID or an arbitrary achievements.bin alone is not evidence.
    const bridgeSource = typeof config.xls_config_path === "string" && config.xls_config_path.trim() ||
      schemaProvider === "xlive-steamworks" ||
      /^[0-9a-f]{8}$/i.test(String(config.xls_title_id || "")) &&
        Array.isArray(config.xls_storage_roots) && config.xls_storage_roots.some(value => typeof value === "string" && value.trim());
    if ((platform === "steam" || !platform) && bridgeSource) return "xlive-steamworks";
    // Other platform fields are interpreted only within their own group.
    if (!["pcports", "xlivelessness", ...Object.keys(groups)].includes(platform)) return platform;
    if (groupPlatform(platform) === "pcports") {
      if (provider === "markerpatch" || config.markerpatch_state_file || config.markerpatch_game_path || schemaProvider === "markerpatch") return "markerpatch";
      if (provider === "madnesspatch" || config.madnesspatch_checkpoint_root || config.madnesspatch_game_path || schemaProvider === "madnesspatch") return "madnesspatch";
    } else if (provider === "xlive-steamworks" || config.xls_config_path || config.xls_title_id || schemaProvider === "xlive-steamworks") return "xlive-steamworks";
    return platform;
  }
  const isGroupedIntegration = config => Object.hasOwn(groups, integrationPlatform(config));
  const isPcPortConfig = config => integrationPlatform(config) === "pcports";
  return { groupPlatform, integrationPlatform, isGroupedIntegration, isPcPortConfig };
});
