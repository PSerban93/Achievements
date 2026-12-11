"use strict";
const path = require("path");
const { samePath } = require("./posix-path-identity");

function prefixForPath(file) {
  const raw = String(file || "");
  const index = raw.search(/[\\/]drive_c(?:[\\/]|$)/i);
  return index >= 0 ? path.resolve(raw.slice(0, index)) : "";
}
function matchesProcessSource(config, processInfo, platform = process.platform) {
  if (config?.recomp_launcher_selector && ["x360recomp", "ps3recomp", "ps4recomp"].includes(config.platform) &&
      !require("./recomp-launcher-installation").matchesSelector(processInfo?.cmd || processInfo?.command || "", config.recomp_launcher_selector)) return false;
  if (config?.pc_port_game === "larp-achievements") return require("./larp-achievements").matchesProcess(config, processInfo);
  if (platform === "win32") return true;
  // Native Linux executables may use saves inside an old Wine prefix. The
  // save location must not turn their native process into a Wine-only match.
  const nativeExecutable = platform === "linux" && config?.executable && !/\.(?:exe|bat|cmd|ps1|sh|lnk)$/i.test(config.executable);
  const expected = config?.wine_prefix || (nativeExecutable ? "" : prefixForPath(config?.save_path) || prefixForPath(config?.executable));
  if (expected && (!processInfo?.winePrefix || !samePath(expected, processInfo.winePrefix))) return false;
  if (config?.executable && processInfo?.path && !/\.(?:exe|bat|cmd|ps1|sh|lnk)$/i.test(config.executable)) {
    const executable = path.resolve(config.executable), actual = path.resolve(processInfo.path);
    if (/\.app$/i.test(executable)) {
      if (!actual.startsWith(executable + path.sep)) return false;
    } else if (executable !== actual) return false;
  }
  // Steam's app identity is useful for native and Proton games, but a numeric
  // AppID from another store must never be compared against it.
  if (/^steam(?:-official)?$/.test(config?.platform || "") && processInfo?.steamAppId && /^\d+$/.test(String(config.appid))) {
    return String(config.appid) === processInfo.steamAppId;
  }
  return true;
}
module.exports = { prefixForPath, matchesProcessSource };
