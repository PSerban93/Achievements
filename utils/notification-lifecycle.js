"use strict";
const { randomUUID } = require("crypto");
const states = new WeakMap();

// Window policy belongs to each platform. This module only owns preparation,
// animation timing and diagnostics for the common animated notification path.
function attach(window, { durationMs, logger, details = {}, preparationMs = 15000,
  schedule = setTimeout, unschedule = clearTimeout, now = Date.now } = {}) {
  const sender = window.webContents, token = randomUUID(), createdAt = now(), callbacks = new Set();
  let phase = "preparing", startedAt = null, visible = false, timer, visibilityTimer;
  const log = (stage, data = {}) => logger?.info?.(`notification:lifecycle:${stage}`, { ...details, ...data });
  const close = () => { if (!window.isDestroyed()) window.close(); };
  const fail = (reason, data = {}) => {
    if (phase === "closed" || phase === "failed") return;
    phase = "failed"; unschedule(timer); unschedule(visibilityTimer);
    logger?.warn?.("notification:lifecycle:failed", { ...details, reason, elapsedMs: now() - createdAt, ...data });
    close();
  };
  const onLoadFailed = (_event, code, description, _url, mainFrame) => {
    if (mainFrame !== false) fail("load-failed", { code, error: description });
  };
  const onGone = (_event, data) => fail("renderer-gone", { reasonDetail: data?.reason, exitCode: data?.exitCode });
  const onPreload = (_event, _file, error) => fail("preload-failed", { error: error?.message });
  const state = {
    token,
    loaded() { if (phase === "preparing") log("loaded", { elapsedMs: now() - createdAt }); },
    dispatched() { if (phase !== "preparing") return false; phase = "dispatched"; log("dispatched", { elapsedMs: now() - createdAt }); return true; },
    start(value) {
      if (value !== token || phase !== "dispatched") return false;
      phase = "started"; startedAt = now(); unschedule(timer);
      const duration = Math.max(1, Number(durationMs) || 5000);
      timer = schedule(close, duration);
      log("started", { preparationMs: startedAt - createdAt, durationMs: duration });
      // Visibility is evidence about page content, not proof of OS z-order.
      visibilityTimer = schedule(() => {
        if (!visible && phase === "started") logger?.warn?.("notification:lifecycle:not-visible", { ...details, elapsedMs: now() - startedAt });
      }, Math.min(duration, 3000));
      for (const callback of callbacks) { try { callback(); } catch (error) { logger?.warn?.("notification:lifecycle:start-handler-failed", { ...details, error: error.message }); } }
      callbacks.clear(); return true;
    },
    painted(data) {
      if (phase !== "started" || data?.token !== token || data.ready !== true || visible) return false;
      visible = true; unschedule(visibilityTimer); log("visible", { elapsedMs: now() - startedAt, stage: data.reason }); return true;
    },
    onStarted(callback) { if (phase === "started") callback(); else if (phase !== "closed" && phase !== "failed") callbacks.add(callback); },
    fail,
  };
  states.set(sender, state);
  sender.on("did-fail-load", onLoadFailed); sender.on("render-process-gone", onGone); sender.on("preload-error", onPreload);
  window.once("closed", () => {
    const previousPhase = phase; phase = "closed"; unschedule(timer); unschedule(visibilityTimer); callbacks.clear(); states.delete(sender);
    sender.removeListener("did-fail-load", onLoadFailed); sender.removeListener("render-process-gone", onGone); sender.removeListener("preload-error", onPreload);
    log("closed", { phase: previousPhase, visible, lifetimeMs: now() - createdAt, animationMs: startedAt === null ? null : now() - startedAt });
  });
  timer = schedule(() => fail("preparation-timeout"), preparationMs);
  return state;
}
function fromEvent(event, token) {
  try {
    if (event.sender.isDestroyed?.() || event.senderFrame !== event.sender.mainFrame) return null;
    const state = states.get(event.sender); return state?.token === token ? state : null;
  } catch { return null; } // Late IPC from a destroyed frame must not throw.
}
// Serialized into the native preset before payload dispatch. SAN prepares its
// dynamic stylesheet/DOM in its own adapter and acknowledges start afterwards.
async function prepareAssets(urls) {
  let timer;
  const images = urls.filter(Boolean).map(url => new Promise(resolve => {
    const image = new Image(); image.onload = image.onerror = resolve; image.src = url;
    if (image.complete) resolve();
  }));
  try {
    await Promise.race([Promise.allSettled([...images, document.fonts?.ready || Promise.resolve()]),
      new Promise(resolve => { timer = setTimeout(resolve, 2500); })]);
  } finally { clearTimeout(timer); }
}
module.exports = { attach, get: window => states.get(window.webContents), fromEvent, prepareAssets };
