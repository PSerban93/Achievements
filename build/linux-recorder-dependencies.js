"use strict";

// Build-time only. Packaged applications never invoke a package manager.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const requirements = [
  { id: "cc", command: ["cc", "--version"], apt: "build-essential", rpm: "gcc" },
  { id: "g++", command: ["g++", "--version"], apt: "build-essential", rpm: "gcc-c++" },
  { id: "make", command: ["make", "--version"], apt: "make", rpm: "make" },
  { id: "CMake >= 3.20", command: ["cmake", "--version"], apt: "cmake", rpm: "cmake", cmake: true },
  { id: "pkg-config", command: ["pkg-config", "--version"], apt: "pkg-config", rpm: "pkgconf-pkg-config" },
  { id: "NASM", command: ["nasm", "-v"], apt: "nasm", rpm: "nasm" },
  { id: "patchelf", command: ["patchelf", "--version"], apt: "patchelf", rpm: "patchelf" },
  { id: "curl", command: ["curl", "--version"], apt: "curl", rpm: "curl" },
  { id: "tar", command: ["tar", "--version"], apt: "tar", rpm: "tar" },
  { id: "sed", command: ["sed", "--version"], apt: "sed", rpm: "sed" },
  { id: "install", command: ["install", "--version"], apt: "coreutils", rpm: "coreutils" },
  { id: "ldd", command: ["ldd", "--version"], apt: "libc-bin", rpm: "glibc-common" },
  { id: "VA-API", module: "libva >= 1.0.0", apt: "libva-dev", rpm: "libva-devel" },
  { id: "VA-API DRM", module: "libva-drm", apt: "libva-dev", rpm: "libva-devel" },
  { id: "PipeWire headers", module: "libpipewire-0.3", apt: "libpipewire-0.3-dev", rpm: "pipewire-devel" },
  { id: "PulseAudio headers", module: "libpulse", apt: "libpulse-dev", rpm: "pulseaudio-libs-devel" },
  { id: "GLib/GIO headers", module: "gio-unix-2.0", apt: "libglib2.0-dev", rpm: "glib2-devel" },
  { id: "JSON-GLib headers", module: "json-glib-1.0", apt: "libjson-glib-dev", rpm: "json-glib-devel" },
  { id: "X11 headers", module: "x11", apt: "libx11-dev", rpm: "libX11-devel" },
  { id: "zlib headers", module: "zlib", apt: "zlib1g-dev", rpm: "zlib-devel" },
];
const pipewireModules = ["protocol-native", "client-node", "client-device", "adapter", "metadata", "session-manager"]
  .map(name => `pipewire-0.3/libpipewire-module-${name}.so`);
const spaModules = ["spa-0.2/support/libspa-support.so", "spa-0.2/audioconvert/libspa-audioconvert.so"];

