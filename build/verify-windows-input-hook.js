"use strict";

const path = require("path");
const { createRequire } = require("module");

function verifyWindowsInputHook({
  platform = process.platform,
  projectDir = path.resolve(__dirname, ".."),
} = {}) {
  // This module is optional at npm installation time so Linux installations
  // can succeed without X11 development headers. It is required by Windows.
  // Do not resolve or load its native binary on other operating systems.
  if (platform !== "win32") return;

  try {
    const projectRequire = createRequire(path.join(projectDir, "package.json"));
    const { uIOhook, UiohookKey } = projectRequire("uiohook-napi");
    if (
      !uIOhook ||
      !["start", "stop", "on"].every(name => typeof uIOhook[name] === "function") ||
      !Number.isInteger(UiohookKey?.Escape)
    ) {
      throw new Error("Invalid uiohook-napi API");
    }
    // Loading checks the Node-API binary. Never start a global input hook
    // while packaging the application.
  } catch (cause) {
    throw new Error(
      "Windows input hook is missing or cannot be loaded. Run npm ci --include=optional on this Windows machine before building. " + cause.message,
      { cause },
    );
  }
}

module.exports = { verifyWindowsInputHook };
