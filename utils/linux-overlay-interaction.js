"use strict";
const { binding } = require("./linux-overlay-keys");
function createInteraction({ platform = process.platform, env = process.env, getSession,
  getBindings, onStopped = () => {}, onAction = () => {}, onResizePointer = () => {}, log = () => {}, warn = () => {},
  fork = (file, options) => require("electron").utilityProcess.fork(file, [], options) } = {}) {
  let state = null, sequence = 0, disposed = false;
  const supported = () => platform === "linux" && env.ACHIEVEMENTS_LINUX_OVERLAY_LEGACY !== "1" && getSession?.().backend === "x11";
  function post(s, data) { try { s.child.postMessage(data); return true; } catch (error) { fail(s, error.message); return false; } }
  function clearActive(s) { clearTimeout(s.idle); clearTimeout(s.health); clearTimeout(s.stopping); s.stopping = null; s.active = false; s.acquired = false; s.resizeToken = null; }
  function fail(s, error) {
    if (s.closed) return;
    warn("overlay:interaction:unavailable", { error, fallback: "passive-overlay" });
    clearActive(s); s.closed = true; s.child?.kill();
    if (!s.configured) s.reject(new Error(error));
    onStopped("native-error");
  }
  function armIdle(s) {
    clearTimeout(s.idle);
    s.idle = setTimeout(() => { stop("inactivity"); onStopped("inactivity"); }, 15000);
    s.idle.unref?.();
  }
  function health(s) {
    clearTimeout(s.health);
    s.health = setTimeout(() => fail(s, "Overlay interaction worker stopped responding"), 3000);
    s.health.unref?.();
  }
  function stop(reason = "interaction-off") {
    const s = state; if (!s || s.closed || !s.active) return;
    clearActive(s);
    post(s, { type: "stop", reason });
    s.stopping = setTimeout(() => fail(s, "Overlay interaction release timed out"), 1000);
    s.stopping.unref?.();
  }
  function activity(source = "mouse") {
    const s = state; if (!s || s.closed || !s.active) return;
    armIdle(s);
    if (source !== "keyboard" && Date.now() - s.lastActivitySent >= 100) {
      s.lastActivitySent = Date.now(); post(s, { type: "activity", token: s.token });
    }
  }
  function controllerActivity(action, payload = {}, controllable = false) {
    if (!controllable || !state?.active || state.closed) return false;
    // Controller Control Mode retains its existing hold/release lifecycle.
    // It does not acquire the keyboard; it can keep an already active mouse/
    // keyboard session alive through genuine overlay commands only.
    const directions = ["left", "right", "up", "down"];
    const moving = action === "overlay.move-relative" && Number.isFinite(payload?.dx) && Number.isFinite(payload?.dy) &&
      (payload.dx !== 0 || payload.dy !== 0);
    const realInput = moving || action === "overlay.control-mode" && payload?.active === true ||
      action === "overlay.scroll-page" && ["up", "down"].includes(payload?.direction) ||
      ["overlay.nudge", "overlay.navigate"].includes(action) && directions.includes(payload?.direction) ||
      ["overlay.activate", "overlay.context", "overlay.back", "overlay.snap-cycle"].includes(action);
    if (!realInput) return false;
    activity("controller"); return true;
  }
  function detach() {
    const s = state; if (!s) return;
    stop("window-closed"); clearActive(s); state = null;
    for (const [target, event, fn] of s.listeners) target.removeListener(event, fn);
    if (!s.closed) {
      s.closed = true;
      try { s.child.postMessage({ type: "dispose" }); } catch {}
      const kill = setTimeout(() => s.child?.kill(), 250); kill.unref?.();
      if (!s.configured) s.reject(new Error("Overlay window closed"));
    }
  }
  return {
    supported,
    prepare(window) {
      if (!supported() || disposed) return Promise.resolve(true);
      if (state?.window === window) return state.promise;
      detach();
      const s = { window, listeners: [], active: false, configured: false, closed: false, lastActivitySent: 0 };
      s.promise = new Promise((resolve, reject) => { s.resolve = resolve; s.reject = reject; }); state = s;
      const listen = (target, event, fn) => { target.on(event, fn); s.listeners.push([target, event, fn]); };
      listen(window, "closed", detach);
      listen(window, "hide", () => stop("window-hidden"));
      listen(window, "focus", () => { if (s.active) { stop("unexpected-focus"); onStopped("unexpected-focus"); } });
      listen(window.webContents, "before-mouse-event", () => activity());
      try {
        const handle = window.getNativeWindowHandle();
        const windowId = Number(handle.length >= 8 ? handle.readBigUInt64LE() : handle.readUInt32LE());
        const kde = /kde|plasma/i.test(`${env.XDG_CURRENT_DESKTOP || ""} ${env.DESKTOP_SESSION || ""}`);
        s.child = fork(require.resolve("./linux-overlay-interaction-worker"), { env: { ...env }, stdio: "pipe", serviceName: "Achievements overlay interaction" });
        s.child.stdout?.on("data", () => {});
        s.child.stderr?.on("data", data => warn("overlay:interaction:worker-stderr", { text: String(data).slice(0, 1000) }));
        s.child.on("error", error => fail(s, error.message));
        s.child.on("exit", code => { if (!s.closed) fail(s, `Overlay interaction worker exited (${code})`); });
        const initial = setTimeout(() => fail(s, "Overlay native preparation timed out"), 4000); initial.unref?.();
        s.promise.finally(() => clearTimeout(initial)).catch(() => {});
        s.child.on("message", message => {
          if (s.closed || state !== s) return;
          if (message?.type === "ready") post(s, { type: "configure", request: { windowId, kde } });
          else if (message?.type === "configured") { s.configured = true; log("overlay:interaction:prepared", message.result); s.resolve(true); }
          else if (message?.type === "fatal") fail(s, message.error);
          else if (message?.token === s.token) {
            if (message.type === "acquired" && s.active) { s.acquired = true; log("overlay:interaction:acquired", { ...message, inactivityMs: 15000 }); armIdle(s); health(s); }
            else if (message.type === "heartbeat" && s.active) health(s);
            else if (message.type === "activity") activity("keyboard");
            else if (message.type === "action") onAction(message.action);
            else if (message.type === "resize-pointer" && s.active && s.resizeToken === message.resizeToken && typeof message.pressed === "boolean") {
              if (!message.pressed) { s.resizeToken = null; log("overlay:resize:pointer-ended", { token: message.resizeToken, reason: "mouse-release" }); }
              onResizePointer(message.resizeToken, message.pressed);
            }
            else if (message.type === "stopped") { clearActive(s); log("overlay:interaction:released", { reason: message.reason }); onStopped(message.reason); }
          }
        });
      } catch (error) { fail(s, error.message); }
      return s.promise;
    },
    ready(window) { return !supported() || !!state && state.window === window && state.configured && !state.closed; },
    presentationReady(window) { return !supported() || !!state && state.window === window && (state.configured || state.closed); },
    acquiring() { return !!state?.active && !state.acquired; },
    start(window) {
      const s = state;
      if (!supported()) return true;
      if (!s || s.window !== window || !s.configured || s.closed || s.stopping) return false;
      if (s.active) return true;
      const specs = getBindings();
      const bindings = specs.map(spec => binding(spec.id, spec.shortcut, !!spec.required));
      if (bindings.some((b, i) => !b && specs[i].required)) { warn("overlay:interaction:unavailable", { error: "Unsupported interaction shortcut" }); return false; }
      s.token = ++sequence; s.active = true; s.acquired = false; armIdle(s); health(s);
      return post(s, { type: "start", token: s.token, bindings: bindings.filter(Boolean) });
    },
    startResizePointer(window, resizeToken) {
      const s = state;
      if (!supported() || !s || s.window !== window || s.closed || !s.active || !s.acquired ||
          !Number.isSafeInteger(resizeToken) || resizeToken < 1) return false;
      s.resizeToken = resizeToken;
      const started = post(s, { type: "resize-pointer-start", token: s.token, resizeToken });
      if (started) log("overlay:resize:pointer-started", { token: resizeToken, backend: "x11-root-query" });
      return started;
    },
    stopResizePointer(resizeToken) {
      const s = state; if (!s || s.closed || s.resizeToken !== resizeToken) return;
      s.resizeToken = null;
      post(s, { type: "resize-pointer-stop", token: s.token, resizeToken });
      log("overlay:resize:pointer-ended", { token: resizeToken, reason: "gesture-ended" });
    },
    stop, activity, controllerActivity,
    dispose() { disposed = true; detach(); },
  };
}
module.exports = { createInteraction };
