"use strict";
function loadX11() {
  const lib = require("koffi").load("libX11.so.6");
  return { open: lib.func("void *XOpenDisplay(const char *name)"), close: lib.func("int XCloseDisplay(void *display)"),
    atom: lib.func("unsigned long XInternAtom(void *display, const char *name, int onlyIfExists)"),
    change: lib.func("int XChangeProperty(void *display, unsigned long window, unsigned long property, unsigned long type, int format, int mode, const unsigned long *data, int count)"),
    flush: lib.func("int XFlush(void *display)") };
}
function createGamescope({ platform = process.platform, env = process.env, load = loadX11, log = () => {} } = {}) {
  let state, disposed = false;
  function connect() {
    if (state) return state;
    state = { active: false };
    if (disposed || platform !== "linux" || !env.DISPLAY) return state;
    let x, display;
    try {
      x = load(); display = x.open(env.DISPLAY);
      if (!display) return state;
      if (!x.atom(display, "GAMESCOPE_FOCUSABLE_APPS", 1)) { x.close(display); return state; }
      state = { active: true, x, display, overlay: x.atom(display, "GAMESCOPE_EXTERNAL_OVERLAY", 0) };
      log("platform:gamescope:ready", {});
    } catch (error) { if (display) try { x.close(display); } catch {} log("platform:gamescope:unavailable", { error: error.message }); }
    return state;
  }
  return {
    active: () => connect().active,
    mark(window) {
      const s = connect();
      if (!s.active || !window || window.isDestroyed()) return false;
      const handle = window.getNativeWindowHandle();
      if (!Buffer.isBuffer(handle) || handle.length < 4) return false;
      const id = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));
      if (!id || id > BigInt(Number.MAX_SAFE_INTEGER)) return false;
      s.x.change(s.display, Number(id), s.overlay, 6, 32, 0, [1], 1); s.x.flush(s.display); return true;
    },
    dispose() { disposed = true; if (state?.display) state.x.close(state.display); state = { active: false }; },
  };
}
module.exports = { createGamescope };
