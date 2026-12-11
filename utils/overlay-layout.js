"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.OverlayLayout = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const finite = value => (typeof value === "number" || typeof value === "string" && value.trim()) && Number.isFinite(Number(value));
  function normalizeScale(value) {
    return finite(value) ? Math.round(Math.max(75, Math.min(150, Number(value)))) : 100;
  }
  function normalizeSize(value) {
    if (!value || !finite(value.width) || !finite(value.height) || Number(value.width) <= 0 || Number(value.height) <= 0) return null;
    return { width: Math.round(Math.max(1, Math.min(10000, Number(value.width)))), height: Math.round(Math.max(1, Math.min(10000, Number(value.height)))) };
  }
  function limits(work, scale) {
    const factor = normalizeScale(scale) / 100;
    return { minWidth: Math.min(work.width, Math.ceil(380 * factor)), minHeight: Math.min(work.height, Math.ceil(420 * factor)),
      maxWidth: work.width, maxHeight: work.height };
  }
  function fit(bounds, work, scale = 100) {
    const { minWidth, minHeight, maxWidth, maxHeight } = limits(work, scale);
    const clamp = (value, min, max) => Math.round(Math.max(min, Math.min(max, finite(value) ? Number(value) : min)));
    const width = clamp(bounds.width, minWidth, maxWidth), height = clamp(bounds.height, minHeight, maxHeight);
    return { x: clamp(bounds.x, work.x, work.x + work.width - width), y: clamp(bounds.y, work.y, work.y + work.height - height), width, height };
  }
  function initialBounds(preferences, work) {
    const size = normalizeSize(preferences?.overlayWindowSize) || { width: 450, height: 950 };
    return fit({ ...size, x: work.x + work.width - size.width - 20, y: work.y + 20 }, work, preferences?.overlayScale);
  }
  function normalizeResizeDirection(value) {
    return ["n", "ne", "e", "se", "s", "sw", "w", "nw"].includes(value) ? value : null;
  }
  function resizeBounds(bounds, direction, dx, dy, work, scale = 100) {
    if (!normalizeResizeDirection(direction) || !Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    const origin = fit(bounds, work, scale), minimum = limits(work, scale);
    let left = origin.x, right = left + origin.width, top = origin.y, bottom = top + origin.height;
    const clamp = (value, min, max) => Math.round(Math.max(min, Math.min(max, value)));
    if (direction.includes("w")) left = clamp(left + dx, work.x, right - minimum.minWidth);
    if (direction.includes("e")) right = clamp(right + dx, left + minimum.minWidth, work.x + work.width);
    if (direction.includes("n")) top = clamp(top + dy, work.y, bottom - minimum.minHeight);
    if (direction.includes("s")) bottom = clamp(bottom + dy, top + minimum.minHeight, work.y + work.height);
    return { x: left, y: top, width: right - left, height: bottom - top };
  }
  function resizeInset(scale) { return Math.round(14 * normalizeScale(scale) / 100); }
  function insetBounds(bounds, inset) {
    return { x: bounds.x + inset, y: bounds.y + inset, width: bounds.width - 2 * inset, height: bounds.height - 2 * inset };
  }
  function outsetBounds(bounds, inset) { return insetBounds(bounds, -inset); }
  return { normalizeScale, normalizeSize, limits, fit, initialBounds, normalizeResizeDirection, resizeBounds, resizeInset, insetBounds, outsetBounds };
});
