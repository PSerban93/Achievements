"use strict";

const fs = require("fs").promises;
const path = require("path");
const { hasProcessNameValue, normalizeProcessNameValue } = require("./process-name-utils");
const { gameProcessName } = require("./game-launch-process");

async function findConfiguredExecutable(config, options = {}) {
  const platform = options.platform || process.platform, context = options.context;
  const executable = String(config.executable || "").trim();
  context?.startSearch();
  const checkpoint = () => { options.signal?.throwIfAborted(); context?.checkpoint(); };
  const invalid = () => {
    context?.finishSearch("error");
    return { status: "error", candidates: [], diagnostics: { reason: "configured-executable-invalid", executable } };
  };
  checkpoint();
  if (!path.isAbsolute(executable)) return invalid();
  const stat = await fs.stat(executable).catch(() => null);
  if (!stat) return invalid();
  const candidate = { executable, source: "configured-executable", launchContextOnly: true };
  if (platform === "win32") {
    if (!stat.isFile()) return invalid();
    if (/\.exe$/i.test(executable)) {
      if (!await require("./game-executable-finder").pe(executable)) return invalid();
      candidate.kind = "windows";
      // Preserve existing/custom processes, and never track a shared launcher.
      if (!hasProcessNameValue(config.process_name, { splitString: true })) {
        const name = gameProcessName(executable);
        if (name) candidate.process_name = name;
      }
    } else if (/\.(?:bat|cmd|ps1|lnk)$/i.test(executable)) candidate.kind = "script";
    else return invalid();
  } else if (platform === "darwin") {
    candidate.kind = await require("./posix-executable-finder").executableKind(executable, platform);
    if (!["bundle", "native", "script", "wine"].includes(candidate.kind)) return invalid();
    if (["bundle", "native"].includes(candidate.kind)) {
      if (candidate.kind === "bundle") {
        const runtime = await require("./macos-bundle").bundleExecutable(executable, { platform });
        if (!runtime || !["native", "script"].includes(await require("./posix-executable-finder").executableKind(runtime, platform))) return invalid();
      }
      const repaired = { ...config };
      repaired.process_name = normalizeProcessNameValue(config.process_name, { splitString: true });
      await require("./macos-process-identity").repair(repaired, { platform, allowDiscovery: false });
      if (JSON.stringify(repaired.process_name) !== JSON.stringify(config.process_name)) {
        candidate.process_name = repaired.process_name;
        candidate.replaceProcessName = true;
      }
      if (config.wine_prefix && !Object.hasOwn(repaired, "wine_prefix")) candidate.clearWinePrefix = true;
    } else if (candidate.kind === "wine" && !hasProcessNameValue(config.process_name, { splitString: true })) {
      const name = gameProcessName(executable);
      if (name) candidate.process_name = name;
    }
  } else return invalid();
  if (!String(config.working_directory || "").trim()) candidate.working_directory = path.dirname(executable);
  checkpoint();
  const changed = candidate.process_name !== undefined || candidate.working_directory !== undefined || candidate.clearWinePrefix;
  const status = changed ? "found" : "verified";
  context?.finishSearch(status);
  return { status, candidate: changed ? candidate : null, candidates: changed ? [candidate] : [], diagnostics: { executable, configuredOnly: true } };
}

module.exports = { findConfiguredExecutable };
