"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PlatformSettingsPolicy = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const presetKeys = ["preset", "rarePreset", "platinumPreset", "playtimePreset", "xeniaPreset", "x360recompPreset", "ps3recompPreset", "ps4recompPreset", "rpcs3Preset", "shadps4Preset", "kytyps5Preset"];
  const capability = (host, name) => host?.[name] ?? (!host?.platform || host.platform === "win32");
  function presetSupported(value, host) {
    const name = String(value || "").trim().toLowerCase();
    if (["linux automatic", "steam decky", "system notifications"].includes(name)) return host?.platform === "linux";
    if (name === "native windows") return capability(host, "nativeWindowsNotifications");
    if (name === "game bar notifications") return capability(host, "gameBar");
    return true;
  }
  function progressMethod(value, host) {
    if (["auto","decky","system"].includes(value) && host?.platform !== "linux") return "animated";
    if (value === "native" && !capability(host, "nativeWindowsNotifications") || value === "gamebar" && !capability(host, "gameBar")) return "animated";
    return value;
  }
  function effectivePreferences(prefs, host) {
    const result = { ...prefs };
    for (const key of presetKeys) if (!presetSupported(result[key], host)) result[key] = "default";
    if (result.progressNotificationMethod) result.progressNotificationMethod = progressMethod(result.progressNotificationMethod, host);
    return result;
  }
  function unavailablePreferenceKeys(host) {
    const keys = [];
    if (!capability(host, "nativeRecorder")) keys.push("recordBackend", "recordFps", "recordDurationSeconds", "disableAchievementRecords");
    if (host?.platform === "linux") keys.push("recordBackend", "recordFps", "recordDurationSeconds", "disableAchievementRecords");
    if (host?.platform === "darwin") keys.push("recordBackend", "recordFps", "recordDurationSeconds", "disableAchievementRecords");
    if (host?.platform === "darwin") keys.push("startWithWindows");
    if (!capability(host, "externalReplay")) keys.push("recordReplayBeforeSeconds", "recordReplayAfterSeconds", "recordReplayMonitorSignature");
    if (!capability(host, "hdrCapture")) keys.push("enableHdrScreenshots", "enableHdrRecords");
    if (!capability(host, "processEventWatcher")) keys.push("disableProcessNameWatcher");
    if (!capability(host, "lumaPlayWatcher")) keys.push("lumaPlayWatcherEnabled");
    if (!capability(host, "hookOverlayShortcuts")) keys.push("forceGlobalOverlayShortcuts");
    if (!capability(host, "controllerBackendSelection")) keys.push("overlayControllerBackend");
    return keys;
  }
  function filterPatch(patch, host) {
    const result = { ...patch };
    for (const key of unavailablePreferenceKeys(host)) delete result[key];
    return result;
  }
  // A Settings snapshot must not save the displayed fallback over an unavailable
  // Windows choice. Explicit preset changes are saved by their change handlers
  // before Settings refreshes the persisted base and collects its snapshot.
  function preservePreferences(snapshot, base, host) {
    const result = filterPatch(snapshot, host);
    for (const key of presetKeys) {
      if (!presetSupported(base[key], host)) result[key] = base[key];
      else if (key !== "preset" && !base[key] && !presetSupported(base.preset, host)) {
        if (Object.prototype.hasOwnProperty.call(base, key)) result[key] = base[key];
        else delete result[key];
      }
    }
    if (progressMethod(base.progressNotificationMethod, host) !== base.progressNotificationMethod) result.progressNotificationMethod = base.progressNotificationMethod;
    return result;
  }
  return { presetKeys, capability, presetSupported, progressMethod, effectivePreferences, unavailablePreferenceKeys, filterPatch, preservePreferences };
});
