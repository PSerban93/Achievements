"use strict";
const path = require("path");

function nativeOptions(options) {
  const explicit = options.filter(option => /\b(?:macos|mac os|osx|os x|darwin|mac)\b/i.test(option.operatingSystem || ""));
  const native = explicit.length ? explicit : options.filter(option => !option.operatingSystem && /\.app(?:\/|$)/i.test(option.executable));
  if (!native.length) return null; // Preserve the existing Wine/Windows fallback.
  const standard = native.filter(option => !/dlc/i.test(option.launchType || ""));
  return standard.length ? standard : native;
}
function processName(executable) {
  const name = path.win32.basename(String(executable || "").replace(/\//g, "\\"));
  // A bundle's visible name is not CFBundleExecutable. Resolve that from the
  // installed Info.plist rather than inventing an executable name here.
  return /\.app$/i.test(name) ? "" : name;
}
module.exports = { nativeOptions, processName };
