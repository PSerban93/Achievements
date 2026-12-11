"use strict";
const fs = require("fs"), path = require("path");
const { writeJsonAtomicSync } = require("./atomic-json-store");

const launchFields = ["executable", "arguments", "process_name", "working_directory", "wine_prefix", "wine_runner", "lutris_profile"];
const binding = config => JSON.stringify([config.appid, config.platform, config.save_path, config.config_path]);
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function createGeneratedConfigEnrichment({ findExecutable, onUpdated = () => {}, onReady = () => {}, logger = {}, write = writeJsonAtomicSync }) {
  const pending = new Map();
  function reserve(file, generationId) {
    file = path.resolve(file);
    const old = pending.get(file);
    if (old && (!generationId || old.generationId === generationId)) return old;
    let resolve;
    const job = { file, generationId, details: {}, started: false, promise: new Promise(done => { resolve = done; }) };
    job.resolve = resolve; pending.set(file, job);
    return job;
  }
  async function run(job) {
    const { file, details } = job;
    try {
      if (pending.get(file) !== job) return { status: "superseded" };
      const original = JSON.parse(fs.readFileSync(file, "utf8"));
      if (details.created) {
        const working = JSON.parse(JSON.stringify(original)), started = Date.now();
        logger.info?.("generated-config:executable-started", { filePath: file });
        try { await findExecutable(working, details.launchMetadata || {}); }
        catch (error) { logger.warn?.("generated-config:executable-failed", { filePath: file, error: error.message }); }
        if (pending.get(file) !== job) return { status: "superseded" };
        const latest = JSON.parse(fs.readFileSync(file, "utf8"));
        if (binding(latest) !== binding(original)) return { status: "superseded" };
        let updated = false;
        // Re-read after discovery. User edits to launch fields win; unrelated
        // edits and schema/cache metadata are preserved by merging into latest.
        if (launchFields.every(key => sameValue(latest[key], original[key]))) {
          for (const key of launchFields) if (!sameValue(working[key], original[key])) {
            if (Object.hasOwn(working, key)) latest[key] = working[key]; else delete latest[key];
            updated = true;
          }
          if (updated) {
            try { write(file, latest, { attempts: 1 }); }
            catch (error) { updated = false; logger.warn?.("generated-config:executable-save-failed", { filePath: file, error: error.message }); }
          }
        }
        logger.info?.("generated-config:executable-finished", { filePath: file, updated, durationMs: Date.now() - started });
        // Watcher lookups may resume only after this stage, including its write.
        pending.delete(file);
        if (updated) {
          try { await onUpdated(file, latest); }
          catch (error) { logger.warn?.("generated-config:refresh-failed", { filePath: file, error: error.message }); }
        }
      } else pending.delete(file);
      if (!fs.existsSync(file)) return { status: "config-missing" };
      if (pending.has(file)) return { status: "superseded" };
      await onReady(file, job.details);
      return { status: "complete" };
    } catch (error) {
      logger.warn?.("generated-config:enrichment-failed", { filePath: file, error: error.message });
      return { status: error.code === "ENOENT" ? "config-missing" : "error" };
    } finally { if (pending.get(file) === job) pending.delete(file); }
  }
  return {
    reserve,
    hasPending: file => pending.has(path.resolve(file)),
    enqueue(file, details = {}) {
      const job = reserve(file, details.generationId);
      job.details = { ...job.details, ...details, created: job.details.created || details.created,
        regenerated: job.details.regenerated || details.regenerated, platinum: job.details.platinum || details.platinum };
      if (!job.started) {
        job.started = true;
        setImmediate(() => { void run(job).then(job.resolve); });
      }
      return job.promise;
    },
  };
}
module.exports = { createGeneratedConfigEnrichment };
