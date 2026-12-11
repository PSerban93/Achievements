"use strict";
const path = require("path");
const { normalizeProcessNameList, normalizeProcessNameValue } = require("./process-name-utils");
let installations, installationsAt = 0;
function discoverCached(options) {
  if (!installations || Date.now() - installationsAt > 30000) {
    installationsAt = Date.now();
    installations = require("./posix-game-installations").discoverInstallations(options).catch(error => {
      installations = null; throw error;
    });
  }
  return installations;
}

async function repair(config, { platform = process.platform, allowDiscovery = true,
  discover = discoverCached,
  find = (config, options) => require("./posix-executable-finder").findExecutable(config, options),
  bundle = file => require("./macos-bundle").bundleExecutable(file, { platform }),
  kind = file => require("./posix-executable-finder").executableKind(file, platform),
} = {}) {
  if (platform !== "darwin" || !config || typeof config !== "object") return false;
  if (config.wine_runner && config.wine_prefix) return false;
  const before = JSON.stringify(config);
  let executable = String(config.executable || "").trim(), candidate;
  // An explicitly selected Windows executable remains a Wine configuration.
  if (/\.(?:exe|bat|cmd|ps1|lnk|sh)$/i.test(executable)) return false;
  const names = normalizeProcessNameList(config.process_name);
  if (!executable && allowDiscovery && (!names.length || names.every(name => /\.(?:exe|app)$/i.test(name)))) {
    const { matchesInstallation } = require("./posix-game-installations");
    const records = (await discover({ platform })).filter(row => matchesInstallation(config, row));
    if (records.length !== 1) return false;
    const result = await find(config, { folder: records[0].installRoot, installations: records,
      metadata: config.launch_metadata || {}, signal: AbortSignal.timeout(10000) });
    candidate = result.status === "found" && result.candidate;
    if (!candidate || !["native", "bundle"].includes(candidate.kind)) return false;
    executable = candidate.executable;
  }
  if (!path.isAbsolute(executable)) return false;
  const runtime = /\.app$/i.test(executable) ? await bundle(executable) :
    await kind(executable) === "native" ? executable : "";
  if (!runtime) return false;
  const runtimeName = path.basename(runtime);
  if (/^(?:wine(?:64)?|wineserver|steam|open|bash|zsh|sh|env|python\d*)$/i.test(runtimeName)) return false;
  config.process_name = normalizeProcessNameValue([
    ...names.filter(name => !/\.(?:exe|app)$/i.test(name)), runtimeName,
  ]);
  if (!config.executable && candidate) {
    config.executable = candidate.executable;
    if (!config.working_directory && candidate.working_directory) config.working_directory = candidate.working_directory;
  }
  // A verified native executable must not retain a stale Proton/Wine filter.
  delete config.wine_prefix;
  return JSON.stringify(config) !== before;
}
module.exports = { repair };
