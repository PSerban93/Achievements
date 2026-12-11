"use strict";
const fs = require("fs"), path = require("path");
let configuredSession = null;
const X11_RELAUNCH_MARKER = "--achievements-x11-relaunch";

function noNewPrivileges(io = fs) {
  try { return /(?:^|\n)NoNewPrivs:\s*(\d+)/.exec(io.readFileSync("/proc/self/status", "utf8"))?.[1] || null; } catch { return null; }
}
function reportStartup(app, stage, fields, io = fs) {
  const line = `${new Date().toISOString()} ${stage} ${JSON.stringify(fields)}\n`;
  try {
    // Main loggers are not initialized yet and clear their own directory.
    // Keep this small early-startup journal outside that directory.
    const root = app.getPath("userData"), file = path.join(root, "startup-session.log");
    io.mkdirSync(root, { recursive: true });
    if (io.existsSync(file) && io.statSync(file).size > 256 * 1024) io.writeFileSync(file, line);
    else io.appendFileSync(file, line);
  } catch {}
  console.info(stage, fields);
}

function argument(argv, name) {
  const index = argv.findIndex(value => value === `--${name}` || value.startsWith(`--${name}=`));
  return index < 0 ? "" : argv[index].includes("=") ? argv[index].slice(name.length + 3) : argv[index + 1] || "";
}
function getLinuxSession({ env = process.env, argv = process.argv, io = fs, commandLine } = {}) {
  const configured = configuredSession && env === process.env && argv === process.argv && io === fs && !commandLine ? configuredSession : null;
  const display = /^:(\d+)(?:\.\d+)?$/.exec(env.DISPLAY || "");
  let x11Available = false;
  try { x11Available = !!display && io.existsSync(`/tmp/.X11-unix/X${display[1]}`); } catch {}
  const desktopSession = env.XDG_SESSION_TYPE === "wayland" || env.WAYLAND_DISPLAY ? "wayland" : env.DISPLAY ? "x11" : "headless";
  const requested = configured ? (configured.requestedBackend === "automatic" ? "" : configured.requestedBackend) :
    argument(argv, "ozone-platform") || commandLine?.getSwitchValue("ozone-platform") || "";
  const backend = requested ? (["x11", "wayland"].includes(requested) ? requested : "unknown") :
    desktopSession === "wayland" ? "wayland" : x11Available ? "x11" : desktopSession === "headless" ? "headless" : "unknown";
  return { desktopSession, backend, requestedBackend: requested || "automatic", x11Available,
    startupRelaunched: argv.includes(X11_RELAUNCH_MARKER),
    startupRelaunchMethod: configured?.startupRelaunchMethod || env.ACHIEVEMENTS_X11_RELAUNCH_METHOD || null,
    windowControl: backend === "x11" && x11Available };
}

// Read only the display names from our own Steam client. No environment values
// are logged or carried across from an unrelated user's process.
function adoptSteamDisplay({ env = process.env, io = fs, uid = process.getuid?.() } = {}) {
  if (env.DISPLAY || env.WAYLAND_DISPLAY) return true;
  for (const pid of io.readdirSync("/proc").filter(name => /^\d+$/.test(name))) {
    try {
      const root = path.join("/proc", pid);
      if (uid != null && io.statSync(root).uid !== uid) continue;
      if (io.readFileSync(path.join(root, "comm"), "utf8").trim() !== "steam") continue;
      const entries = io.readFileSync(path.join(root, "environ"), "utf8").split("\0");
      const value = name => entries.find(entry => entry.startsWith(name + "="))?.slice(name.length + 1);
      const display = value("DISPLAY");
      if (!/^:\d+(?:\.\d+)?$/.test(display || "")) continue;
      env.DISPLAY = display;
      const auth = value("XAUTHORITY");
      if (auth && path.isAbsolute(auth) && io.existsSync(auth)) env.XAUTHORITY = auth;
      return true;
    } catch {}
  }
  return false;
}

