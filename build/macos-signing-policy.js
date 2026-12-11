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

function prepareMacosSigningEnvironment(env = process.env, packaged = true) {
  // Missing GitHub secrets become empty environment variables. Builder treats
  // CSC_LINK="" as a certificate path resolving to the working directory.
  const credentials = ["CSC_LINK", "CSC_NAME", "CSC_KEY_PASSWORD", "CSC_INSTALLER_LINK", "CSC_INSTALLER_KEY_PASSWORD",
    "APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID", "APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER",
    "APPLE_KEYCHAIN", "APPLE_KEYCHAIN_PROFILE"];
  const normalized = { ...env };
  for (const key of credentials) {
    if (!key.includes("PASSWORD") && typeof normalized[key] === "string" && !normalized[key].trim()) delete normalized[key];
  }
  const policy = macosSigningPolicy(normalized, packaged);
  if (policy.mode === "adhoc") {
    for (const key of credentials) delete normalized[key];
    normalized.CSC_IDENTITY_AUTO_DISCOVERY = "false";
  }
  // Validate before applying changes; an invalid Developer ID setup must fail.
  for (const key of credentials) {
    if (normalized[key] === undefined) delete env[key];
    else env[key] = normalized[key];
  }
  if (policy.mode === "adhoc") env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
  return policy;
}
module.exports = { macosSigningPolicy, prepareMacosSigningEnvironment };
