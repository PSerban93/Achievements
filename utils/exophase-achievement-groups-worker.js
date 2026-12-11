"use strict";
const { parentPort } = require("worker_threads");
const { launchBrowserSafe } = require("./playwright-runtime");
const { fetchExophaseAchievementsMultiLang } = require("./exophase-scraper");
const { lookup } = require("./exophase-achievement-groups");
const { sharedCooldown } = require("./exophase-request-errors");
const awardsPageCache = require("./exophase-page-cache").createCache();
const pocket = require("./pocketpsn").createSource();
let browser, current, stopping = false;
const errorResult = error => ({ error: error?.message || String(error), code: error?.code,
  statusCode: error?.statusCode, retryAt: error?.retryAt, awardsAccessDenied: error?.awardsAccessDenied, challenge: error?.challenge });
sharedCooldown.subscribe((retryAt, details) => parentPort.postMessage({ type: "cooldown", retryAt, ...details }));
parentPort.on("message", async message => {
  if (message?.type === "cooldown") { sharedCooldown.record(message.retryAt, message); return; }
  if ((message?.type === "abort" && current?.id === message.id) || message?.type === "stop") {
    if (message.type === "stop") stopping = true;
    current?.controller.abort(); await browser?.close().catch(() => {});
    if (!current && stopping) parentPort.close();
    return;
  }
  if (message?.type !== "job" || current || stopping) return;
  const { id, kind, payload } = message;
  const controller = new AbortController(); current = { id, controller };
  let result;
  const logger = { info: (event, data) => parentPort.postMessage({ type: "log", id, event, data }),
    warn: (event, data) => parentPort.postMessage({ type: "log", id, event, data }) };
  try {
    let context;
    const fetchExophase = async options => {
      const limited = sharedCooldown.error(); if (limited) throw limited;
      if (!context) {
        browser = await launchBrowserSafe("playwright-core", { headless: true });
        controller.signal.throwIfAborted();
        context = await browser.newContext({ locale: "en-US" });
      }
      return fetchExophaseAchievementsMultiLang({ ...options, context, logger, awardsPageCache, requestCooldown: sharedCooldown });
    };
    const route = require("./trophy-source-router").createRouter({ pocket, exophase: fetchExophase });
    const fetchCandidates = options => route({ ...options, logger, signal: controller.signal });
    const data = kind === "groups" ? await lookup(payload.config, payload.schema, { signal: controller.signal, logger,
      identityContext: payload.identityContext, knownSourcePages: payload.knownPages, awardsPageCache, fetchCandidates,
      preferPocket: payload.preferPocket === true, pocketCandidates: payload.pocketCandidates,
      onRateLimit: retryAt => sharedCooldown.record(retryAt), onAccessDenied: error => sharedCooldown.record(error.retryAt, error) })
      : await fetchCandidates(payload);
    controller.signal.throwIfAborted();
    if (data.catalogAccessError) data.catalogAccessError = errorResult(data.catalogAccessError);
    result = { data };
  } catch (error) { result = errorResult(error); }
  finally { await browser?.close().catch(() => {}); browser = null; current = null; }
  parentPort.postMessage({ type: "result", id, ...result });
  if (stopping) parentPort.close();
});