function createContext(options = {}) {
  return { platform: process.platform, arch: process.arch, env: process.env, io: fs, spawn: spawnSync,
    uid: process.geteuid?.() ?? -1, gid: process.getegid?.() ?? -1, tty: process.stdin.isTTY === true, log: console.log, ...options };
}
function probe(context, command, args = []) {
  return context.spawn(command, args, { encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024, env: context.env, shell: false });
}
function ok(result) { return !result.error && !result.signal && result.status === 0; }
function fileExists(context, file) { try { return context.io.statSync(file).isFile(); } catch { return false; } }
function inspectDependencies(context) {
  const missing = [];
  for (const requirement of requirements) {
    const command = requirement.command || ["pkg-config", "--exists", requirement.module];
    const result = probe(context, command[0], command.slice(1));
    let present = ok(result);
    if (present && requirement.cmake) {
      const version = /cmake version (\d+)\.(\d+)/.exec(result.stdout || "");
      present = !!version && (Number(version[1]) > 3 || Number(version[1]) === 3 && Number(version[2]) >= 20);
    }
    if (!present) missing.push(requirement);
  }
  const libdir = probe(context, "pkg-config", ["--variable=libdir", "libpipewire-0.3"]);
  const root = ok(libdir) ? String(libdir.stdout).trim() : "";
  if (!root || !path.posix.isAbsolute(root) || pipewireModules.some(file => !fileExists(context, path.posix.join(root, file)))) {
    missing.push({ id: "PipeWire client modules", apt: "libpipewire-0.3-modules", rpm: "pipewire-libs" });
  }
  if (!root || !path.posix.isAbsolute(root) || spaModules.some(file => !fileExists(context, path.posix.join(root, file)))) {
    missing.push({ id: "PipeWire SPA modules", apt: "libspa-0.2-modules", rpm: "pipewire-libs" });
  }
  return missing;
}
function readOsRelease(context) {
  let text = "";
  try { text = context.io.readFileSync("/etc/os-release", "utf8"); } catch {}
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^(ID|ID_LIKE)=(?:"([a-z0-9_ -]+)"|'([a-z0-9_ -]+)'|([a-z0-9_ -]+))$/i.exec(line);
    if (match) values[match[1]] = (match[2] ?? match[3] ?? match[4]).toLowerCase();
  }
  return values;
}
function isContainer(context) {
  return !!context.env.container || !!context.env.CONTAINER_ID || context.io.existsSync("/.dockerenv") || context.io.existsSync("/run/.containerenv");
}
function isAtomicHost(context) {
  return !isContainer(context) && (context.io.existsSync("/run/ostree-booted") || readOsRelease(context).ID === "bazzite");
}
function packageManager(context) {
  const os = readOsRelease(context);
  const ids = [os.ID || "", ...(os.ID_LIKE || "").split(/\s+/)];
  if (isAtomicHost(context)) {
    return { command: "rpm-ostree", family: "rpm", atomic: true };
  }
  if (ids.some(id => ["debian", "ubuntu", "linuxmint"].includes(id))) return { command: "apt-get", family: "apt" };
  if (ids.some(id => ["fedora", "rhel", "centos", "rocky", "almalinux"].includes(id))) return { command: "dnf", family: "rpm" };
  throw Object.assign(Error(`Automatic Linux build dependency installation is not supported for ${os.ID || "this distribution"}. Use an Ubuntu/Fedora development container or install the missing prerequisites manually.`), { code: "linux-build-distro-unsupported" });
}
function installCommand(manager, packages) {
  if (manager.atomic) return ["install", "--idempotent", "--allow-inactive", "--assumeyes", ...packages];
  if (manager.family === "apt") return ["install", "--assume-yes", "--no-install-recommends", ...packages];
  return ["install", "--assumeyes", ...packages];
}
function rebootError() {
  return Object.assign(Error("Linux recorder build dependencies are staged by rpm-ostree. Restart Bazzite/Fedora Atomic, then rerun the same npm start or build command. The system will not restart automatically."), { code: "linux-build-reboot-required", exitCode: 75 });
}
function alreadyStaged(context, packages) {
  const result = probe(context, "rpm-ostree", ["status", "--json"]);
  if (!ok(result)) return false;
  try {
    return JSON.parse(result.stdout).deployments.some(deployment => !deployment.booted && deployment.staged === true &&
      packages.every(pkg => (deployment["requested-packages"] || []).includes(pkg)));
  } catch { return false; }
}
function ensureLinuxRecorderDependencies(options = {}) {
  const context = createContext(options);
  // Never inspect, prompt or install packages on Windows/macOS or Linux ARM.
  if (context.platform !== "linux" || context.arch !== "x64") return { skipped: true };
  let missing = inspectDependencies(context);
  if (!missing.length) { context.log("Linux recorder build prerequisites verified."); return { installed: [] }; }
  context.log("Missing Linux recorder build prerequisites: " + missing.map(item => item.id).join(", "));
  if (options.checkOnly || context.env.ACHIEVEMENTS_AUTO_INSTALL_BUILD_DEPS === "0") {
    throw Object.assign(Error("Install the missing Linux recorder build prerequisites listed above (docs/build/linux-recording.md)."), { code: "linux-build-dependencies-missing" });
  }
  const manager = packageManager(context);
  const packages = [...new Set(missing.map(item => item[manager.family]))].sort();
  if (manager.atomic && alreadyStaged(context, packages)) throw rebootError();
  const elevated = context.uid !== 0;
  const run = args => {
    const command = elevated ? "sudo" : manager.command;
    const arguments_ = elevated ? [...(context.tty ? [] : ["-n"]), "--", manager.command, ...args] : args;
    context.log(`Installing Linux build prerequisites: ${manager.command} ${args.join(" ")}`);
    const result = context.spawn(command, arguments_, { stdio: "inherit", shell: false, env: context.env, timeout: 30 * 60_000 });
    if (!ok(result)) throw Object.assign(Error(`Linux build dependency installation failed (${result.error?.message || result.signal || result.status}). Run from a terminal with sudo access; check the package-manager output above. No compilation was started.`), { code: "linux-build-dependency-install-failed" });
  };
  if (manager.family === "apt") run(["update"]);
  run(installCommand(manager, packages));
  if (manager.atomic) throw rebootError();
  missing = inspectDependencies(context);
  if (missing.length) throw Object.assign(Error("Packages were installed, but these build prerequisites are still unavailable: " + missing.map(item => item.id).join(", ") + ". Check pkg-config paths and the installed package versions before retrying."), { code: "linux-build-dependencies-unavailable" });
  context.log("Linux recorder build prerequisites installed and verified.");
  return { installed: packages };
}
if (require.main === module) {
  try { ensureLinuxRecorderDependencies({ checkOnly: process.argv.includes("--check") }); }
  catch (error) { console.error(error.message); process.exitCode = error.exitCode || 1; }
}
module.exports = { ensureLinuxRecorderDependencies, inspectDependencies, createContext, isAtomicHost, isContainer };
