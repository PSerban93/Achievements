"use strict";
const fs = require("fs").promises;
const path = require("path");
const os = require("os");

function quoteDesktop(value) {
  if (/[\r\n\0]/.test(value)) throw new Error("Invalid startup argument");
  return '"' + value.replace(/%/g, "%%").replace(/["`$\\]/g, c => "\\" + c) + '"';
}
function createNativeStartup({ platform = process.platform, env = process.env, home = os.homedir(), io = fs,
  sessionDirs = ["/usr/share/wayland-sessions", "/usr/share/xsessions"], reload = () => new Promise(resolve => require("child_process").execFile("systemctl", ["--user", "daemon-reload"], { timeout: 2000 }, () => resolve())) } = {}) {
  const file = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "autostart", "com.achievements.app.desktop");
  const unit = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "systemd/user/com.achievements.app.service");
  const link = path.join(path.dirname(unit), "default.target.wants", path.basename(unit));
  async function gameMode() {
    for (const dir of sessionDirs) if ((await io.readdir(dir).catch(() => [])).some(name => /^gamescope.*\.desktop$/i.test(name))) return true;
    return false;
  }
  return {
    async hasStartupTask() {
      if (platform !== "linux") return false;
      if (await io.readlink(link).catch(() => "") === "../" + path.basename(unit)) return true;
      try { return /\nX-Achievements-Autostart=true\n/.test(await io.readFile(file, "utf8")); } catch { return false; }
    },
    async createStartupTask(command) {
      if (!command || typeof command !== "object" || !path.isAbsolute(command.executable)) throw new Error("An absolute startup executable is required");
      const args = Array.isArray(command.args) ? command.args.map(String) : [];
      const executable = env.APPIMAGE || command.executable;
      if (platform !== "linux") throw new Error("Startup is unavailable on this platform");
      if (await gameMode()) {
        const quote = value => {
          if (/[\r\n\0]/.test(value)) throw new Error("Invalid service argument");
          return '"' + value.replace(/[$%]/g, c => c + c).replace(/["\\]/g, c => "\\" + c) + '"';
        };
        const serviceArgs = [...new Set([...args.filter(arg => arg !== "--game-mode-service"), "--game-mode-service", "--start-in-tray", "--ozone-platform=x11"])];
        const service = ["[Unit]", "Description=Achievements background tracker", "", "[Service]", "Type=simple",
          "ExecStart=" + [executable, ...serviceArgs].map(quote).join(" "), "Restart=on-failure", "RestartSec=10", "", "[Install]", "WantedBy=default.target", ""].join("\n");
        await io.mkdir(path.dirname(link), { recursive: true });
        await io.writeFile(unit + ".tmp", service, { mode: 0o600 }); await io.rename(unit + ".tmp", unit);
        const current = await io.readlink(link).catch(() => "");
        if (current !== "../" + path.basename(unit)) { await io.rm(link, { force: true }); await io.symlink("../" + path.basename(unit), link); }
        await io.rm(file, { force: true });
        await reload();
        return;
      }
      const content = ["[Desktop Entry]", "Type=Application", "Name=Achievements", "Comment=Achievement tracking", "Terminal=false", "X-Achievements-Autostart=true",
        "Exec=" + [executable, ...args].map(quoteDesktop).join(" "), "Icon=com.achievements.app", ""].join("\n");
      await io.mkdir(path.dirname(file), { recursive: true });
      const temporary = file + ".tmp";
      await io.writeFile(temporary, content, { mode: 0o600 });
      await io.rename(temporary, file);
    },
    async deleteStartupTask() {
      if (platform === "linux") {
        const hadUnit = !!await io.readlink(link).catch(() => "");
        for (const target of [file, link, unit]) await io.rm(target, { force: true });
        if (hadUnit) await reload();
      }
    },
  };
}
module.exports = { ...createNativeStartup(), createNativeStartup, quoteDesktop };
