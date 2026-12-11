"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const settings = require("./automatic-backup-settings");
const { readJsonWithBackupSync, writeJsonAtomicSync } = require("./atomic-json-store");
const { PROFILE_BACKUP_FILES } = require("./profile-backup");
const fail = code => Object.assign(new Error(code), { code });
const same = (left, right) => process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
const inside = (parent, child) => { const relative = path.relative(parent, child); return !relative || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
async function destinationIdentity(directory, userDataDir) {
  if (!directory || !path.isAbsolute(directory)) throw fail("destination");
  const [real, profile] = await Promise.all([fs.promises.realpath(directory), fs.promises.realpath(userDataDir)]);
  if (inside(profile, real)) throw fail("inside-profile");
  const stat = await fs.promises.stat(real, { bigint: true });
  if (!stat.isDirectory()) throw fail("destination");
  await fs.promises.access(real, fs.constants.W_OK);
  return { real, dev: String(stat.dev), ino: String(stat.ino) };
}
function createAutomaticBackup({ userDataDir, appVersion, runWorker, prepare = async () => {}, busy = () => "", now = Date.now, logger = {}, stateFile = path.join(userDataDir, "automatic-backup-state.json") }) {
  const loaded = readJsonWithBackupSync(stateFile, { fallback: {} }).value || {};
  let state = { owner: /^[a-f0-9-]{36}$/.test(loaded.owner || "") ? loaded.owner : crypto.randomUUID(),
    destination: typeof loaded.destination?.real === "string" && typeof loaded.destination.dev === "string" && typeof loaded.destination.ino === "string" ? loaded.destination : null,
    scheduleKey: loaded.scheduleKey || "", completedSlot: Number(loaded.completedSlot) || 0,
    lastSuccess: loaded.lastSuccess || null, archives: Array.isArray(loaded.archives) ? loaded.archives.filter(item => item && typeof item.directory === "string" && typeof item.file === "string" && typeof item.runId === "string").slice(-2000) : [],
    inFlight: loaded.inFlight || null, retry: loaded.retry || null };
  let config = settings.normalize(), timer = null, running = false, external = false, stopped = false, configured = false;
  let phase = state.retry?.attempts ? "failed" : "idle", reason = "", error = String(state.retry?.error || ""), retentionError = "", progress = 0;
  let retryAt = Number(state.retry?.at) || 0, attempts = Number(state.retry?.attempts) || 0, retrySlot = Number(state.retry?.slot) || 0;
  const save = next => { writeJsonAtomicSync(stateFile, next, { backup: true }); state = next; };
  const log = (event, data) => logger.info?.(`automatic-backup:${event}`, data);
  async function confirmed() {
    try {
      const current = await destinationIdentity(config.directory, userDataDir), previous = state.destination;
      if (!previous || !same(current.real, previous.real) || current.dev !== previous.dev || current.ino !== previous.ino) return false;
      return current;
    } catch { return false; }
  }
  async function managedDirectory(identity) {
    const dir = path.join(identity.real, `Achievements-Automatic-Backups-${state.owner}`);
    try { await fs.promises.mkdir(dir); } catch (error) { if (error.code !== "EEXIST") throw error; }
    const stat = await fs.promises.lstat(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory() || !same(await fs.promises.realpath(dir), dir)) throw fail("destination");
    return dir;
  }
  async function availableArchiveName(dir) {
    // Keep names readable in local time. Advancing the timestamp also avoids
    // overwriting an existing archive if the clock repeats or two runs share a millisecond.
    let timestamp = now();
    for (;;) {
      const date = new Date(timestamp), pad = (value, length = 2) => String(value).padStart(length, "0");
      const file = `Achievements-Auto-${settings.dateText(date)}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}.achbackup`;
      try { await fs.promises.lstat(path.join(dir, file)); }
      catch (cause) { if (cause.code === "ENOENT") return file; throw cause; }
      if (stopped) throw fail("stopped");
      timestamp++;
    }
  }
  function status() {
    const due = settings.latestSlot(config, now());
    return { enabled: config.enabled, running, phase, reason, error, retentionError, progress,
      confirmed: !!state.destination && same(config.directory, state.destination.real), lastSuccess: state.lastSuccess,
      nextRun: config.enabled ? due !== null && due > state.completedSlot && !(attempts >= 3 && retrySlot === due) ? due : settings.nextSlot(config, Math.max(now(), state.completedSlot)) : null,
      retryAt: retryAt || null };
  }
  function configure(value) {
    config = settings.normalize(value, new Date(now()));
    const key = settings.scheduleKey(config);
    if (key !== state.scheduleKey) {
      // Editing a schedule starts with its next slot, rather than replaying
      // a past slot of the new schedule. On startup keep missed-run catch-up.
      const completedSlot = configured ? settings.latestSlot(config, now() - 1) || 0 : 0;
      save({ ...state, scheduleKey: key, completedSlot, retry: null }); retryAt = 0; attempts = 0; retrySlot = 0;
    }
    configured = true;
    if (!running) { phase = state.retry?.attempts ? "failed" : "idle"; reason = ""; error = String(state.retry?.error || ""); }
  }
  async function confirmDestination(directory) {
    const identity = await destinationIdentity(directory, userDataDir);
    save({ ...state, destination: identity });
    return identity.real;
  }
  function acquireExternal() {
    if (running || external || stopped) throw fail("busy");
    external = true;
    let released = false;
    return () => { if (!released) { released = true; external = false; } };
  }
  async function cleanup(dir) {
    // A private directory belongs to this installation. Never follow links or
    // recursively delete arbitrary directories while recovering an interrupted run.
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isFile() && /^Achievements-Auto-[\w.-]+\.achbackup\.tmp-\d+-\d+$/.test(entry.name)) await fs.promises.unlink(file).catch(() => {});
      if (entry.isDirectory() && entry.name.startsWith(".achievements-profile-snapshot-")) {
        if ((await fs.promises.lstat(file)).isSymbolicLink() || !same(await fs.promises.realpath(file), file)) continue;
        const files = await fs.promises.readdir(file, { withFileTypes: true });
        if (files.every(item => item.isFile() && PROFILE_BACKUP_FILES.includes(item.name))) {
          for (const item of files) await fs.promises.unlink(path.join(file, item.name)).catch(() => {});
          await fs.promises.rmdir(file).catch(() => {});
        }
      }
    }
  }
  async function retain(dir, captured) {
    let archives = [...state.archives];
    const candidates = archives.filter(item => item.directory === dir).reverse().sort((a, b) => b.createdAt - a.createdAt);
    for (const item of candidates.slice(captured.keep)) {
      const identity = await confirmed();
      if (stopped || !identity || settings.scheduleKey(config) !== captured.key) break;
      if (!same(await managedDirectory(identity), dir)) break;
      if (!/^Achievements-Auto-[\w.-]+\.achbackup$/.test(item.file)) continue;
      const file = path.join(dir, item.file);
      try {
        const stat = await fs.promises.lstat(file);
        if (!stat.isFile() || stat.isSymbolicLink()) continue;
        const inspected = await runWorker("inspect", { archivePath: file });
        if (inspected.manifest?.automaticBackup?.owner !== state.owner || inspected.manifest?.automaticBackup?.runId !== item.runId) continue;
        if (stopped || !await confirmed() || settings.scheduleKey(config) !== captured.key) break;
        if (!same(await managedDirectory(identity), dir)) break;
        await fs.promises.unlink(file);
        archives = archives.filter(record => record !== item);
        save({ ...state, archives });
      } catch (error) {
        if (error.code === "ENOENT") { archives = archives.filter(record => record !== item); save({ ...state, archives }); }
        else { retentionError = error.message; log("retention-failed", { file, error: error.message }); }
      }
    }
  }
  async function retainSafely(dir, captured) {
    try { await retain(dir, captured); }
    catch (cause) { retentionError = cause.message; log("retention-failed", { directory: dir, error: cause.message }); }
  }
  async function run(manual = false) {
    if (stopped) return { ok: false, code: "stopped" };
    const due = settings.latestSlot(config, now());
    if (due !== retrySlot) { attempts = 0; retryAt = 0; }
    if (!manual && (!config.enabled || due === null || due <= state.completedSlot || now() < retryAt || attempts >= 3)) return status();
    if (running || external) return { ok: false, code: "busy" };
    reason = busy(config.postponeWhilePlaying && !manual) || "";
    if (reason) { phase = "waiting"; return { ok: false, code: reason }; }
    running = true; phase = "preparing"; progress = 0; error = ""; retentionError = ""; reason = "";
    const captured = { ...config, key: settings.scheduleKey(config) }, runId = crypto.randomUUID();
    try {
      const identity = await confirmed();
      if (stopped) return { ok: false, code: "stopped" };
      if (!identity) { phase = "waiting"; reason = "destination"; return { ok: false, code: "destination" }; }
      const dir = await managedDirectory(identity);
      if (stopped) return { ok: false, code: "stopped" };
      const pending = state.inFlight;
      if (pending?.directory === dir && /^Achievements-Auto-[\w.-]+\.achbackup$/.test(pending.file)) {
        const file = path.join(dir, pending.file);
        try {
          const stat = await fs.promises.lstat(file);
          if (stat.isFile() && !stat.isSymbolicLink()) {
            const inspected = await runWorker("inspect", { archivePath: file, verifyData: true });
            if (stopped) return { ok: false, code: "stopped" };
            if (inspected.manifest?.automaticBackup?.owner === state.owner && inspected.manifest?.automaticBackup?.runId === pending.runId) {
              save({ ...state, inFlight: null, retry: null, lastSuccess: { at: now(), filePath: file },
                completedSlot: pending.key === state.scheduleKey ? Math.max(state.completedSlot, pending.slot || 0) : state.completedSlot,
                archives: [...state.archives, { directory: dir, file: pending.file, runId: pending.runId, createdAt: now() }] });
              attempts = 0; retryAt = 0;
              log("recovered", { file });
            }
          }
        } catch (error) { log("recovery-skipped", { file, error: error.message }); }
      }
      await cleanup(dir);
      if (stopped) return { ok: false, code: "stopped" };
      if (!manual && due <= state.completedSlot) { phase = "success"; await retainSafely(dir, captured); return status(); }
      await prepare();
      if (stopped) return { ok: false, code: "stopped" };
      // The drive can disappear while pending writes are being flushed.
      if (!await confirmed()) throw fail("destination");
      if (stopped) return { ok: false, code: "stopped" };
      if (settings.scheduleKey(config) !== captured.key) throw fail("settings-changed");
      const file = await availableArchiveName(dir);
      if (stopped) return { ok: false, code: "stopped" };
      const destinationPath = path.join(dir, file);
      save({ ...state, inFlight: { directory: dir, file, runId, slot: due, key: captured.key } });
      log("started", { destinationPath, manual, slot: due });
      const result = await runWorker("export", { userDataDir, destinationPath, appVersion, compressionLevel: 3,
        verifyData: true, automaticBackup: { owner: state.owner, runId }, snapshotParent: dir }, {
        onProgress(value) { if (!stopped) { phase = value.phase || phase; progress = Number(value.percent) || 0; } },
      });
      if (stopped) return { ok: false, code: "stopped" };
      const createdAt = now(), record = { directory: dir, file, runId, createdAt };
      save({ ...state, inFlight: null, retry: null, lastSuccess: { at: createdAt, filePath: destinationPath },
        completedSlot: state.scheduleKey === captured.key && due !== null ? due : state.completedSlot,
        archives: [...state.archives, record] });
      retryAt = 0; attempts = 0; retrySlot = 0; phase = "success"; progress = 100;
      log("completed", { destinationPath, summary: result.summary });
      await retainSafely(dir, captured);
      return { ok: true, filePath: destinationPath };
    } catch (cause) {
      if (settings.scheduleKey(config) !== captured.key) {
        if (!stopped) { phase = "idle"; reason = ""; error = ""; }
        return { ok: false, code: "settings-changed" };
      }
      if (!stopped) {
        error = cause.message; phase = "failed";
        retrySlot = due; retryAt = attempts >= 2 ? 0 : now() + [60000, 300000][attempts]; attempts++;
        try { save({ ...state, retry: { slot: due, at: retryAt, attempts, error } }); } catch {}
        log("failed", { error, retryAt });
      }
      return { ok: false, code: cause.code || "failed", error: cause.message };
    } finally { running = false; }
  }
  return { configure, confirmDestination, acquireExternal, status, runNow: () => run(true), tick: () => run(false),
    invalidateDestination() { save({ ...state, destination: null }); },
    start() { if (timer) return; stopped = false; timer = setInterval(() => { void run(false).catch(error => log("scheduler-failed", { error: error.message })); }, 30000); timer.unref?.(); },
    stop() { stopped = true; clearInterval(timer); timer = null; },
  };
}
module.exports = { createAutomaticBackup, destinationIdentity };
