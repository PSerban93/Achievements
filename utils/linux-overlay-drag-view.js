(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AchievementsLinuxOverlayDrag = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  function attach({ handle, api, win = window, doc = document }) {
    let interactive = false, active = null, frame = null;
    function stop() {
      const state = active; active = null;
      if (frame !== null) win.cancelAnimationFrame(frame);
      frame = null;
      if (!state) return;
      try { handle.releasePointerCapture(state.pointer); } catch {}
      if (state.token) api.endLinuxOverlayDrag(state.token);
    }
    function move() {
      if (!active?.token || frame !== null) return;
      frame = win.requestAnimationFrame(() => {
        frame = null;
        if (active?.token) api.moveLinuxOverlayDrag(active.token);
      });
    }
    handle.addEventListener("pointerdown", event => {
      if (!interactive || active || event.button !== 0 || event.isPrimary === false ||
          event.target.closest("button,a,input,select,textarea,summary,[contenteditable='true']")) return;
      event.preventDefault();
      const state = { pointer: event.pointerId, token: null }; active = state;
      try { handle.setPointerCapture(state.pointer); } catch { stop(); return; }
      Promise.resolve().then(() => api.startLinuxOverlayDrag()).then(token => {
        if (active !== state) { if (token) api.endLinuxOverlayDrag(token); return; }
        if (!token) { stop(); return; }
        state.token = token; move();
      }).catch(() => { if (active === state) stop(); });
    });
    handle.addEventListener("pointermove", event => {
      if (active?.pointer !== event.pointerId) return;
      if (!(event.buttons & 1)) stop(); else move();
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(name, event => {
      if (active?.pointer === event.pointerId) stop();
    });
    win.addEventListener("blur", stop);
    win.addEventListener("pagehide", stop);
    doc.addEventListener("visibilitychange", () => { if (doc.hidden) stop(); });
    return { setInteractive(value) { interactive = value === true; if (!interactive) stop(); }, stop };
  }
  return { attach };
});
