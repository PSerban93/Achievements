"use strict";

// A native fault must not bring down the application. Never load Koffi/XCB here.
function createHost({ env = process.env, log = () => {}, warn = () => {},
  fork = (file, options) => require("electron").utilityProcess.fork(file, [], options), timeoutMs = 4000 } = {}) {
  let child, stopped = false, failed = false, ready = false, sequence = 0;
  const pending = new Map();
  function stop(error) {
    if (failed || stopped) return;
    failed = true;
    warn("overlay:input:x11-helper-unavailable", { error: error.message, fallback: "electron-input" });
    for (const job of pending.values()) { clearTimeout(job.timer); job.reject(error); }
    pending.clear();
    child?.kill();
  }
  function send(job) {
    log("overlay:input:x11-check-start", { id: job.id, windowId: job.request.windowId, interactive: job.request.interactive });
    try { child.postMessage({ type: "verify", id: job.id, request: job.request }); }
    catch (error) { stop(error); }
  }
  function start() {
    if (child) return;
    log("overlay:input:x11-helper-start", {});
    child = fork(require.resolve("./linux-overlay-input-worker"), {
      env: { ...env }, serviceName: "Achievements X11 input", stdio: "pipe",
    });
    // Drain output so a native library cannot block on a full pipe.
    child.stdout?.on("data", () => {});
    child.stderr?.on("data", data => warn("overlay:input:x11-helper-stderr", { text: String(data).slice(0, 2048) }));
    child.on("error", error => stop(error));
    child.on("exit", code => {
      log("overlay:input:x11-helper-exit", { code, expected: stopped });
      if (!stopped) stop(new Error(`X11 input helper exited (${code}); native repair disabled for this session`));
    });
    child.on("message", message => {
      if (failed || stopped) return;
      if (message?.type === "ready") {
        if (ready) return;
        ready = true; log("overlay:input:x11-helper-ready", { pid: child.pid });
        for (const job of pending.values()) send(job);
        return;
      }
      const job = pending.get(message?.id); if (!job) return;
      if (message.type === "stage") { log("overlay:input:x11-stage", { id: job.id, stage: message.stage }); return; }
      if (message.type !== "result") return;
      clearTimeout(job.timer); pending.delete(job.id);
      if (message.error) { job.reject(new Error(message.error)); stop(new Error(message.error)); }
      else job.resolve(message.result);
    });
  }
  return {
    verify(request) {
      if (stopped || failed) return Promise.reject(new Error("X11 input helper is unavailable for this session"));
      return new Promise((resolve, reject) => {
        const job = { id: ++sequence, request, resolve, reject };
        job.timer = setTimeout(() => stop(new Error("X11 input helper timed out; native repair disabled for this session")), timeoutMs);
        pending.set(job.id, job);
        try { start(); if (ready) send(job); } catch (error) { stop(error); }
      });
    },
    dispose() {
      if (stopped) return;
      stopped = true;
      for (const job of pending.values()) { clearTimeout(job.timer); job.reject(new Error("X11 input helper disposed")); }
      pending.clear(); child?.kill();
    },
  };
}
module.exports = { createHost };
