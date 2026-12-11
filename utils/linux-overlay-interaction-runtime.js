"use strict";
// Native ownership and inactivity deadlines live in the utility process too.
// Parent heartbeat traffic never counts as user activity.
function createRuntime({ native, send, now = Date.now }) {
  let session = null, disposed = false;
  function stop(reason = "stopped") {
    if (!session) return;
    const old = session; session = null;
    native.release();
    send({ type: "stopped", token: old.token, reason });
  }
  return {
    start({ token, bindings }) {
      if (disposed || session) throw new Error("Linux overlay interaction is already active");
      if (!Number.isSafeInteger(token) || !Array.isArray(bindings) || bindings.length > 128 ||
          bindings.some(b => !b || typeof b.id !== "string" || b.id.length > 100 || !Number.isInteger(b.symbol) || !Number.isInteger(b.modifiers))) throw new Error("Invalid overlay interaction bindings");
      session = { token, bindings: native.resolveBindings(bindings), started: now(),
        lastActivity: now(), phase: "acquiring", armed: new Map(), lastBuiltin: new Map(), lastHeartbeat: 0,
        lastKeyActivity: 0, focus: native.focus(), lastFocusCheck: 0 };
    },
    activity(token) { if (session?.token === token) session.lastActivity = now(); },
    startResizePointer({ token, resizeToken }) {
      if (session?.token !== token) return;
      if (!Number.isSafeInteger(resizeToken) || resizeToken < 1) throw new Error("Invalid overlay resize token");
      session.resizePointer = { token: resizeToken, point: null };
    },
    stopResizePointer({ token, resizeToken }) {
      if (session?.token === token && session.resizePointer?.token === resizeToken) session.resizePointer = null;
    },
    stop,
    tick() {
      if (!session || disposed) return;
      const s = session, time = now();
      if (s.phase === "acquiring") {
        if (time - s.started >= 1500) { stop("acquisition-timeout"); return; }
        const status = native.acquire();
        if (status !== 0) { if (![1, 4].includes(status)) stop(`grab-rejected-${status}`); return; }
        s.phase = "active"; s.lastActivity = time;
        send({ type: "acquired", token: s.token, focusBefore: s.focus, focusAfter: native.focus() });
      }
      for (const event of native.poll()) {
        s.lastActivity = time;
        if (time - s.lastKeyActivity >= 100) { s.lastKeyActivity = time; send({ type: "activity", token: s.token }); }
        if (event.pressed) {
          const match = s.bindings.find(b => b.codes.includes(event.code) && b.modifiers === event.modifiers);
          if (match) {
            if (["interaction", "escape", "toggle"].includes(match.id)) s.armed.set(event.code, match.id);
            else if (time - (s.lastBuiltin.get(match.id) ?? -Infinity) >= 200) {
              s.lastBuiltin.set(match.id, time); send({ type: "action", token: s.token, action: match.id });
            }
          }
        } else {
          const action = s.armed.get(event.code); s.armed.delete(event.code);
          if (action) {
            if (["interaction", "escape", "toggle"].includes(action)) stop(action);
            send({ type: "action", token: s.token, action });
            if (!session) return;
          }
        }
      }
      // Read only while a resize gesture is active. Renderer pointer capture
      // can be lost when X11 resizes its native window or the cursor outruns it.
      // XQueryPointer observes the actual button state without grabbing the
      // pointer, activating the overlay or changing the game's input focus.
      if (s.resizePointer) {
        const resize = s.resizePointer, point = native.pointer();
        if (!point.pressed) {
          s.resizePointer = null;
          send({ type: "resize-pointer", token: s.token, resizeToken: resize.token, pressed: false });
        } else if (!resize.point || point.x !== resize.point.x || point.y !== resize.point.y) {
          resize.point = point; s.lastActivity = time;
          send({ type: "resize-pointer", token: s.token, resizeToken: resize.token, pressed: true });
          if (time - s.lastKeyActivity >= 100) { s.lastKeyActivity = time; send({ type: "activity", token: s.token }); }
        }
      }
      if (time - s.lastActivity >= 15000) { stop("inactivity"); return; }
      if (time - s.lastFocusCheck >= 500) {
        s.lastFocusCheck = time;
        // Release if the user selects a different application. Do not restore
        // focus ourselves and do not force the game back to the foreground.
        if (s.focus > 1 && native.focus() !== s.focus) { stop("foreground-changed"); return; }
      }
      if (time - s.lastHeartbeat >= 500) { s.lastHeartbeat = time; send({ type: "heartbeat", token: s.token }); }
    },
    dispose() { if (disposed) return; disposed = true; try { stop("dispose"); } finally { native.close(); } },
  };
}
module.exports = { createRuntime };
