"use strict";

// An initially non-activatable X11 window is created override-redirect by
// Chromium. Keep a managed native window on Linux; showInactive/click-through
// provide passive display. Interaction uses an isolated root keyboard grab,
// so neither passive presentation nor mouse interaction activates the window.
function creationOptions(platform = process.platform, env = process.env) {
  return platform === "linux" && env.ACHIEVEMENTS_LINUX_OVERLAY_LEGACY !== "1"
    ? { focusable: true, type: "notification" }
    : { focusable: false, type: "notification" };
}
function applyFocusMode(window, interactive, { platform = process.platform, env = process.env, log = () => {} } = {}) {
  if (!window || window.isDestroyed()) return;
  const focusable = false;
  // Constructor activation preserves a managed X11 window. Runtime activation
  // stays disabled in both modes; the interaction worker owns keyboard input.
  if (!focusable && window.isFocused()) window.blur();
  window.setFocusable(focusable);
  if (platform === "linux") log("overlay:input:focus-policy", {
    interactive: interactive === true, focusable, focused: window.isFocused(),
    policy: env.ACHIEVEMENTS_LINUX_OVERLAY_LEGACY === "1" ? "legacy-notification" : "managed-no-activate",
  });
}
module.exports = { creationOptions, applyFocusMode };
