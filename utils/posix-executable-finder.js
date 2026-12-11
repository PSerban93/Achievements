"use strict";
const path = require("path");
const fs = require("fs").promises;
const { discoverInstallations, matchesInstallation, matchingLutrisInstallations } = require("./posix-game-installations");
const { samePath } = require("./posix-path-identity");
const { prefixForPath } = require("./process-source-match");

async function executableKind(file, platform = process.platform) {
  let handle;
  try {
    const stat = await fs.stat(file);
    if (stat.isDirectory()) return platform === "darwin" && /\.app$/i.test(file) ? "bundle" : "";
    if (!stat.isFile()) return "";
    handle = await fs.open(file, "r");
    const bytes = Buffer.alloc(4); if ((await handle.read(bytes, 0, 4, 0)).bytesRead < 4) return "";
    if (bytes[0] === 0x4d && bytes[1] === 0x5a && /\.exe$/i.test(file)) return await require("./game-executable-finder").pe(file) ? "wine" : "";
    if (!(stat.mode & 0o111) || /\.(?:so(?:\.\d+)*|dylib|dll|a|node)$/i.test(file)) return "";
    if (bytes.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) return platform === "linux" ? "native" : "";
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(bytes.readUInt32BE(0))) return platform === "darwin" ? "native" : "";
    if (bytes[0] === 35 && bytes[1] === 33) return "script";
    return "";
  } catch { return ""; } finally { await handle?.close(); }
}

async function findConfiguredLaunch(config, options) {
  const context = options.context, executable = String(config.executable).trim();
  context?.startSearch();
  const checkpoint = () => { options.signal?.throwIfAborted(); context?.checkpoint(); };
  checkpoint();
  if (!path.isAbsolute(executable) || await executableKind(executable, "linux") !== "wine") {
    context?.finishSearch("error");
    return { status: "error", candidates: [], diagnostics: { reason: "configured-executable-invalid", executable } };
  }
  const launcherDiscovery = [];
  const installations = options.installations || await discoverInstallations({ signal: options.signal, diagnostics: launcherDiscovery });
  checkpoint();
  let records = matchingLutrisInstallations(config, installations, { executable, platform: "linux" });
  // Explicit repair may replace a removed profile, but never a conflicting
  // known prefix or executable. Prefer the saved profile while it still exists.
  if (!records.length && config.lutris_profile) records = matchingLutrisInstallations({ ...config, lutris_profile: "" }, installations, { executable, platform: "linux" });
  const unique = new Map();
  for (const record of records) {
    const candidate = { executable, kind: "wine", source: "lutris-profile", launchContextOnly: true,
      wine_prefix: record.winePrefix || "", lutris_profile: record.launchId };
    unique.set(JSON.stringify([candidate.wine_prefix, candidate.lutris_profile]), candidate);
  }
  const candidates = [...unique.values()], candidate = candidates.length === 1 ? candidates[0] : null;
  const status = candidate ? "found" : candidates.length ? "ambiguous" : "launcher-not-found";
  context?.finishSearch(status);
  return { status, candidate, candidates, diagnostics: { executable,
    lutrisProfiles: installations.filter(row => row.launcher === "lutris").length,
    matchingProfiles: candidates.length, winePrefix: config.wine_prefix || prefixForPath(config.save_path) || "",
    ...(launcherDiscovery.length ? { launcherDiscovery } : {}) } };
}

