"use strict";
(function (root) {
  function attach({ handle, handles = handle ? [handle] : [], container, api, nativePointer = false, win = window, doc = document }) {
    const targets = Array.from(handles);
    api.on?.("overlay:layout", payload => {
      const gutter = Number(payload?.gutter);
      if (Number.isFinite(gutter) && gutter >= 0 && gutter <= 64) {
        doc.documentElement.style.setProperty("--overlay-resize-gutter", `${gutter}px`);
      }
    });
    let interactive = false, active = null, frame = null;
    if (nativePointer) api.on?.("overlay:resize:ended", payload => {
      if (!active) return;
      if (active.token === payload?.token) stop();
      else if (active.token == null) active.endedToken = payload?.token;
    });
    function stop(flush = false) {
      const state = active; active = null;
      if (frame !== null) win.cancelAnimationFrame(frame);
      frame = null;
      if (!state) return;
      try { state.handle.releasePointerCapture(state.pointer); } catch {}
      if (state.token) { if (flush === true) api.moveOverlayResize(state.token); api.endOverlayResize(state.token); }
    }
    for (const handle of targets) {
      handle.addEventListener("pointerdown", event => {
        if (!interactive || active || event.button !== 0 || event.isPrimary === false) return;
        event.preventDefault();
        const state = { pointer: event.pointerId, token: null, handle }; active = state;
        try { handle.setPointerCapture(state.pointer); } catch {
          if (!nativePointer) { stop(); return; }
          state.captureLost = true;
        }
        Promise.resolve().then(() => api.startOverlayResize(handle.dataset.resizeDirection || "se")).then(result => {
          const native = nativePointer && result?.nativePointer === true;
          const token = native ? result.token : result;
          if (active !== state) { if (token) api.endOverlayResize(token); return; }
          if (!token) { stop(); return; }
          state.token = token;
          state.native = native;
          if (state.endedToken === token || state.captureLost && !native) stop();
        }).catch(() => { if (active === state) stop(); });
      });
      handle.addEventListener("pointermove", event => {
        if (active?.handle !== handle || active.pointer !== event.pointerId) return;
        if (active.native) return; // Native tracking remains authoritative outside the window.
        if (!(event.buttons & 1)) { stop(true); return; }
        if (!active.token || frame !== null) return;
        frame = win.requestAnimationFrame(() => { frame = null; if (active?.token) api.moveOverlayResize(active.token); });
      });
      for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(name, event => {
        if (active?.handle !== handle || active.pointer !== event.pointerId) return;
        if (nativePointer && name !== "pointerup") {
          if (active.native) return;
          if (active.token == null) { active.captureLost = true; return; }
        }
        stop(name === "pointerup");
      });
    }
    win.addEventListener("blur", stop);
    win.addEventListener("pagehide", stop);
    doc.addEventListener("visibilitychange", () => { if (doc.hidden) stop(); });
    function setInteractive(value) {
      interactive = value === true;
      if (container) container.hidden = !interactive;
      for (const handle of targets) handle.hidden = !interactive;
      if (!interactive) stop();
    }
    setInteractive(false);
    return { setInteractive, stop };
  }
  root.OverlayResizeView = { attach };
})(typeof globalThis !== "undefined" ? globalThis : this);
