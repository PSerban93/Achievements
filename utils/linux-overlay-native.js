"use strict";
// Called ONLY inside the Linux utility process. No application/logging imports.
// Mirror the validated Xlib probe, using the already bundled Koffi dependency.
function openNative() {
  if (process.platform !== "linux") throw new Error("Linux overlay native input is Linux-only");
  const k = require("koffi"), lib = k.load("libX11.so.6");
  const hints = k.struct({ flags: "long", input: "int", initial_state: "int", icon_pixmap: "ulong",
    icon_window: "ulong", icon_x: "int", icon_y: "int", icon_mask: "ulong", window_group: "ulong" });
  const key = k.struct({ type: "int", serial: "ulong", send_event: "int", display: "void *",
    window: "ulong", root: "ulong", subwindow: "ulong", time: "ulong", x: "int", y: "int",
    x_root: "int", y_root: "int", state: "uint", keycode: "uint", same_screen: "int" });
  if (k.sizeof("long") === 8 && (k.sizeof(hints) !== 56 || k.sizeof(key) !== 96)) throw new Error("Unsupported Xlib structure layout");
  const open = lib.func("void *XOpenDisplay(const char *name)"), close = lib.func("int XCloseDisplay(void *d)");
  const rootWindow = lib.func("ulong XDefaultRootWindow(void *d)");
  const free = lib.func("int XFree(void *p)");
  const intern = lib.func("ulong XInternAtom(void *d, const char *name, int onlyExisting)");
  const getHints = lib.func("void *XGetWMHints(void *d, ulong w)");
  const setHints = lib.func("XSetWMHints", "int", ["void *", "ulong", k.pointer(hints)]);
  const getProtocols = lib.func("XGetWMProtocols", "int", ["void *", "ulong", k.out(k.pointer("void *")), k.out(k.pointer("int"))]);
  const setProtocols = lib.func("int XSetWMProtocols(void *d, ulong w, const ulong *protocols, int count)");
  const change = lib.func("int XChangeProperty(void *d, ulong w, ulong property, ulong type, int format, int mode, const ulong *values, int count)");
  const getProperty = lib.func("int XGetWindowProperty(void *d, ulong w, ulong property, long offset, long length, int remove, ulong requestedType, _Out_ ulong *actualType, _Out_ int *format, _Out_ ulong *count, _Out_ ulong *remaining, _Out_ void **values)");
  const sync = lib.func("int XSync(void *d, int discard)");
  const focusQuery = lib.func("int XGetInputFocus(void *d, _Out_ ulong *focus, _Out_ int *revert)");
  const pointerQuery = lib.func("int XQueryPointer(void *d, ulong w, _Out_ ulong *root, _Out_ ulong *child, _Out_ int *rootX, _Out_ int *rootY, _Out_ int *windowX, _Out_ int *windowY, _Out_ uint *mask)");
  const grab = lib.func("int XGrabKeyboard(void *d, ulong w, int ownerEvents, int pointerMode, int keyboardMode, ulong time)");
  const ungrab = lib.func("int XUngrabKeyboard(void *d, ulong time)");
  const flush = lib.func("int XFlush(void *d)");
  const pending = lib.func("int XPending(void *d)");
  const next = lib.func("int XNextEvent(void *d, void *event)");
  const keycodes = lib.func("int XDisplayKeycodes(void *d, _Out_ int *min, _Out_ int *max)");
  const mapping = lib.func("void *XGetKeyboardMapping(void *d, uint8_t first, int count, _Out_ int *perKey)");
  let display = open(null), owned = false;
  if (!display) throw new Error("Cannot open X11 display for overlay interaction");
  const events = Buffer.alloc(24 * k.sizeof("long"));
  function protocols(w) {
    const ptr = [null], count = [0];
    try {
      if (!getProtocols(display, w, ptr, count)) return [];
      if (count[0] < 0 || count[0] > 256) throw new Error("Invalid overlay WM protocol count");
      return count[0] ? Array.from(k.decode(ptr[0], "ulong", count[0]), Number) : [];
    } finally { if (ptr[0]) free(ptr[0]); }
  }
  function readHints(w) {
    const ptr = getHints(display, w);
    // WM_HINTS is optional before mapping; the Python probe also creates it
    // from zeroed hints when absent, then verifies the explicit InputHint.
    if (!ptr) return k.decode(Buffer.alloc(k.sizeof(hints)), hints);
    try { return k.decode(ptr, hints); } finally { free(ptr); }
  }
  const api = {
    configure({ windowId, kde }) {
      if (!Number.isInteger(windowId) || windowId < 1 || windowId > 0xffffffff) throw new Error("Invalid overlay XID");
      const before = readHints(windowId), original = protocols(windowId);
      const takeFocus = Number(intern(display, "WM_TAKE_FOCUS", 1));
      const retained = original.filter(value => value !== takeFocus);
      if (!setHints(display, windowId, { ...before, flags: Number(before.flags) | 1, input: 0 })) throw new Error("Could not apply passive overlay focus hints");
      if (retained.length !== original.length && !setProtocols(display, windowId, retained, retained.length)) throw new Error("Could not update overlay protocols");
      change(display, windowId, intern(display, "_NET_WM_USER_TIME", 0), 6, 32, 0, [0], 1);
      // KWin recenters OSD windows on EVERY size change, even with an explicit
      // position. Critical notifications occupy a layer above fullscreen games
      // without that resize placement rule. Keep the same passive focus hints
      // and root keyboard capture in both modes; never switch types mid-drag.
      const windowType = kde ? "_KDE_NET_WM_WINDOW_TYPE_CRITICAL_NOTIFICATION" : null;
      const typeProperty = kde ? intern(display, "_NET_WM_WINDOW_TYPE", 0) : 0;
      const typeAtom = kde ? intern(display, windowType, 0) : 0;
      if (kde) change(display, windowId, typeProperty, 4, 32, 0, [typeAtom], 1);
      sync(display, 0);
      if (kde) {
        const actualType = [0], format = [0], count = [0], remaining = [0], values = [null];
        try {
          const status = getProperty(display, windowId, typeProperty, 0, 1, 0, 4, actualType, format, count, remaining, values);
          if (status !== 0 || actualType[0] !== 4 || format[0] !== 32 || count[0] !== 1 || remaining[0] !== 0 || !values[0] ||
              Number(k.decode(values[0], "ulong")) !== Number(typeAtom)) throw new Error("Overlay stacking type verification failed");
        } finally { if (values[0]) free(values[0]); }
      }
      const after = readHints(windowId), actual = protocols(windowId);
      if (after.input !== 0 || Number(after.flags) !== (Number(before.flags) | 1) ||
          Object.keys(before).some(key => !["flags", "input"].includes(key) && before[key] !== after[key]) ||
          JSON.stringify(actual) !== JSON.stringify(retained)) throw new Error("Overlay passive focus verification failed");
      return { verified: true, windowId, windowType: windowType || "notification" };
    },
    resolveBindings(bindings) {
      const min = [0], max = [0], count = [0]; keycodes(display, min, max);
      if (min[0] < 8 || max[0] > 255 || max[0] < min[0]) throw new Error("Invalid X11 keycode range");
      const ptr = mapping(display, min[0], max[0] - min[0] + 1, count);
      try {
        if (!ptr || count[0] < 1 || count[0] > 64) throw new Error("Invalid X11 keyboard mapping");
        const values = Array.from(k.decode(ptr, "ulong", (max[0] - min[0] + 1) * count[0]), Number);
        return bindings.map(binding => {
          const codes = [];
          for (let code = min[0]; code <= max[0]; code++) {
            if (values.slice((code - min[0]) * count[0], (code - min[0] + 1) * count[0]).some(symbol =>
              symbol === binding.symbol || binding.alternatives?.includes(symbol))) codes.push(code);
          }
          if (!codes.length && binding.required) throw new Error(`Overlay shortcut is unavailable in X11 keyboard mapping: ${binding.normalized}`);
          return { ...binding, codes };
        });
      } finally { if (ptr) free(ptr); }
    },
    focus() { const value = [0]; focusQuery(display, value, [0]); return Number(value[0]); },
    pointer() {
      const x = [0], y = [0], mask = [0];
      const sameScreen = pointerQuery(display, rootWindow(display), [0], [0], x, y, [0], [0], mask);
      return { x: x[0], y: y[0], pressed: !!sameScreen && !!(mask[0] & 256) };
    },
    acquire() { const status = grab(display, rootWindow(display), 0, 1, 1, 0); owned = status === 0; return status; },
    poll() {
      const result = [];
      for (let i = 0; i < 64 && pending(display); i++) {
        next(display, events);
        const type = events.readInt32LE(0);
        if (type === 2 || type === 3) { const e = k.decode(events, key); result.push({ pressed: type === 2, code: e.keycode, modifiers: e.state & 77 }); }
      }
      return result;
    },
    release() { if (display && owned) { ungrab(display, 0); flush(display); owned = false; } },
    close() { if (!display) return; try { api.release(); } finally { close(display); display = null; } },
  };
  return api;
}
module.exports = { openNative };
