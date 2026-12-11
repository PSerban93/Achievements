"use strict";

// KWin can place special windows when mapped, after the constructor position.
// Bounded reconciliation covers mapping/configure delays. KDE's native window
// type avoids OSD recentering during resize; timers are not a resize strategy.
// An explicit header drag cancels pending reconciliation.
function createPlacement({ platform = process.platform, env = process.env, getSession,
  log = () => {}, warn = () => {} } = {}) {
  const windows = new WeakMap();
  const supported = () => platform === "linux" && env.ACHIEVEMENTS_LINUX_OVERLAY_LEGACY !== "1" &&
    /kde|plasma/i.test(`${env.XDG_CURRENT_DESKTOP || ""} ${env.DESKTOP_SESSION || ""}`) && getSession?.().backend === "x11";
  function cancel(window) {
    const state = windows.get(window); if (!state) return;
    for (const timer of state.timers) clearTimeout(timer);
    state.timers = [];
  }
  const position = bounds => Number.isFinite(bounds?.x) && Number.isFinite(bounds?.y)
    ? { x: Math.round(bounds.x), y: Math.round(bounds.y) } : null;
  const matches = (a, b) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;
  function reconcile(window, requested, reason = "resize") {
    const state = windows.get(window), target = position(requested);
    if (!state || !target) return;
    cancel(window);
    state.target = target;
    if (window.isDestroyed() || !window.isVisible()) return;
    for (const [index, delay] of [0, 75, 200, 500, 1000].entries()) {
      const timer = setTimeout(() => {
        if (window.isDestroyed() || !window.isVisible()) { cancel(window); return; }
        try {
          const actual = position(window.getBounds());
          if (!actual) return;
          if (!matches(actual, state.target)) {
            window.setPosition(state.target.x, state.target.y, false);
            log("overlay:placement:restored", { requested: state.target, actual, delayMs: delay, reason });
          }
          if (index === 4) {
            const result = position(window.getBounds());
            if (result && !matches(result, state.target)) warn("overlay:placement:unconfirmed", { requested: state.target, actual: result, reason });
            state.timers = [];
          }
        } catch (error) { cancel(window); warn("overlay:placement:failed", { error: error.message, reason }); }
      }, delay);
      timer.unref?.(); state.timers.push(timer);
    }
  }
  return {
    cancel,
    reconcile,
    attach(window, requested) {
      if (!supported() || windows.has(window)) return;
      const target = position(requested); if (!target) return;
      const state = { target, timers: [] }; windows.set(window, state);
      window.on("show", () => reconcile(window, state.target, "show"));
      window.on("hide", () => {
        try {
          const actual = position(window.getBounds());
          // A rapid hide during initial compositor placement must not save its
          // temporary centered coordinates as the user's requested position.
          if (actual && (!state.timers.length || matches(actual, state.target))) state.target = actual;
        } catch {}
        cancel(window);
      });
      window.on("will-move", () => cancel(window));
      window.once("closed", () => { cancel(window); windows.delete(window); });
    },
  };
}
module.exports = { createPlacement };