function configureLinuxSession(app, { platform = process.platform, env = process.env, argv = process.argv, io = fs, execPath = process.execPath,
  spawnProcess = require("child_process").spawn, report = (stage, data) => reportStartup(app, stage, data, io) } = {}) {
  if (platform !== "linux") return;
  if (argv.includes("--game-mode-service") && !adoptSteamDisplay({ env, io })) {
    // systemd restarts this service after Steam/gamescope has created a display.
    app.exit(1); return false;
  }
  // Electron resolves/injects Ozone switches before loading main.js. Only
  // argv identifies a user choice; hasSwitch() also sees Electron's defaults.
  const explicit = argv.some(arg => /^--ozone-platform(?:=|$)/.test(arg));
  const initial = getLinuxSession({ env, argv, io, commandLine: app.commandLine });
  if (!explicit && initial.x11Available && initial.backend !== "x11") {
    // appendSwitch() is too late to change Ozone in this process. Exit before
    // application state/watchers are initialized and select X11 at next exec.
    if (argv.includes(X11_RELAUNCH_MARKER)) {
      report("platform:session:x11-relaunch-skipped", { reason: "startup-argument-not-preserved" });
      console.warn("platform:session:x11-relaunch-skipped: startup argument was not preserved");
    } else {
      const image = env.APPIMAGE && path.isAbsolute(env.APPIMAGE) && io.existsSync(env.APPIMAGE) ? env.APPIMAGE : null;
      const args = [...argv.slice(1), "--ozone-platform=x11", X11_RELAUNCH_MARKER];
      const method = image ? "appimage-spawn" : "electron-relaunch";
      report("platform:session:x11-relaunch-start", { method, extractAndRun: env.APPIMAGE_EXTRACT_AND_RUN === "1", noNewPrivileges: noNewPrivileges(io) });
      if (image) {
        // Electron's relaunch helper can inherit NoNewPrivs and prevent the
        // AppImage runtime from mounting through fusermount. Spawn from the
        // browser process, before single-instance locks/watchers are created.
        // Never disable the sandbox or alter the user's privilege settings.
        let child, finished = false;
        const failed = error => {
          if (finished) return; finished = true;
          report("platform:session:x11-relaunch-failed", { method, code: error.code || null, error: error.message });
          app.exit(1);
        };
        try {
          child = spawnProcess(image, args, { detached: true, stdio: ["ignore", "inherit", "inherit"],
            env: { ...env, ACHIEVEMENTS_X11_RELAUNCH_METHOD: method } });
          child.once("error", failed);
          child.once("spawn", () => {
            if (finished) return; finished = true;
            report("platform:session:x11-relaunch-spawned", { method, pid: child.pid || null });
            child.unref(); app.exit(0);
          });
        } catch (error) { failed(error); }
      } else {
        app.relaunch({ execPath, args }); app.exit(0);
      }
      return false;
    }
  }
  // For native Wayland sessions the compositor owns the shortcut registration.
  const ozone = app.commandLine.getSwitchValue("ozone-platform") || argument(argv, "ozone-platform");
  if (ozone !== "x11" && initial.desktopSession === "wayland") {
    const features = (app.commandLine.getSwitchValue("enable-features") || argument(argv, "enable-features")).split(",").filter(Boolean);
    if (!features.includes("GlobalShortcutsPortal")) features.push("GlobalShortcutsPortal");
    app.commandLine.appendSwitch("enable-features", features.join(","));
  }
  if (platform === process.platform && env === process.env && argv === process.argv) configuredSession = getLinuxSession({ env, argv, io, commandLine: app.commandLine });
  report("platform:session:configured", { ...getLinuxSession({ env, argv, io, commandLine: app.commandLine }), noNewPrivileges: noNewPrivileges(io) });
  return true;
}
module.exports = { configureLinuxSession, adoptSteamDisplay, getLinuxSession, noNewPrivileges };
