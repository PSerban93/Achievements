"use strict";
const Layout = require("./overlay-layout");

function attach({ window, screen, getPreferences, saveSize, getCursor = () => screen.getCursorScreenPoint(), onResizeStart = () => {}, onResizeEnd, deferResizeSave = false, onBoundsApplied, onActivity = () => {}, warn = () => {} }) {
  let interactive = false, applying = false, dirty = false, disposed = false, timer = null, drag = null, token = 0, inset = 0, sentGutter = null;
  let scale = Layout.normalizeScale(getPreferences()?.overlayScale), preview = null;
  let size = Layout.normalizeSize(getPreferences()?.overlayWindowSize) || { width: 450, height: 950 };
  const listeners = [];
  const alive = () => !disposed && !window.isDestroyed();
  const workArea = bounds => screen.getDisplayMatching(bounds).workArea;
  const effectiveScale = () => preview ?? scale;
  const panelBounds = () => Layout.insetBounds(window.getBounds(), inset);
  const nextInset = (bounds = window.getBounds()) => {
    if (!interactive) return 0;
    const work = workArea(bounds);
    return Math.max(0, Math.min(Layout.resizeInset(effectiveScale()), Math.floor((Math.min(work.width, work.height) - 1) / 2)));
  };
  const panelWorkArea = bounds => {
    const work = workArea(bounds);
    // Keep the external handles reachable even when the panel touches a screen edge.
    return Layout.insetBounds(work, nextInset(bounds));
  };
  const same = (a, b) => ["x", "y", "width", "height"].every(key => a[key] === b[key]);
  const listen = (target, name, fn) => { target.on(name, fn); listeners.push([target, name, fn]); };

  function policy() {
    if (!alive()) return;
    if (window.isResizable() !== interactive) window.setResizable(interactive);
    if (interactive) {
      const limits = Layout.limits(panelWorkArea(window.getBounds()), effectiveScale());
      window.setMinimumSize(limits.minWidth + 2 * inset, limits.minHeight + 2 * inset);
      window.setMaximumSize(limits.maxWidth + 2 * inset, limits.maxHeight + 2 * inset);
    }
  }
  function sendLayout() {
    const gutter = inset / (effectiveScale() / 100);
    if (gutter === sentGutter) return;
    window.webContents.send?.("overlay:layout", { gutter });
    sentGutter = gutter;
  }
  function apply(panel) {
    if (!alive()) return;
    const fitted = Layout.fit(panel, panelWorkArea(panel), effectiveScale());
    const padding = nextInset(panel);
    const bounds = Layout.outsetBounds(fitted, padding);
    const geometryChanged = !same(window.getBounds(), bounds), wasResizable = window.isResizable();
    applying = true;
    try {
      inset = padding;
      // A non-resizable Windows window otherwise retains its old size limits.
      if (geometryChanged) {
        onResizeStart();
        window.setMinimumSize(1, 1);
        window.setMaximumSize(10000, 10000);
        window.setBounds(bounds, false);
      }
      policy();
      if (geometryChanged || wasResizable !== window.isResizable()) onBoundsApplied?.(bounds);
      sendLayout();
    } finally { applying = false; }
  }
  function persist() {
    clearTimeout(timer); timer = null;
    if (!dirty || !alive() || deferResizeSave && drag) return;
    dirty = false;
    size = Layout.normalizeSize(panelBounds());
    try { saveSize(size); } catch (error) { warn("overlay:layout:save-failed", { error: error.message }); }
  }
  function changed() {
    dirty = true;
    clearTimeout(timer); timer = null;
    if (!deferResizeSave || !drag) { timer = setTimeout(persist, 250); timer.unref?.(); }
    onActivity();
  }
  function endResize() {
    const previous = drag;
    drag = null;
    if (previous) onResizeEnd?.(previous.token);
    persist();
  }
  function refresh() {
    if (!alive()) return;
    endResize();
    const bounds = panelBounds();
    const prefs = getPreferences();
    scale = Layout.normalizeScale(prefs?.overlayScale);
    size = Layout.normalizeSize(prefs?.overlayWindowSize) || { width: 450, height: 950 };
    window.webContents.setZoomMode("isolated");
    window.webContents.setZoomFactor(effectiveScale() / 100);
    apply({ ...bounds, ...size });
  }
  listen(window, "will-resize", (event, bounds) => {
    if (applying || !alive()) return;
    if (!interactive) { event.preventDefault(); return; }
    onResizeStart();
    const panel = Layout.insetBounds(bounds, inset);
    const fittedPanel = Layout.fit(panel, panelWorkArea(bounds), effectiveScale());
    const fitted = Layout.outsetBounds(fittedPanel, inset);
    if (!same(bounds, fitted)) { event.preventDefault(); apply(fittedPanel); }
    else onBoundsApplied?.(bounds);
    changed();
  });
  listen(window, "resize", () => { if (!applying && interactive && dirty) changed(); });
  listen(window, "resized", persist);
  listen(window, "hide", endResize);
  listen(window, "blur", endResize);
  listen(window, "close", deferResizeSave ? endResize : persist);
  listen(window.webContents, "did-finish-load", () => { sentGutter = null; refresh(); });
  const displayChanged = () => { if (alive()) refresh(); };
  listen(screen, "display-metrics-changed", displayChanged);
  listen(screen, "display-removed", displayChanged);
  const dispose = () => {
    if (disposed) return;
    endResize(); disposed = true;
    clearTimeout(timer);
    for (const [target, event, fn] of listeners) target.removeListener(event, fn);
    window.removeListener("closed", dispose);
  };
  window.once("closed", dispose);
  refresh();
  return {
    refresh,
    setInteractive(value) {
      if (!alive()) return;
      if (interactive === (value === true)) { policy(); return; }
      if (!value) endResize();
      const panel = panelBounds();
      interactive = value === true;
      apply({ ...panel, ...size });
    },
    previewScale(value) { preview = value == null ? null : Layout.normalizeScale(value); refresh(); },
    beginResize(direction = "se") {
      if (!alive() || !interactive || !window.isVisible()) return null;
      if (!Layout.normalizeResizeDirection(direction)) return null;
      endResize(); onResizeStart(); onActivity();
      drag = { token: ++token, direction, point: getCursor(), bounds: panelBounds() };
      return drag.token;
    },
    moveResize(value) {
      if (!alive() || !interactive || !window.isVisible() || !drag || drag.token !== value) return;
      const point = getCursor(), bounds = drag.bounds;
      if (![point?.x, point?.y].every(Number.isFinite)) return;
      const next = Layout.resizeBounds(bounds, drag.direction, point.x - drag.point.x, point.y - drag.point.y, panelWorkArea(bounds), effectiveScale());
      if (!next) return;
      apply(next);
      changed();
    },
    endResize(value) { if (drag?.token === value) endResize(); },
    getPanelBounds: panelBounds,
    getInset: () => inset,
    dispose,
  };
}
module.exports = { attach };
