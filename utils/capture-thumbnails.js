"use strict";
const fs = require("fs").promises;
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");

const MAX_BYTES = 128 * 1024 * 1024, MAX_FILES = 2048, MAX_AGE = 30 * 24 * 60 * 60 * 1000;
function createCaptureThumbnails({ app, logger }) {
  const directory = path.join(app.getPath("userData"), "cache", "capture-thumbnails");
  const inflight = new Map(), queue = [];
  let child = null, active = null, disposed = false, idleTimer = null, cleanupTimer = null, pruning = null;
  let nextId = 0, lastWarning = 0;
  const warn = error => {
    if (Date.now() - lastWarning < 60_000) return;
    lastWarning = Date.now();
    logger.warn("capture-thumbnails:failed", { error: error?.message || String(error) });
  };
  async function prune() {
    if (pruning || disposed) return pruning;
    pruning = (async () => {
      const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []), files = [];
      const now = Date.now();
      for (const entry of entries) {
        if (!entry.isFile() || !/^[a-f0-9]{64}\.(jpg|part)$/.test(entry.name)) continue;
        const file = path.join(directory, entry.name), stat = await fs.stat(file).catch(() => null);
        if (!stat || inflight.has(entry.name.slice(0, 64))) continue;
        if (entry.name.endsWith(".part")) {
          if (now - stat.mtimeMs > 60 * 60 * 1000) await fs.rm(file, { force: true }).catch(() => {});
        } else files.push({ file, bytes: stat.size, time: stat.mtimeMs });
      }
      files.sort((a, b) => b.time - a.time);
      let bytes = 0, count = 0;
      for (const file of files) {
        bytes += file.bytes; count++;
        if (bytes > MAX_BYTES || count > MAX_FILES || now - file.time > MAX_AGE) await fs.rm(file.file, { force: true }).catch(() => {});
      }
    })().catch(warn).finally(() => { pruning = null; });
    return pruning;
  }
  function scheduleCleanup() {
    if (cleanupTimer || disposed) return;
    cleanupTimer = setTimeout(() => { cleanupTimer = null; void prune(); }, 2000);
    cleanupTimer.unref?.();
  }
  function stopHost() {
    clearTimeout(idleTimer); idleTimer = null;
    const previous = child; child = null;
    previous?.kill();
  }
  function finish(error) {
    const job = active;
    if (!job) return;
    active = null; clearTimeout(job.timer);
    if (error) { if (!disposed) warn(error); job.reject(error); }
    else { job.resolve(job.output); scheduleCleanup(); }
    if (!disposed) setImmediate(pump);
  }
  function host() {
    if (child) return child;
    const env = { ...process.env, ACHIEVEMENTS_THUMBNAIL_HELPER: "1", ACHIEVEMENTS_THUMBNAIL_CACHE: directory };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    delete env.ACHIEVEMENTS_BROWSER_HELPER;
    const worker = spawn(process.execPath, [app.getAppPath()], { env, stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });
    child = worker;
    worker.on("message", result => {
      if (child !== worker || !active || result?.id !== active.id) return;
      finish(result.ok ? null : new Error(result.error || "Thumbnail generation failed"));
    });
    const lost = error => {
      if (child !== worker) return;
      child = null;
      finish(error);
    };
    worker.on("error", lost);
    worker.on("exit", code => lost(new Error("Thumbnail helper exited: " + code)));
    return worker;
  }
  function pump() {
    if (active || disposed) return;
    clearTimeout(idleTimer); idleTimer = null;
    if (!queue.length) {
      if (child) { idleTimer = setTimeout(stopHost, 15_000); idleTimer.unref?.(); }
      return;
    }
    active = queue.shift();
    const job = active;
    active.timer = setTimeout(() => { stopHost(); finish(new Error("Thumbnail generation timed out")); }, 15_000);
    try {
      host().send({ type: "capture-thumbnail:create", id: active.id, key: active.key,
        source: active.source, size: active.size, modifiedAt: active.modifiedAt }, error => { if (error && active === job) { stopHost(); finish(error); } });
    } catch (error) { stopHost(); finish(error); }
  }
  async function get(file) {
    if (disposed) throw Error("Thumbnail service stopped");
    const source = await fs.realpath(file.path), stat = await fs.stat(source);
    if (source !== file.path || !stat.isFile() || path.extname(source).toLowerCase() !== ".png" || stat.size !== file.size || stat.mtimeMs !== file.modifiedAt) throw Error("Capture is no longer current");
    const key = crypto.createHash("sha256").update(JSON.stringify(["v1-512-q80", source, stat.size, stat.mtimeMs])).digest("hex");
    if (inflight.has(key)) return inflight.get(key);
    const output = path.join(directory, key + ".jpg");
    const operation = (async () => {
      const cached = await fs.stat(output).catch(() => null);
      if (cached?.isFile() && cached.size > 0) {
        if (Date.now() - cached.mtimeMs > 60_000) await fs.utimes(output, new Date(), new Date()).catch(() => {});
        scheduleCleanup(); return output;
      }
      await fs.mkdir(directory, { recursive: true });
      if (disposed) throw Error("Thumbnail service stopped");
      if (queue.length >= 64) throw Error("Thumbnail queue is full");
      return new Promise((resolve, reject) => { queue.push({ id: ++nextId, source, size: stat.size, modifiedAt: stat.mtimeMs, key, output, resolve, reject }); pump(); });
    })().finally(() => { inflight.delete(key); });
    inflight.set(key, operation);
    return operation;
  }
  function dispose() {
    disposed = true; clearTimeout(cleanupTimer); stopHost();
    finish(new Error("Thumbnail service stopped"));
    for (const job of queue.splice(0)) job.reject(new Error("Thumbnail service stopped"));
  }
  scheduleCleanup();
  return { get, dispose };
}
module.exports = { createCaptureThumbnails };
