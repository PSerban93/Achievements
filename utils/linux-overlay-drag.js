"use strict";

// Linux uses renderer pointer capture instead of the Windows global mouse hook.
function createDrag({ getWindow, eligible, getCursor, getAnchor = window => window.getBounds(), onStart = () => {}, log = () => {} }) {
  let active = null, serial = 0;
  const owns = (event, win) => win && !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame === event.sender.mainFrame;
  function stop(reason = "ended") {
    if (!active) return;
    active = null;
    log("overlay:drag:ended", { reason });
  }
  function start(event) {
    const win = getWindow();
    if (!owns(event, win)) return null;
    const point = getCursor();
    if (!eligible(point)) return null;
    onStart(win);
    const bounds = win.getBounds();
    const token = ++serial;
    active = { win, token, x: point.x - bounds.x, y: point.y - bounds.y };
    log("overlay:drag:started", { backend: "renderer-pointer" });
    return token;
  }
  function move(event, token) {
    const state = active, win = getWindow();
    if (!state || state.token !== token || state.win !== win || !owns(event, win)) return;
    // Eligibility includes visibility and interaction mode. During a drag the
    // pointer can leave the header, so check mode separately via its anchor.
    const anchor = getAnchor(win);
    if (!anchor || !eligible({ x: anchor.x, y: anchor.y })) { stop("unavailable"); return; }
    const point = getCursor();
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return;
    win.setPosition(Math.round(point.x - state.x), Math.round(point.y - state.y), false);
  }
  function end(event, token) {
    if (active?.token === token && owns(event, active.win)) stop();
  }
  return { start, move, end, stop };
}
module.exports = { createDrag };
