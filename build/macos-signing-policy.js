"use strict";

function macosSigningPolicy(env = process.env, packaged = true) {
  const mode = env.ACHIEVEMENTS_MACOS_SIGNING || (env.CSC_LINK || env.CSC_NAME ? "developer-id" : "adhoc");
  if (!["adhoc", "developer-id"].includes(mode)) throw Error("Invalid ACHIEVEMENTS_MACOS_SIGNING mode");
  if (mode === "adhoc") return { mode, signed: false, updates: false,
    config: { forceCodeSigning: false, extraMetadata: { appUpdatesEnabled: false },
      mac: { identity: "-", hardenedRuntime: false, notarize: false } } };
  if (!env.CSC_LINK && !env.CSC_NAME) throw Error("Developer ID builds require CSC_LINK or CSC_NAME");
  if (packaged && !(
    env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID ||
    env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER ||
    env.APPLE_KEYCHAIN && env.APPLE_KEYCHAIN_PROFILE
  )) throw Error("Developer ID distribution builds require Apple notarization credentials");
  return { mode, signed: true, updates: true, config: { forceCodeSigning: true,
    mac: { hardenedRuntime: true, notarize: packaged } } };
}
module.exports = { macosSigningPolicy };
