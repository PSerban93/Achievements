"use strict";
const { execFile } = require("child_process");
function createTrayHost({ run = execFile, intervalMs = 30_000 } = {}) {
  let available = false, timer = null, stopped = false;
  function refresh() {
    run("gdbus", ["call", "--session", "--dest", "org.freedesktop.DBus", "--object-path", "/org/freedesktop/DBus", "--method", "org.freedesktop.DBus.NameHasOwner", "org.kde.StatusNotifierWatcher"],
      { timeout: 1500, maxBuffer: 1024, windowsHide: true }, (error, stdout) => {
        if (stopped) return;
        available = !error && /\btrue\b/.test(stdout);
        timer = setTimeout(refresh, intervalMs); timer.unref?.();
      });
  }
  refresh();
  return { available: () => available, stop() { stopped = true; clearTimeout(timer); } };
}
module.exports = { createTrayHost };
