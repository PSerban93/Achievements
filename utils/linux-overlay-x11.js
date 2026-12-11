"use strict";

// XCB uses checked requests: a stale/destroyed XID returns an error rather
// than invoking Xlib's process-wide fatal error handler. No focus/WM changes.
function loadX11() {
  const koffi = require("koffi");
  const xcb = koffi.load("libxcb.so.1"), shape = koffi.load("libxcb-shape.so.0");
  const cookie = koffi.struct({ sequence: "uint32_t" });
  const rectangle = koffi.struct({ x: "int16_t", y: "int16_t", width: "uint16_t", height: "uint16_t" });
  const geometry = koffi.struct({ response_type: "uint8_t", depth: "uint8_t", sequence: "uint16_t", length: "uint32_t",
    root: "uint32_t", x: "int16_t", y: "int16_t", width: "uint16_t", height: "uint16_t", border_width: "uint16_t", pad: koffi.array("uint8_t", 2) });
  const version = koffi.struct({ response_type: "uint8_t", pad: "uint8_t", sequence: "uint16_t", length: "uint32_t", major: "uint16_t", minor: "uint16_t" });
  // Resolve in the process namespace: Chromium can interpose malloc/free.
  // Calling libc.free directly can release a pointer through the wrong allocator.
  const free = koffi.load(null).func("void free(void *pointer)");
  const connect = xcb.func("void *xcb_connect(const char *name, _Out_ int *screen)");
  const close = xcb.func("void xcb_disconnect(void *connection)");
  const connectionError = xcb.func("int xcb_connection_has_error(void *connection)");
  const requestCheck = xcb.func("xcb_request_check", "void *", ["void *", cookie]);
  const getGeometry = xcb.func("xcb_get_geometry", cookie, ["void *", "uint32_t"]);
  const geometryReply = xcb.func("xcb_get_geometry_reply", "void *", ["void *", cookie, koffi.out(koffi.pointer("void *"))]);
  const getVersion = shape.func("xcb_shape_query_version", cookie, ["void *"]);
  const versionReply = shape.func("xcb_shape_query_version_reply", "void *", ["void *", cookie, koffi.out(koffi.pointer("void *"))]);
  const getRectangles = shape.func("xcb_shape_get_rectangles", cookie, ["void *", "uint32_t", "uint8_t"]);
  const rectanglesReply = shape.func("xcb_shape_get_rectangles_reply", "void *", ["void *", cookie, koffi.out(koffi.pointer("void *"))]);
  const rectanglesLength = shape.func("int xcb_shape_get_rectangles_rectangles_length(const void *reply)");
  const rectanglesData = shape.func("void *xcb_shape_get_rectangles_rectangles(const void *reply)");
  const resetInput = shape.func("xcb_shape_mask_checked", cookie, ["void *", "uint8_t", "uint8_t", "uint32_t", "int16_t", "int16_t", "uint32_t"]);
  const emptyInput = shape.func("xcb_shape_rectangles_checked", cookie, ["void *", "uint8_t", "uint8_t", "uint8_t", "uint32_t", "int16_t", "int16_t", "uint32_t", "void *"]);
  let connection;
  function check(error) {
    if (error) {
      let code;
      try { code = koffi.decode(error, "uint8_t", 2)[1]; } finally { free(error); }
      throw new Error(`X11 input request failed (code ${code})`);
    }
    if (connectionError(connection)) throw new Error("X11 input connection was lost");
  }
  function reply(request, receive, decode) {
    const error = [null]; let data;
    try {
      data = receive(connection, request, error);
      check(error[0]);
      if (!data) throw new Error("X11 input request returned no reply");
      return decode(data);
    } finally { if (data) free(data); }
  }
  return {
    open(display) {
      connection = connect(display, [0]);
      try {
        if (!connection || connectionError(connection)) throw new Error("Cannot connect to X11 for overlay input verification");
        const v = reply(getVersion(connection), versionReply, pointer => koffi.decode(pointer, version));
        if (v.major < 1 || v.major === 1 && v.minor < 1) throw new Error("X11 SHAPE 1.1 input regions are unavailable");
      } catch (error) { this.close(); throw error; }
    },
    read(id) {
      const bounds = reply(getGeometry(connection, id), geometryReply, pointer => koffi.decode(pointer, geometry));
      const rectangles = reply(getRectangles(connection, id, 2), rectanglesReply, pointer => {
        const count = rectanglesLength(pointer);
        if (count < 0 || count > 512) throw new Error("Unexpected X11 overlay input rectangle count");
        return count ? koffi.decode(rectanglesData(pointer), rectangle, count) : [];
      });
      return { width: bounds.width, height: bounds.height, rectangles };
    },
    repair(id, interactive) {
      // ShapeInput=2, ShapeSet=0. None restores default input, not visual shape.
      const request = interactive ? resetInput(connection, 0, 2, id, 0, 0, 0) : emptyInput(connection, 0, 2, 0, id, 0, 0, 0, null);
      check(requestCheck(connection, request));
    },
    close() { if (connection) close(connection); connection = null; },
  };
}

function regionSummary({ width, height, rectangles }) {
  if (!(width > 0 && height > 0)) throw new Error("Invalid native overlay dimensions");
  const clipped = rectangles.map(r => ({ x: Math.max(0, r.x), y: Math.max(0, r.y),
    right: Math.min(width, r.x + r.width), bottom: Math.min(height, r.y + r.height) })).filter(r => r.right > r.x && r.bottom > r.y);
  const ys = [...new Set(clipped.flatMap(r => [r.y, r.bottom]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 1; i < ys.length; i++) {
    const spans = clipped.filter(r => r.y <= ys[i - 1] && r.bottom >= ys[i]).sort((a, b) => a.x - b.x);
    let end = 0, covered = 0;
    for (const r of spans) { covered += Math.max(0, r.right - Math.max(end, r.x)); end = Math.max(end, r.right); }
    area += covered * (ys[i] - ys[i - 1]);
  }
  return { width, height, rectangles: rectangles.length, area, coverage: area / (width * height),
    center: clipped.some(r => r.x <= width / 2 && r.right > width / 2 && r.y <= height / 2 && r.bottom > height / 2) };
}
const matchesMode = (region, interactive) => interactive ? region.center && region.coverage >= 0.9 : region.area <= 1;

function createVerifier({ load = loadX11, stage = () => {} } = {}) {
  let native;
  return {
    verify({ windowId, interactive, reason, display }) {
      if (!Number.isInteger(windowId) || windowId < 1 || windowId > 0xffffffff || typeof interactive !== "boolean") throw new Error("Invalid X11 input request");
      if (!native) {
        stage("native-load"); native = load();
        stage("native-open"); native.open(display);
      }
      stage("native-read");
      const before = regionSummary(native.read(windowId));
      const repaired = !matchesMode(before, interactive);
      if (repaired) { stage("native-repair"); native.repair(windowId, interactive); }
      const after = repaired ? regionSummary(native.read(windowId)) : { ...before };
      return { interactive, reason, windowId: String(windowId), verified: matchesMode(after, interactive), repaired, before, after };
    },
    dispose() { native?.close(); native = null; },
  };
}
module.exports = { loadX11, createVerifier, regionSummary, matchesMode };
