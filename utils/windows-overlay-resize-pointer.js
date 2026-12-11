"use strict";

// Observe only during an explicit resize gesture. No input hook, pointer grab,
// focus request or injected input is needed to follow the cursor off-window.
function loadButtonReader() {
  const k = require("koffi"), user32 = k.load("user32.dll");
  const held = user32.func("short __stdcall GetAsyncKeyState(int key)");
  const metrics = user32.func("int __stdcall GetSystemMetrics(int index)");
  // GetAsyncKeyState reports physical buttons; respect swapped primary buttons.
  return () => !!(held(metrics(23) ? 2 : 1) & 0x8000);
}

function createTracker({ platform = process.platform, getWindow, getCursor, canTrack,
  onMove, onEnd, load = loadButtonReader, log = () => {}, warn = () => {} } = {}) {
  let active = null, timer = null, readButton;
  function stop(token, reason = "gesture-ended") {
    if (!active || token != null && active.token !== token) return;
    const old = active; active = null;
    clearInterval(timer); timer = null;
    log("overlay:resize:pointer-ended", { token: old.token, backend: "win32", reason });
  }
  function finish(reason) {
    const old = active; if (!old) return;
    stop(old.token, reason);
    onEnd(old.token, reason);
  }
  function tick() {
    const state = active; if (!state) return;
    try {
      if (getWindow() !== state.window || state.window.isDestroyed() || !state.window.isVisible() || !canTrack()) {
        finish("unavailable"); return;
      }
      if (!readButton()) {
        onMove(state.token); // Include the final pointer position on release.
        if (active === state) finish("mouse-release");
        return;
      }
      const point = getCursor();
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) { finish("invalid-cursor"); return; }
      if (point.x !== state.point.x || point.y !== state.point.y) {
        state.point = point;
        onMove(state.token);
      }
    } catch (error) {
      warn("overlay:resize:pointer-failed", { error: error.message });
      if (active === state) finish("error");
    }
  }
  return {
    start(window, token) {
      if (platform !== "win32" || !Number.isSafeInteger(token) || token < 1 ||
          !window || window !== getWindow() || window.isDestroyed() || !window.isVisible() || !canTrack()) return false;
      stop();
      try {
        readButton ||= load();
        if (!readButton()) return false;
        const point = getCursor();
        if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return false;
        active = { window, token, point };
        timer = setInterval(tick, 16); timer.unref?.();
        log("overlay:resize:pointer-started", { token, backend: "win32-button-state" });
        return true;
      } catch (error) {
        stop(); warn("overlay:resize:pointer-failed", { error: error.message }); return false;
      }
    },
    stop,
  };
}
module.exports = { createTracker };
