"use strict";

const fs = require("fs");
const path = require("path");
const { checkAccountReadiness, requiresSteamAccount } = require("./account-readiness");
const HOOKS = ["find_paths.ps1", "write_config.ps1", "modify_joker_json.ps1", "generate_achievement_percentages.ps1", "make_shortcut.ps1"];

function regularFile(root, relative) {
  const parts = relative.replace(/\\/g, "/").replace(/^\.\//, "").split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.includes(":"))) return false;
  let file = root;
  try {
    for (const [index, part] of parts.entries()) {
      file = path.join(file, part);
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink() || (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile() || stat.size === 0)) return false;
    }
    fs.accessSync(file, fs.constants.R_OK);
    return true;
  } catch { return false; }
}

function catalog(folder) {
  const base = path.join(folder, "adapters");
  const stat = fs.lstatSync(base);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Adapter directory is not a regular directory.");
  const entries = fs.readdirSync(base, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  if (entries.length > 256) throw new Error("Too many adapter directories.");
  const adapters = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const relative = path.join("adapters", entry.name), directory = path.join(folder, relative);
    if (!regularFile(directory, "adapter.json")) continue;
    if (fs.statSync(path.join(directory, "adapter.json")).size > 1024 * 1024) throw new Error("Adapter metadata is too large.");
    const meta = JSON.parse(fs.readFileSync(path.join(directory, "adapter.json"), "utf8").replace(/^\uFEFF/, ""));
    if (!/^[a-z0-9_-]+$/i.test(meta.id || "") || typeof meta.name !== "string" || !meta.detect ||
        meta.detect.loader_dll_names != null && !Array.isArray(meta.detect.loader_dll_names) ||
        meta.detect.marker_files != null && !Array.isArray(meta.detect.marker_files)) throw new Error("Invalid adapter metadata.");
    const loaders = meta.detect.loader_dll_names || [], markers = meta.detect.marker_files || [];
    if (loaders.some(name => typeof name !== "string" || !name || /[\\/:*?]/.test(name)) || markers.some(name => typeof name !== "string")) throw new Error("Invalid adapter detection paths.");
    if (adapters.some(adapter => adapter.id === meta.id)) throw new Error("Duplicate adapter identifier.");
    adapters.push({ id: meta.id, name: meta.name, relative, directory, loaders: loaders.map(name => name.toLowerCase()), markers,
      isDefault: meta.detect.is_default === true, assetsGlob: meta.assets_folder_glob });
  }
  if (!adapters.length) throw new Error("No valid adapters are installed.");
  return adapters;
}

