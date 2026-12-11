"use strict";
const fs = require("fs").promises;
const error = (code, message) => Object.assign(new Error(message), { code });
// Electron's PipeWire picker is owned by the desktop. Keep only one request
// active, and discard a late answer rather than capturing a later unlock.
function createLinuxScreenshot({ desktopCapturer, screen, write = fs.writeFile }) {
  let pending = null;
  return async function capture(output, { monitor, validateFrame, timeoutMs = 8000 } = {}) {
    if (pending) throw error("capture-permission-pending", "A screen capture request is already pending in the desktop portal");
    const displayId = String(monitor?.id || "").replace(/^electron:/, "");
    const display = displayId ? screen.getAllDisplays().find(row => String(row.id) === displayId) : screen.getPrimaryDisplay();
    if (!display) throw error("capture-monitor-unavailable", "Selected screenshot monitor is unavailable");
    const size = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
    let timer, expired = false;
    const operation = Promise.resolve().then(() => desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size, fetchWindowIcons: false }));
    pending = operation;
    operation.finally(() => { if (pending === operation) pending = null; }).catch(() => {});
    try {
      const sources = await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => { expired = true; reject(error("capture-permission-timeout", "Screen sharing permission was not granted in time; this screenshot was skipped")); }, timeoutMs); })]);
      const source = sources.find(row => row.display_id === String(display.id)) || (!monitor?.id && sources.length === 1 && !sources[0].display_id ? sources[0] : null);
      if (!source || source.thumbnail.isEmpty()) throw error("capture-source-unavailable", "The desktop did not return the selected screen");
      await validateFrame?.();
      if (expired) throw error("capture-frame-unavailable", "Screenshot frame expired");
      await write(output, source.thumbnail.toPNG());
      return output;
    } finally { clearTimeout(timer); }
  };
}
module.exports = { createLinuxScreenshot };