async function findExecutable(config, options = {}) {
  if (process.platform === "linux" && options.repairExisting && /\.exe$/i.test(String(config.executable || "").trim())) return findConfiguredLaunch(config, options);
  const context = options.context;
  context?.startSearch();
  const checkpoint = () => { options.signal?.throwIfAborted(); context?.checkpoint(); };
  checkpoint();
  const entries = dir => context ? context.entries(dir) : fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const metadata = options.metadata || {};
  const hints = [metadata.relative_executable, config.launch_metadata?.relative_executable,
    ...[config.process_name, metadata.process_name].flat(2)].filter(value => typeof value === "string").flatMap(value => value.split(/[,;\n]/)).map(value => path.win32.basename(value.trim()));
  const clean = value => String(value || "").toLowerCase().replace(/\([^)]*\)|™|®/g, "").replace(/[^\p{L}\p{N}]/gu, "");
  const title = clean(config.displayName || config.name);
  const launcherDiscovery = [];
  const installations = options.installations || await discoverInstallations({ signal: options.signal, diagnostics: launcherDiscovery });
  const records = installations.filter(row => matchesInstallation(config, row) &&
    !(process.platform === "linux" && config.lutris_profile && row.launcher === "lutris" && row.launchId !== config.lutris_profile));
  const inferred = records.length ? [] : matchingLutrisInstallations(config, installations, { allowTitle: true, platform: process.platform });
  checkpoint();
  const explicit = [config.install_path, config.install_root, config.ps3_recomp_install_root, config.ps4_recomp_install_root, config.x360_recomp_install_root, config.pc_port_install_root].filter(value => path.isAbsolute(value || ""));
  const inferredOnly = !options.folder && !explicit.length && !records.length && inferred.length > 0;
  const roots = [...new Set(options.folder ? [options.folder] : explicit.length ? explicit : records.length ? records.map(row => row.installRoot) : inferred.map(row => path.dirname(row.executable)))];
  const rows = [], visited = new Set(); let count = 0, truncated = false;
  async function walk(root, dir = root, depth = 0) {
    checkpoint();
    if (depth > 6) { truncated = true; return; }
    const real = await fs.realpath(dir).catch(() => "");
    if (!real || visited.has(real)) return;
    visited.add(real);
    if (++count > 1500) { truncated = true; return; }
    for (const entry of await entries(dir)) {
      checkpoint();
      if (/^(?:\.git|node_modules|steam_settings|.*_Data|cache|shadercache|assets|content|engine|_?redist|cracks?|_crack|_original files)$/i.test(entry.name)) continue;
      if (/crash(?:report|handler)|unins|setup|benchmark|server|helper|reporter/i.test(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && !/\.app$/i.test(entry.name)) { await walk(root, file, depth + 1); continue; }
      if (!entry.isFile() && !/\.app$/i.test(entry.name)) continue;
      if (inferredOnly && !inferred.some(row => samePath(row.executable, file))) continue;
      const kind = await executableKind(file);
      if (!kind) continue;
      const bundleRuntime = kind === "bundle" ? await require("./macos-bundle").bundleExecutable(file) : "";
      if (kind === "bundle" && !bundleRuntime) continue;
      const name = entry.name, normal = clean(name.replace(/\.(?:exe|app|sh)$/i, ""));
      const hinted = hints.some(hint => hint.toLowerCase() === name.toLowerCase());
      const exact = !!title && title === normal;
      const ownedByAnotherLauncher = !config.lutris_profile && records.some(record => {
        const relative = path.relative(record.installRoot, file);
        return record.launcher && record.launcher !== "lutris" && relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
      });
      const lutris = ownedByAnotherLauncher ? [] : matchingLutrisInstallations(config, installations, { executable: file, platform: process.platform });
      const declared = lutris.length > 0 || records.some(record => record.executable === file);
      const score = declared ? 120 : hinted ? 100 : /Win64-Shipping\.exe$/i.test(name) ? 90 : exact ? 80 : 10;
      const associatedPrefixes = [...new Set(records.filter(record => {
        const relative = path.relative(record.installRoot, file);
        return relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
      }).map(record => record.winePrefix).filter(Boolean))];
      // A native Linux game may still have an old compatdata folder. Do not
      // turn its native process identity into a Wine-only identity by finding it.
      const prefixes = kind === "wine" ? (associatedPrefixes.length ? associatedPrefixes : [config.wine_prefix || prefixForPath(file) || prefixForPath(config.save_path)]) : [""];
      const variants = lutris.length ? lutris.map(record => ({ wine_prefix: kind === "wine" ? record.winePrefix || "" : "", lutris_profile: record.launchId })) : prefixes.map(prefix => ({ wine_prefix: prefix }));
      const seen = new Set();
      for (const variant of variants) {
        const key = JSON.stringify(variant); if (seen.has(key)) continue; seen.add(key);
        rows.push({ executable: file, kind, working_directory: path.dirname(file), process_name: bundleRuntime ? path.basename(bundleRuntime) : kind === "native" || kind === "wine" ? name : "",
          install_root: root, source: lutris.length ? "lutris-profile" : "posix-installation", score, ...variant });
      }
    }
  }
  try { for (const root of roots) await walk(root); }
  catch (error) { if (error.code !== "EXECUTABLE_SEARCH_LIMIT") throw error; truncated = true; }
  if (config.platform === "steam-official" && rows.some(row => row.kind === "native" || row.kind === "bundle")) {
    for (let index = rows.length - 1; index >= 0; index--) if (rows[index].kind === "wine") rows.splice(index, 1);
  }
  rows.sort((a, b) => b.score - a.score);
  const best = rows[0];
  const candidate = !truncated && best && (rows.length === 1 || best.score > rows[1].score) ? best : null;
  const status = truncated ? "incomplete" : candidate ? "found" : rows.length ? "ambiguous" : "not-found";
  context?.finishSearch(status);
  return { status, candidate, candidates: rows, truncated, diagnostics: { ...(context?.diagnostics || { directories: count }),
    ...(launcherDiscovery.length ? { launcherDiscovery } : {}) } };
}
module.exports = { findExecutable, executableKind };