function missingFiles(adapter) {
  const missing = HOOKS.filter(file => !regularFile(adapter.directory, file));
  const required = {
    steam_coldclient: ["steamstub_x32.dll", "steamstub_x64.dll"],
    ea_origin_emulator: ["Origin Emulator/anadius32.dll", "Origin Emulator/anadius64.dll", "Origin Unwrapper/origin_unwrapper.py"],
  }[adapter.id] || [];
  for (const file of required) if (!regularFile(adapter.directory, file)) missing.push(file);
  if (adapter.assetsGlob) {
    if (typeof adapter.assetsGlob !== "string" || /[\\/:]/.test(adapter.assetsGlob)) throw new Error("Invalid adapter assets pattern.");
    const pattern = new RegExp("^" + adapter.assetsGlob.split("*").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
    // Every matching pack must be complete: upstream chooses its first match,
    // whose enumeration order must not determine whether setup is safe.
    const packs = fs.readdirSync(adapter.directory, { withFileTypes: true }).filter(entry => entry.isDirectory() && pattern.test(entry.name));
    if (!packs.length) missing.push(adapter.assetsGlob + "/");
    for (const pack of packs) {
      const version = adapter.id === "ubisoft_uplay_r1" ? "r1" : adapter.id === "ubisoft_uplay_r2" ? "r2" : "";
      const files = version ? [`uplay_${version}.ini`, `uplay_${version}_loader.dll`, `uplay_${version}_loader64.dll`,
        `upc_${version}.ini`, `upc_${version}_loader.dll`, `upc_${version}_loader64.dll`,
        ...(version === "r2" ? ["achievements_schema_example.json"] : [])] : [];
      if (!version && !fs.readdirSync(path.join(adapter.directory, pack.name)).some(name => regularFile(adapter.directory, pack.name + "/" + name))) missing.push(pack.name + "/");
      for (const file of files) if (!regularFile(adapter.directory, pack.name + "/" + file)) missing.push(pack.name + "/" + file);
    }
  }
  return missing.map(file => adapter.relative.replace(/\\/g, "/") + "/" + file);
}

async function selectCandidates(adapters, game, signal, installedVersion) {
  const names = new Map(), directories = [game], started = Date.now();
  const loaderNames = new Set(["steam_api.dll", "steam_api64.dll", ...adapters.flatMap(adapter => adapter.loaders)]);
  const gogInfoFiles = [];
  let count = 0;
  while (directories.length) {
    signal?.throwIfAborted();
    if (Date.now() - started > 30000) throw new Error("Adapter detection timed out.");
    const directory = directories.pop();
    for (const entry of await fs.promises.readdir(directory, { withFileTypes: true })) {
      if (++count > 100000) throw new Error("The selected game folder is too large to check safely.");
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (directory === game && ["core", "adapters"].includes(entry.name.toLowerCase())) continue;
        directories.push(path.join(directory, entry.name));
      } else if (entry.isFile()) {
        const name = entry.name.toLowerCase(), file = path.join(directory, entry.name);
        if (loaderNames.has(name)) {
          if (!names.has(name)) names.set(name, []);
          // Detection needs presence only. Keep a bounded sample for diagnostics.
          if (names.get(name).length < 8) names.get(name).push(file);
        }
        if (directory === game && /^goggame-.*\.info$/i.test(entry.name)) gogInfoFiles.push(file);
      }
    }
  }
  const evidence = adapters.map(adapter => ({ adapter: adapter.id, files: [...new Set([
    ...adapter.loaders.flatMap(name => names.get(name) || []),
    ...adapter.markers.filter(name => regularFile(game, name)).map(name => path.resolve(game, name.replace(/\\/g, "/"))),
  ])] })).filter(item => item.files.length);
  let matches = adapters.filter(adapter => evidence.some(item => item.adapter === adapter.id));
  const matchedAdapters = matches.map(adapter => adapter.id);
  let reason = "adapter-match";
  const defaults = adapters.filter(adapter => adapter.isDefault);
  const hasSteam = names.has("steam_api.dll") || names.has("steam_api64.dll");
  // Follow the installed release, not the latest release available online.
  // V6.3 introduced GOG priority and a Steam tie-breaker for multiple hits.
  const version = /^v?(\d+)\.(\d+)(?:\.\d+)?(?:[-+].*)?$/i.exec(installedVersion || "");
  const modernSelection = !!version && (+version[1] > 6 || +version[1] === 6 && +version[2] >= 3);
  if (modernSelection) {
    const gogMatch = matches.find(adapter => adapter.id === "gog_universelan");
    if (gogMatch && gogInfoFiles.length) {
      matches = [gogMatch];
      reason = "gog-install";
    } else if (defaults.length && hasSteam && !gogInfoFiles.length && matches.length &&
        matches.every(adapter => ["gog_universelan", "epic_nemirtingas_epic_emulator"].includes(adapter.id))) {
      matches = [defaults[0]];
      reason = "cross-platform-steam-fallback";
    }
  } else if (matches.length === 1 && defaults.length) {
    const id = matches[0].id;
    const gogInfo = (await fs.promises.readdir(game)).some(name => /^goggame-.*\.info$/i.test(name));
    if (hasSteam && (id === "epic_nemirtingas_epic_emulator" || id === "gog_universelan" && !gogInfo)) {
      matches = [defaults[0]];
      reason = id === "gog_universelan" ? "gog-steam-fallback" : "epic-steam-fallback";
    }
  }
  if (!matches.length && defaults.length === 1) { matches = defaults; reason = "default-adapter"; }
  const ambiguous = matches.length !== 1;
  // Upstream offers every adapter when detection is ambiguous. Check every
  // offered option so a missing pack cannot be selected after Start.
  const candidates = ambiguous ? adapters : matches;
  return { candidates, detection: { gameFolder: game, selectionRules: modernSelection ? "v6.3+" : "legacy", reason: ambiguous ? "manual-choice" : reason, ambiguous,
    matchedAdapters, selectedAdapter: ambiguous ? "" : candidates[0].id,
    offeredAdapters: candidates.map(adapter => adapter.id), evidence,
    steamFiles: ["steam_api.dll", "steam_api64.dll"].flatMap(name => names.get(name) || []),
    gogInfoFiles: gogInfoFiles.slice(0, 8), entriesScanned: count, durationMs: Date.now() - started } };
}

async function inspectAdapterReadiness(folder, gameFolder, signal, account, installedVersion) {
  signal?.throwIfAborted();
  const adapters = catalog(folder);
  if (!regularFile(folder, "core/common/select_adapter.ps1")) throw new Error("Adapter selection script is missing.");
  let selected = adapters, detection = null;
  if (gameFolder) {
    const game = await fs.promises.realpath(gameFolder);
    if (!(await fs.promises.stat(game)).isDirectory()) throw new Error("Select a game directory.");
    ({ candidates: selected, detection } = await selectCandidates(adapters, game, signal, installedVersion));
  }
  const checks = adapters.map(adapter => {
    let missing = [], error = "";
    try { missing = missingFiles(adapter); } catch (failure) { error = failure.message; }
    const accountRequired = requiresSteamAccount(adapter.id);
    return { id: adapter.id, name: adapter.name, missing, error, accountRequired,
      ready: !error && missing.length === 0 && (!accountRequired || account.ready),
      selected: !!detection && !detection.ambiguous && selected.includes(adapter) };
  });
  const relevant = checks.filter(adapter => selected.some(item => item.id === adapter.id));
  const missing = relevant.flatMap(adapter => adapter.missing);
  const ready = relevant.every(adapter => adapter.ready);
  const error = relevant.find(adapter => adapter.error)?.error || "";
  return { ready, status: error ? "failed" : missing.length ? "missing" : ready ? "ready" : "account-required", error,
    scope: gameFolder ? "game" : "all",
    ambiguous: detection?.ambiguous === true, detection,
    account: { ...account, required: !!gameFolder && relevant.some(adapter => adapter.accountRequired) },
    adapters: relevant, availableAdapters: checks, missing };
}

async function checkAdapterReadiness(folder, gameFolder, signal, options = {}) {
  const account = await checkAccountReadiness({ ...options, gameFolder, signal });
  try { return await inspectAdapterReadiness(folder, gameFolder, signal, account, options.installedVersion); }
  catch (error) {
    if (signal?.aborted || error.name === "AbortError") throw error;
    return { ready: false, status: "failed", adapters: [], missing: [], error: error.message, account: { ...account, required: null } };
  }
}

module.exports = { checkAdapterReadiness };
