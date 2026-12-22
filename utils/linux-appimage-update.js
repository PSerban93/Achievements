"use strict";

const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const crypto = require("node:crypto");
const { fork, spawn } = require("node:child_process");
const PREFIX = ".achievements-update-";
const TOKEN_ARG = "--achievements-appimage-update=";
const HASH = /^[A-Za-z0-9+/]{86}==$/;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const signature = stat => [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(":");
async function digest(file) {
  const hash = crypto.createHash("sha512");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("base64");
}
function digestSync(file) {
  const hash = crypto.createHash("sha512"), buffer = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(file, "r");
  try { let count; while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count)); }
  finally { fs.closeSync(fd); }
  return hash.digest("base64");
}
function syncDirectory(directory) {
  let fd;
  try { fd = fs.openSync(directory, "r"); fs.fsyncSync(fd); }
  catch (error) { if (process.platform !== "win32" && !["EINVAL", "ENOTSUP"].includes(error.code)) throw error; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
function writeState(file, state) {
  const temporary = file + ".tmp";
  let fd;
  try {
    fd = fs.openSync(temporary, "w", 0o600);
    fs.writeFileSync(fd, JSON.stringify(state)); fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
    fs.renameSync(temporary, file); syncDirectory(path.dirname(file));
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function loadState(file) {
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const directory = path.dirname(path.resolve(file));
  if (path.basename(file) !== "state.json" || path.basename(directory) !== PREFIX + state.token ||
      !/^[a-f0-9-]{36}$/.test(state.token || "") || !path.isAbsolute(state.image || "") ||
      path.dirname(state.image) !== path.dirname(directory) || !path.isAbsolute(state.launch || "") ||
      !HASH.test(state.oldHash || "") || !HASH.test(state.newHash || "") ||
      typeof state.version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?$/.test(state.version) ||
      !["prepared", "committing", "committed", "confirmed", "unconfirmed", "restored"].includes(state.phase)) {
    throw new Error("Invalid AppImage update transaction");
  }
  return { ...state, directory, file: path.resolve(file) };
}
function removeTransaction(file) {
  const state = loadState(file);
  fs.rmSync(state.directory, { recursive: true, force: true });
}
function validateImage(file, arch = process.arch) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new Error("The AppImage must be a regular file");
  const header = Buffer.alloc(20); let fd;
  try { fd = fs.openSync(file, "r"); fs.readSync(fd, header, 0, header.length, 0); }
  finally { if (fd !== undefined) fs.closeSync(fd); }
  const machine = arch === "x64" ? 62 : arch === "arm64" ? 183 : -1;
  if (!header.subarray(0, 4).equals(Buffer.from([127, 69, 76, 70])) || header[4] !== 2 || header[5] !== 1 ||
      !header.subarray(8, 11).equals(Buffer.from([65, 73, 2])) || header.readUInt16LE(18) !== machine) {
    throw new Error("The AppImage is invalid or has the wrong architecture");
  }
  return stat;
}
function isAppImageEnvironment(env = process.env) {
  return !env.SNAP && !env.FLATPAK_ID && typeof env.APPIMAGE === "string" && path.isAbsolute(env.APPIMAGE) && !env.APPIMAGE.includes("\0");
}
async function inspectLocation(env = process.env, arch = process.arch) {
  if (!isAppImageEnvironment(env)) throw new Error("This Linux package requires a manual update");
  const launch = path.resolve(env.APPIMAGE), image = await fsp.realpath(launch);
  validateImage(image, arch);
  await fsp.access(image, fs.constants.R_OK | fs.constants.X_OK);
  await fsp.access(path.dirname(image), fs.constants.W_OK | fs.constants.X_OK);
  return { image, launch };
}
async function prepareTransaction({ env = process.env, arch = process.arch, installer, sha512, version, logFile }) {
  if (!HASH.test(sha512 || "")) throw new Error("The update is missing its SHA512 checksum");
  const { image, launch } = await inspectLocation(env, arch);
  if (!installer || await fsp.realpath(installer) === image) throw new Error("No separate downloaded AppImage is available");
  const current = await fsp.stat(image), candidate = validateImage(installer, arch);
  const directory = path.join(path.dirname(image), PREFIX + crypto.randomUUID());
  await fsp.mkdir(directory, { mode: 0o700 });
  try {
    const backup = path.join(directory, "previous.AppImage"), next = path.join(directory, "next.AppImage");
    let copyBackup = false;
    try { await fsp.link(image, backup); }
    catch (error) { if (!["EPERM", "EACCES", "EXDEV", "ENOTSUP", "EOPNOTSUPP", "EMLINK"].includes(error.code)) throw error; copyBackup = true; }
    const space = await fsp.statfs(directory, { bigint: true });
    const required = BigInt(candidate.size) + (copyBackup ? BigInt(current.size) : 0n) + 1_048_576n;
    if (space.bavail * space.bsize < required) throw new Error("Not enough free space in the AppImage folder to prepare the update");
    if (copyBackup) {
      await fsp.copyFile(image, backup, fs.constants.COPYFILE_EXCL); await fsp.chmod(backup, 0o600);
      const saved = await fsp.open(backup, "r+");
      try { await saved.chmod(current.mode & 0o777); await saved.sync(); } finally { await saved.close(); }
    }
    await fsp.copyFile(installer, next, fs.constants.COPYFILE_EXCL); await fsp.chmod(next, 0o755);
    if (await digest(next) !== sha512) throw new Error("The downloaded AppImage checksum does not match the update");
    const fd = await fsp.open(next, "r+"); try { await fd.sync(); } finally { await fd.close(); }
    if (signature(current) !== signature(await fsp.stat(image)) || await fsp.realpath(launch) !== image) throw new Error("The installed AppImage changed while preparing the update");
    const state = { token: path.basename(directory).slice(PREFIX.length), image, launch, version, logFile,
      phase: "prepared", oldHash: await digest(backup), newHash: sha512,
      sourceSignature: signature(current), candidateSignature: signature(await fsp.stat(next)) };
    // readFile also works when this module is loaded through Electron's ASAR
    // redirect. The helper itself must survive unmounting of the old AppImage.
    await fsp.writeFile(path.join(directory, "helper.cjs"), await fsp.readFile(__filename), { mode: 0o600 });
    const file = path.join(directory, "state.json"); writeState(file, state);
    return file;
  } catch (error) { await fsp.rm(directory, { recursive: true, force: true }); throw error; }
}
function commitTransaction(file) {
  const state = loadState(file), next = path.join(state.directory, "next.AppImage");
  if (state.phase !== "prepared" || fs.realpathSync(state.launch) !== state.image ||
      signature(fs.statSync(state.image)) !== state.sourceSignature ||
      signature(fs.statSync(next)) !== state.candidateSignature) throw new Error("The AppImage update changed before installation");
  writeState(file, { ...state, phase: "committing" });
  fs.renameSync(next, state.image); syncDirectory(path.dirname(state.image));
  writeState(file, { ...state, phase: "committed" });
}
function rollbackTransaction(file) {
  const state = loadState(file);
  const current = digestSync(state.image);
  if (current !== state.oldHash) {
    if (current !== state.newHash) throw new Error("AppImage changed externally; automatic recovery was stopped");
    const backup = path.join(state.directory, "previous.AppImage");
    if (digestSync(backup) !== state.oldHash) throw new Error("The previous AppImage failed recovery verification");
    fs.renameSync(backup, state.image); syncDirectory(path.dirname(state.image));
  }
  writeState(file, { ...state, phase: "restored" });
}
function launchEnvironment(env, image) {
  const next = { ...env, APPIMAGE: image };
  if (env.APPDIR && path.posix.isAbsolute(env.APPDIR)) {
    const fromOldMount = value => value === env.APPDIR || value.startsWith(env.APPDIR.replace(/\/$/, "") + "/");
    if (next.LD_LIBRARY_PATH) {
      next.LD_LIBRARY_PATH = next.LD_LIBRARY_PATH.split(":").filter(value => !fromOldMount(value)).join(":");
      if (!next.LD_LIBRARY_PATH) delete next.LD_LIBRARY_PATH;
    }
    if (next.LD_PRELOAD) {
      next.LD_PRELOAD = next.LD_PRELOAD.split(/[ :]+/).filter(value => value && !fromOldMount(value)).join(" ");
      if (!next.LD_PRELOAD) delete next.LD_PRELOAD;
    }
  }
  for (const key of ["ELECTRON_RUN_AS_NODE", "NODE_CHANNEL_FD", "NODE_CHANNEL_SERIALIZATION_MODE", "APPDIR", "APPIMAGE_EXIT_AFTER_INSTALL", "APPIMAGE_SILENT_INSTALL"]) delete next[key];
  return next;
}
function launchArguments(argv) {
  return argv.filter(arg => arg !== "--updated" && arg !== "--achievements-appimage-rollback" && !arg.startsWith(TOKEN_ARG));
}
function appendLog(state, event, details = {}) {
  if (!state.logFile) return;
  try {
    if (fs.existsSync(state.logFile) && fs.statSync(state.logFile).size > 256 * 1024) fs.renameSync(state.logFile, state.logFile + ".old");
    fs.appendFileSync(state.logFile, `${new Date().toISOString()} ${event} ${JSON.stringify(details)}\n`, { mode: 0o600 });
  } catch {}
}
async function runHelper(file, parentPid, { env = process.env, argv = [], launch = spawn, alive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
}, wait = sleep, parentWaitMs = 60_000, readyWaitMs = 120_000 } = {}) {
  let state = loadState(file);
  const started = Date.now();
  while (alive(parentPid) && Date.now() - started < parentWaitMs) await wait(100);
  if (alive(parentPid)) {
    rollbackTransaction(file); appendLog(state, "parent-exit-timeout");
    throw new Error("Achievements did not finish closing; the previous AppImage was restored");
  }
  state = loadState(file);
  if (["prepared", "restored"].includes(state.phase)) { removeTransaction(file); return; }
  if (state.phase === "committing" && await digest(state.image) === state.oldHash) { removeTransaction(file); return; }
  if (fs.realpathSync(state.launch) !== state.image) throw new Error("The AppImage launch path changed before restart");
  if (await digest(state.image) !== state.newHash) throw new Error("The installed AppImage failed verification before launch");
  const args = [...launchArguments(argv), "--updated", TOKEN_ARG + state.token];
  let child, failed = null, launched = false;
  try {
    child = launch(state.launch, args, { env: launchEnvironment(env, state.launch), cwd: path.dirname(state.image), detached: true, stdio: "ignore" });
    await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    launched = true;
    child.on("error", error => { failed = error; });
    child.on("exit", (code, signal) => { if (signal || code != null && code !== 0) failed = new Error(`The updated AppImage exited (${signal || code})`); });
    child.unref();
    const deadline = Date.now() + readyWaitMs;
    while (Date.now() < deadline) {
      const marker = path.join(state.directory, "ready.json");
      try {
        const ready = JSON.parse(await fsp.readFile(marker, "utf8"));
        if (ready.token === state.token && ready.version === state.version && ready.sha512 === state.newHash) {
          appendLog(state, "update-confirmed", { version: state.version }); removeTransaction(file); return;
        }
      } catch (error) { if (error.code !== "ENOENT") throw error; }
      if (failed) throw failed;
      await wait(250);
    }
    // A slow launch or an AppImage wrapper that detached is not proof of a
    // crash. Preserve recovery data instead of killing a possibly healthy app.
    writeState(file, { ...state, phase: "unconfirmed" });
    // Readiness can arrive while the final wait is ending. The new process
    // may also have removed the transaction after seeing "unconfirmed".
    if (!fs.existsSync(file)) return;
    const marker = path.join(state.directory, "ready.json");
    if (fs.existsSync(marker)) {
      const ready = JSON.parse(fs.readFileSync(marker, "utf8"));
      if (ready.token === state.token && ready.version === state.version && ready.sha512 === state.newHash) {
        appendLog(state, "update-confirmed", { version: state.version }); removeTransaction(file); return;
      }
    }
    appendLog(state, "startup-not-confirmed", { version: state.version });
  } catch (error) {
    // A journal/cleanup failure is not evidence that the updated app failed.
    // Keep recovery files rather than replacing an already running version.
    if (launched && !failed) { appendLog(state, "confirmation-failed", { error: error.message }); return; }
    rollbackTransaction(file); appendLog(state, "update-restored", { error: error.message });
    const previous = launch(state.launch, [...launchArguments(argv), "--updated", "--achievements-appimage-rollback"],
      { env: launchEnvironment(env, state.launch), cwd: path.dirname(state.image), detached: true, stdio: "ignore" });
    await new Promise((resolve, reject) => { previous.once("spawn", resolve); previous.once("error", reject); });
    previous.unref(); removeTransaction(file);
  }
}
async function acknowledgeUpdate({ env = process.env, argv = process.argv, version }) {
  const token = argv.find(arg => arg.startsWith(TOKEN_ARG))?.slice(TOKEN_ARG.length);
  if (!token || !/^[a-f0-9-]{36}$/.test(token) || !isAppImageEnvironment(env)) return false;
  const image = await fsp.realpath(env.APPIMAGE), file = path.join(path.dirname(image), PREFIX + token, "state.json");
  if (!fs.existsSync(file)) return false;
  const state = loadState(file);
  if (state.image !== image || state.version !== version || await digest(image) !== state.newHash) throw new Error("AppImage update confirmation does not match the running version");
  writeState(path.join(state.directory, "ready.json"), { token, version, sha512: state.newHash });
  if (state.phase === "unconfirmed") removeTransaction(file);
  return true;
}
function createLinuxAppImageUpdater({ Base, app, env = process.env, arch = process.arch, execPath = process.execPath, argv = process.argv.slice(1) }) {
  return new class extends Base {
    constructor() { super(); this.isTransactionalAppImageUpdater = true; this.transaction = null; this.helper = null; this.updateInfo = null; this.revision = 0; }
    checkAppImageLocation() { return inspectLocation(env, arch); }
    rememberAppImageUpdate(info) {
      const hash = info.files?.find(row => /\.AppImage(?:$|\?)/i.test(row.url || ""))?.sha512 || info.sha512;
      if (!HASH.test(hash || "")) throw new Error("The AppImage update is missing its checksum");
      this.updateInfo = { hash, version: info.version };
    }
    async prepareAppImageUpdate() {
      await this.cancelPreparedAppImageUpdate();
      const revision = this.revision;
      if (!this.updateInfo) throw new Error("No verified AppImage update is available");
      const file = await prepareTransaction({ env, arch, installer: this.installerPath, sha512: this.updateInfo.hash,
        version: this.updateInfo.version, logFile: path.join(app.getPath("userData"), "appimage-update.log") });
      if (revision !== this.revision) { removeTransaction(file); throw new Error("AppImage update preparation was cancelled"); }
      this.transaction = file;
      try {
        this.helper = fork(path.join(path.dirname(file), "helper.cjs"), [file, String(process.pid), JSON.stringify(argv)], {
          execPath, execArgv: [], env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, detached: true,
          windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"],
        });
        this.helper.stderr.on("data", data => this._logger.warn(`AppImage update helper: ${String(data).trim()}`));
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("The AppImage update helper did not start")), 10_000);
          const ready = message => { if (message?.type === "ready") { clearTimeout(timer); resolve(); } };
          this.helper.once("error", error => { clearTimeout(timer); reject(error); });
          this.helper.once("exit", code => { clearTimeout(timer); reject(new Error(`AppImage update helper exited (${code})`)); });
          this.helper.on("message", ready);
        });
        this.helper.on("message", message => { if (message?.type === "failed") this.dispatchError(new Error(message.error)); });
        this.helper.unref(); this.helper.channel?.unref();
      } catch (error) { await this.cancelPreparedAppImageUpdate(); throw error; }
    }
    async cancelPreparedAppImageUpdate() {
      this.revision++;
      const helper = this.helper, file = this.transaction;
      this.helper = null; this.transaction = null;
      if (helper) helper.kill();
      if (file && fs.existsSync(file)) {
        if (loadState(file).phase !== "prepared") rollbackTransaction(file);
        removeTransaction(file);
      }
    }
    doInstall() {
      try {
        if (!this.transaction || !this.helper?.connected) throw new Error("The AppImage update is not prepared");
        commitTransaction(this.transaction);
        const state = loadState(this.transaction); appendLog(state, "update-committed", { version: state.version });
        this.helper.send({ type: "handoff" }, error => { if (error) this.dispatchError(error); });
        return true;
      } catch (error) { this.dispatchError(error); return false; }
    }
    acknowledgeAppImageUpdate() { return acknowledgeUpdate({ env, argv: process.argv, version: app.getVersion() }); }
  }();
}

if (require.main === module) {
  const [file, pidText, argsText] = process.argv.slice(2);
  let running = false;
  const begin = () => {
    if (running) return; running = true;
    void runHelper(file, Number(pidText), { argv: JSON.parse(argsText || "[]") })
      .then(() => process.exit(0), error => {
        try { const state = loadState(file); appendLog(state, "helper-failed", { error: error.message }); } catch {}
        if (process.connected) process.send({ type: "failed", error: error.message }, () => process.exit(1));
        else process.exit(1);
      });
  };
  try {
    loadState(file);
    if (!/^\d+$/.test(pidText || "") || Number(pidText) <= 0) throw new Error("Invalid update parent process");
    process.on("message", message => { if (message?.type === "handoff") begin(); });
    process.on("disconnect", begin);
    process.send({ type: "ready" });
  } catch (error) { console.error(error.message); process.exit(1); }
}

module.exports = { createLinuxAppImageUpdater, isAppImageEnvironment, inspectLocation, validateImage,
  prepareTransaction, commitTransaction, rollbackTransaction, removeTransaction, loadState, digest,
  launchEnvironment, launchArguments, runHelper, acknowledgeUpdate, TOKEN_ARG };
