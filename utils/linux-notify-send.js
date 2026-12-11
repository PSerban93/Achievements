"use strict";
const { EventEmitter } = require("events");
const { spawn } = require("child_process");

// Keep the host's libnotify/GIO stack outside Electron and AppImage libraries.
// The compositor still owns rendering, placement and notification history.
function createNotificationClass({ Notification, spawnProcess = spawn, log = () => {}, warn = () => {}, env = process.env }) {
  let unavailable = false;
  return class SystemNotification extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) { super(); this.options = options; this.closed = false; }
    show() {
      if (this.closed) return;
      if (unavailable) return this.fallback();
      const text = value => String(value || "").replace(/\0/g, "");
      const body = text(this.options.body).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const args = ["--wait", "--print-id", "--app-name=Achievements", "--urgency=normal", `--expire-time=${this.options.durationMs}`,
        "--hint=boolean:suppress-sound:true", "--action=default=Achievements"];
      if (this.options.icon) args.push("--icon=" + text(this.options.icon));
      args.push("--", text(this.options.title), body);
      const environment = { ...env };
      if (env.APPIMAGE || env.APPDIR) for (const key of ["LD_LIBRARY_PATH", "LD_PRELOAD", "GIO_EXTRA_MODULES", "GDK_PIXBUF_MODULE_FILE"]) delete environment[key];
      let buffer = "", stderr = "", accepted = false, clicked = false;
      const failed = message => { if (!this.closed) this.emit("failed", null, message); };
      try {
        this.child = spawnProcess("notify-send", args, { shell: false, stdio: ["ignore", "pipe", "pipe"], env: environment });
      } catch (error) {
        if (error.code === "ENOENT") { unavailable = true; return this.fallback(); }
        return failed(error.message);
      }
      log("platform:notification:provider", { provider: "notify-send" });
      this.child.once("error", error => {
        if (this.closed) return;
        if (error.code === "ENOENT") { unavailable = true; return this.fallback(); }
        failed(error.message);
      });
      this.child.stderr?.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-2048); });
      this.child.stdout?.on("data", chunk => {
        if (this.closed) return;
        buffer += chunk.toString();
        if (buffer.length > 4096) return failed("Invalid notify-send response");
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
          if (!accepted && /^[1-9][0-9]{0,9}$/.test(line) && Number(line) <= 0xffffffff) {
            accepted = true; this.emit("show");
          } else if (accepted && line === "default" && !clicked) { clicked = true; this.emit("click"); }
        }
      });
      this.child.once("close", code => {
        clearTimeout(this.killTimer);
        if (this.closed || unavailable && this.native) return;
        if (!accepted || code !== 0) failed(stderr.trim() || `notify-send exited without confirmation (exit ${code})`);
        else { this.closed = true; this.emit("close"); }
      });
    }
    fallback() {
      if (this.closed) return;
      warn("platform:notification:provider-fallback", { provider: "electron", reason: "notify-send-missing" });
      try {
        if (!Notification?.isSupported?.()) throw Error("System notifications are unavailable");
        this.native = new Notification(this.options);
        for (const event of ["show", "click", "close", "failed"]) this.native.on(event, (...args) => { if (!this.closed) this.emit(event, ...args); });
        this.native.show();
      } catch (error) { this.emit("failed", null, error.message); }
    }
    close() {
      if (this.closed) return;
      this.closed = true;
      try { this.native?.close(); } catch {}
      const child = this.child;
      if (child && child.exitCode == null && !this.native) {
        // notify-send handles SIGINT by closing its own notification first.
        this.killTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, 1500);
        this.killTimer.unref?.();
        try { child.kill("SIGINT"); } catch {}
      }
    }
  };
}
module.exports = { createNotificationClass };
