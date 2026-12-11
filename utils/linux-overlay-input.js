"use strict";
const { regionSummary, matchesMode } = require("./linux-overlay-x11");

function createOverlayInput({ platform = process.platform, getSession, env = process.env, createHost, log = () => {}, warn = () => {} } = {}) {
  let host, disposed = false;
  const tracked = new Map();
  const disabled = env.ACHIEVEMENTS_DISABLE_X11_INPUT_REPAIR === "1";
  const supported = () => platform === "linux" && getSession?.().backend === "x11" && !disabled;
  if (platform === "linux" && disabled) log("overlay:input:x11-disabled", { reason: "diagnostic-environment" });
  async function verify(window, interactive, reason = "mode") {
    if (!supported() || disposed || !window || window.isDestroyed()) return null;
    const state = tracked.get(window);
    if (!state) return null;
    if (state.inFlight) { state.recheck = true; return null; }
    state.inFlight = true;
    try {
      const handle = window.getNativeWindowHandle();
      if (!Buffer.isBuffer(handle) || handle.length < 4) throw new Error("Invalid X11 overlay handle");
      const id = handle.length >= 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE());
      if (id < 1n || id > 0xffffffffn) throw new Error("Invalid X11 overlay window ID");
      if (!host) host = (createHost || require("./linux-overlay-input-host").createHost)({ env, log, warn });
      const result = await host.verify({ windowId: Number(id), interactive, reason, display: env.DISPLAY });
      // Ignore late replies for a destroyed window or an obsolete interaction mode.
      if (disposed || tracked.get(window) !== state || window.isDestroyed() || !!state.getInteractive() !== interactive) return null;
      const signature = JSON.stringify([interactive, result.verified, result.repaired, result.before, result.after]);
      if (state.signature !== signature) {
        (result.verified ? log : warn)("overlay:input:x11-region", result);
        state.signature = signature;
      }
      state.error = null;
      if (interactive && !state.rendererInputSeen && !state.mouseTimer) {
        state.mouseTimer = setTimeout(() => {
          state.mouseTimer = null;
          if (!window.isDestroyed() && state.getInteractive() && !state.rendererInputSeen)
            log("overlay:input:mouse-pending", { nativeRegionVerified: result.verified, nativeMouseObserved: !!state.inputSeen, rendererMouseObserved: false });
        }, 2000);
        state.mouseTimer.unref?.();
      }
      return result;
    } catch (error) {
      if (!disposed && tracked.get(window) === state && !window.isDestroyed() && state.error !== error.message) {
        warn("overlay:input:x11-check-failed", { interactive, reason, error: error.message });
        state.error = error.message;
      }
      return null;
    } finally {
      state.inFlight = false;
      if (state.recheck && !disposed && tracked.get(window) === state) { state.recheck = false; schedule(window, "latest-mode"); }
    }
  }
  function attach(window, getInteractive) {
    if (!supported() || disposed || tracked.has(window)) return;
    const state = { getInteractive, timer: null, inputSeen: false, rendererInputSeen: false, rendererTypes: new Set(), lastMode: false };
    tracked.set(window, state);
    const listeners = ["show", "move", "resize"].map(event => {
      const callback = () => schedule(window, event);
      window.on(event, callback); return [window, event, callback];
    });
    const mouse = (_event, input) => {
      if (!state.getInteractive() || state.inputSeen) return;
      state.inputSeen = true;
      log("overlay:input:mouse-received", { stage: "before-renderer-dispatch", type: input.type });
    };
    window.webContents.on("before-mouse-event", mouse);
    listeners.push([window.webContents, "before-mouse-event", mouse]);
    state.detach = () => {
      clearTimeout(state.timer);
      clearTimeout(state.mouseTimer);
      for (const [target, event, callback] of listeners) target.removeListener(event, callback);
      window.removeListener("closed", state.detach); tracked.delete(window);
    };
    window.once("closed", state.detach);
  }
  function schedule(window, reason = "mode") {
    const state = tracked.get(window); if (!state || disposed) return;
    const mode = !!state.getInteractive();
    if (mode !== state.lastMode) {
      state.inputSeen = false; state.rendererInputSeen = false; state.rendererTypes.clear(); state.lastMode = mode;
      clearTimeout(state.mouseTimer); state.mouseTimer = null;
    }
    clearTimeout(state.timer);
    // Read the latest mode after Electron's show/bounds/frame-hint updates.
    state.timer = setTimeout(() => verify(window, !!state.getInteractive(), reason), 80);
    state.timer.unref?.();
  }
  function reportRendererInput(window, type) {
    const state = tracked.get(window);
    if (disposed || !state || !state.getInteractive() || window.isDestroyed() || !["pointerdown", "click", "wheel"].includes(type) || state.rendererTypes.has(type)) return;
    state.rendererTypes.add(type); state.rendererInputSeen = true;
    clearTimeout(state.mouseTimer); state.mouseTimer = null;
    log("overlay:input:renderer-received", { type, nativeMouseObserved: !!state.inputSeen });
  }
  return { attach, schedule, verify, reportRendererInput, dispose() {
    disposed = true;
    for (const state of [...tracked.values()]) state.detach();
    host?.dispose(); host = null;
  } };
}
module.exports = { createOverlayInput, regionSummary, matchesMode };
