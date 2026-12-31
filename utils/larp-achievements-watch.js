"use strict";
const fs = require("fs"), path = require("path"), chokidar = require("chokidar");
const state = require("./larp-achievements");
const launcher = require("./larp-launcher-contexts");

function watchConfig(config, callbacks = {}) {
  if (!state.isConfig(config)) throw new Error("Invalid Larp watch configuration");
  const target = state.progressPath(config), directory = path.dirname(target);
  const native = require("./larp-native-achievements").native(config);
  const targets = native && !require("./larp-native-achievements").wingvin(config) ? [target, path.join(directory, "achievements.txt")] : [target];
  let closed = false, closing = false, operation = Promise.resolve(), closePromise, contextTimer;
  let known = callbacks.getCached?.() || {};
  config.__pcPortsClosed = false;
  const initial = state.loadConfigSnapshot(config, known);
  let needsBaseline = !initial.valid && !initial.missing;
  const seed = snapshot => { known = snapshot; callbacks.onSeed?.(snapshot); };
  if (initial.valid) seed(initial.snapshot);
  // Establish the comparison state now, even when the file does not exist.
  // Its first later appearance is a live update, not a historical import.
  // Keep cached unlocks if a previously known source is temporarily absent.
  else if (initial.missing) seed(known);
  else callbacks.onError?.(initial.error);
  let anchor = directory;
  while (!fs.existsSync(anchor) && path.dirname(anchor) !== anchor) anchor = path.dirname(anchor);
  const watcher = chokidar.watch(anchor, {
    ignoreInitial: true, ignorePermissionErrors: true, followSymlinks: false,
    depth: path.relative(anchor, directory).split(path.sep).filter(Boolean).length + 1,
    ignored: candidate => !targets.some(file => state.inside(candidate, file)),
    awaitWriteFinish: { stabilityThreshold: 350, pollInterval: 75 },
  });
  const hit = (file, flush = false) => {
    if (closed || closing && !flush || !targets.some(target => state.samePath(file, target))) return;
    operation = operation.then(async () => {
      if (closed || config.__configRenaming) return;
      const parsed = state.loadConfigSnapshot(config, known);
      if (!parsed.valid) { if (!parsed.missing) callbacks.onError?.(parsed.error); return; }
      if (needsBaseline) {
        needsBaseline = false;
        seed(parsed.snapshot); return;
      }
      if (parsed.historicalIds?.length) {
        const history = { ...known };
        for (const id of parsed.historicalIds) history[id] = parsed.snapshot[id];
        seed(history);
      }
      if (JSON.stringify(parsed.snapshot) === JSON.stringify(known)) return;
      await callbacks.onEvent?.(target, parsed.snapshot); known = parsed.snapshot;
    }).catch(error => callbacks.onError?.(error.message));
  };
  watcher.on("add", hit).on("change", hit).on("unlink", hit).on("error", error => callbacks.onError?.(error.message));
  const contextFiles = (config.pc_port_identity_files || []).filter(file => typeof file === "string" && path.isAbsolute(file));
  const launcherConfigs = new Map(contextFiles
    .map(file => [file, JSON.stringify(launcher.identityFileState(file))]));
  const contexts = callbacks.onSourceChanged && contextFiles.length ? chokidar.watch(contextFiles, {
    ignoreInitial: true, followSymlinks: false, depth: 1, awaitWriteFinish: { stabilityThreshold: 350, pollInterval: 75 },
  }) : null;
  const contextChanged = file => {
    clearTimeout(contextTimer);
    contextTimer = setTimeout(() => {
      if (closing || closed) return;
      let changed = false;
      for (const [file, previous] of launcherConfigs) {
        const next = JSON.stringify(launcher.identityFileState(file));
        if (next !== previous) { launcherConfigs.set(file, next); changed = true; }
      }
      if (changed) callbacks.onSourceChanged?.();
    }, 500);
  };
  contexts?.on("add", contextChanged).on("change", contextChanged).on("unlink", contextChanged)
    .on("error", error => callbacks.onError?.(error.message));
  // unlink is not a reset: the mod saves progress.tmp then renames it over the
  // source. Missing/invalid reads always preserve known progress and timestamps.
  let resolveReady;
  const readyPromise = new Promise(resolve => {
    resolveReady = resolve;
    watcher.once("ready", () => { hit(target); resolve(true); });
    watcher.once("error", () => resolve(false));
  });
  return { appid: config.appid, meta: config, readyPromise, close: () => {
    if (closePromise) return closePromise;
    closing = true; clearTimeout(contextTimer); resolveReady(false);
    closePromise = (async () => { await Promise.all([watcher.close(), contexts?.close()]); hit(target, true); await operation; closed = true; config.__pcPortsClosed = true; })();
    return closePromise;
  } };
}
module.exports = { watchConfig };
