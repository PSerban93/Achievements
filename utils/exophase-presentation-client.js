"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { sharedCooldown } = require("./exophase-request-errors");
const identity = require("./game-achievement-identity");
const pending = new Map(), queue = [];
let worker, active, idle, stopped = false, sequence = 0;
function shutdownWorker() {
  clearTimeout(idle);
  if (!worker) return;
  const old = worker; worker = null;
  try { old.postMessage({ type: "stop" }); } catch {}
  const timer = setTimeout(() => old.terminate().catch(() => {}), 2500); timer.unref?.();
  old.once("exit", () => clearTimeout(timer));
}
function drain() {
  if (active || stopped) return;
  clearTimeout(idle);
  let job;
  while ((job = queue.shift())) {
    if (job.cancelled || job.signal?.aborted) { job.finish(new Error("exophase-presentation-cancelled")); continue; }
    const limited = sharedCooldown.error();
    if (limited && !job.payload.preferPocket) { job.finish(limited); continue; }
    active = job;
    if (!worker) {
      const { Worker } = require("worker_threads");
      const bundled = path.join(__dirname, "exophase-achievement-groups-worker.js");
      const unpacked = bundled.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
      try {
        worker = new Worker(fs.existsSync(unpacked) ? unpacked : bundled,
          { resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 16 } });
      } catch (error) { active = null; job.finish(error); continue; }
      const current = worker;
      current.on("message", message => {
        if (message?.type === "cooldown") { sharedCooldown.record(message.retryAt, message); return; }
        if (active?.id !== message?.id) return;
        if (message.type === "log") { active.logger?.info?.(message.event, message.data); return; }
        if (message.type === "result") {
          if (message.statusCode === 429 || message.awardsAccessDenied) sharedCooldown.record(message.retryAt, message);
          const job = active; active = null;
          job.finish(message.error ? Object.assign(new Error(message.error), message) : job.cancelled || job.signal?.aborted ? new Error("exophase-presentation-cancelled") : null, message.data);
          drain();
        }
      });
      const failed = error => {
        if (worker !== current) return;
        worker = null; const job = active; active = null;
        job?.finish(error); drain();
      };
      current.once("error", failed);
      current.once("exit", code => failed(new Error(`exophase-presentation-worker-exit:${code}`)));
    }
    job.startTimer();
    try { worker.postMessage({ type: "job", id: job.id, kind: job.kind, payload: job.payload }); }
    catch (error) { active = null; job.finish(error); shutdownWorker(); drain(); }
    return;
  }
  if (worker) { idle = setTimeout(shutdownWorker, 120000); idle.unref?.(); }
}
function request(kind, payload, { signal, logger } = {}) {
  if (stopped || signal?.aborted) return Promise.reject(new Error("exophase-presentation-stopped"));
  const keyData = kind === "groups" ? [identity.binding(payload.config),
    require("./exophase-achievement-groups").fingerprintData(payload.config, payload.schema), payload.identityContext, payload.knownPages,
    payload.preferPocket === true, payload.pocketCandidates] : payload;
  const key = crypto.createHash("sha256").update(JSON.stringify([kind, keyData])).digest("hex");
  if (pending.has(key)) return pending.get(key);
  if (queue.length >= 128) return Promise.reject(new Error("exophase-presentation-queue-full"));
  let resolve, reject, done = false, timer, grace;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  const job = { id: ++sequence, kind, payload, signal, logger,
    startTimer() { timer = setTimeout(abort, kind === "groups" ? 110000 : 180000); }, finish(error, data) {
    if (done) return; done = true;
    clearTimeout(timer); clearTimeout(grace); signal?.removeEventListener("abort", abort);
    if (pending.get(key) === promise) pending.delete(key);
    if (error) reject(error); else resolve(data);
  } };
  const abort = () => {
    job.cancelled = true;
    if (active !== job) { job.finish(new Error("exophase-presentation-cancelled")); return; }
    worker?.postMessage({ type: "abort", id: job.id });
    grace ||= setTimeout(() => {
      if (active !== job) return;
      active = null; shutdownWorker(); job.finish(new Error("exophase-presentation-cancelled")); drain();
    }, 2500);
  };
  signal?.addEventListener("abort", abort, { once: true });
  pending.set(key, promise); queue.push(job); drain();
  return promise;
}
function knownPages(config, schema) {
  const pages = [];
  try {
    const data = require("./achievement-groups").readMetadata(config, schema);
    if (data?.source === "exophase" && data.sourceUrl && data.sourcePlatform) pages.push({ platform: data.sourcePlatform, url: data.sourceUrl });
    const platinum = require("./platinum-enrichment").readMetadata(config, schema);
    if (platinum?.source === "exophase" && platinum.sourceUrl) {
      for (const platform of platinum.sourcePlatform ? [platinum.sourcePlatform] : ["ps5", "ps4", "ps3"]) pages.push({ platform, url: platinum.sourceUrl });
    }
  } catch {}
  return pages;
}
async function loadGroups(config, schema, options = {}) {
  const limited = sharedCooldown.error(); if (limited && !options.preferPocket) throw limited;
  const context = await identity.load(config, options);
  return request("groups", { config, schema, identityContext: context, knownPages: knownPages(config, schema),
    preferPocket: options.preferPocket === true, pocketCandidates: pocketPages(config, schema) }, options);
}
function pocketPages(config, schema) {
  try {
    const groups = require("./achievement-groups").readMetadata(config, schema);
    const platinum = require("./platinum-enrichment").readMetadata(config, schema);
    return [...new Set([groups, platinum].filter(data => data?.source === "pocketpsn")
      .map(data => require("./pocketpsn").pageUrl(data.sourceUrl)).filter(Boolean))];
  } catch { return []; }
}
function loadPlatinum(options) {
  const { logger, signal, requestCooldown, awardsPageCache, config, ...payload } = options;
  if (config) payload.pocketCandidates = pocketPages(config, options.schemaAchievements);
  if (payload.catalogAccessError) payload.catalogAccessError = { code: payload.catalogAccessError.code,
    statusCode: payload.catalogAccessError.statusCode, message: payload.catalogAccessError.message };
  return request("platinum", payload, { logger, signal });
}
const unsubscribe = sharedCooldown.subscribe((retryAt, details) => worker?.postMessage({ type: "cooldown", retryAt, ...details }));
function stop() {
  stopped = true; unsubscribe();
  for (const job of queue.splice(0)) job.finish(new Error("exophase-presentation-stopped"));
  if (active) { const job = active; active = null; job.finish(new Error("exophase-presentation-stopped")); }
  shutdownWorker();
}
module.exports = { loadGroups, loadPlatinum, stop };
