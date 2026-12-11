"use strict";
function createDiagnostics({ getSession, log, warn, delayMs = 120 }) {
  const tracked = new WeakSet();
  function track(window, { kind, position, display, requestedBounds, isInteractive = () => false }) {
    if (!window || tracked.has(window)) return;
    tracked.add(window);
    let timer, samples = 0;
    const report = reason => {
      if (window.isDestroyed() || samples >= 4) return;
      try {
        const session = getSession(), actual = window.getBounds();
        const matches = session.windowControl ? ["x", "y", "width", "height"].every(key => Math.abs(actual[key] - requestedBounds[key]) <= 2) : null;
        log("platform:window:placement", { kind, position, reason, ...session, requestedBounds, actualBounds: actual,
          positionMatches: matches, workArea: display?.workArea, displayBounds: display?.bounds, scaleFactor: display?.scaleFactor,
          focused: window.isFocused(), compositorVisibility: "unverified" });
        samples++;
      } catch (error) { warn("platform:window:diagnostic-failed", { kind, error: error.message }); }
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => report("mapped"), delayMs); timer.unref?.(); };
    window.on("show", schedule);
    window.on("focus", () => { if (!isInteractive()) warn("platform:window:unexpected-focus", { kind, position, ...getSession() }); });
    window.once("closed", () => clearTimeout(timer));
    if (window.isVisible()) schedule();
  }
  return { track };
}
module.exports = { createDiagnostics };
