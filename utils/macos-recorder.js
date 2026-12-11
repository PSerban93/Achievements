"use strict";
const fs = require("fs"), path = require("path"), readline = require("readline");
const { spawn } = require("child_process");
const { randomUUID } = require("crypto");
const { AchievementRecorderController } = require("./achievement-recorder");
const { helperPath } = require("./macos-native");
const resolveHelper = options => helperPath("achievements-recorder-macos", options);
function macTimings(prefs = {}) {
  const seconds = value => Math.round(Math.max(0, Math.min(60, Number.isFinite(Number(value)) ? Number(value) : 10)));
  const pre = seconds(prefs.macRecordBeforeSeconds), post = seconds(prefs.macRecordAfterSeconds);
  return { fps: Number(prefs.macRecordFps) === 60 ? 60 : 30, preMs: pre * 1000,
    postMs: (pre + post > 0 ? post : 1) * 1000, maxWidth: [1280, 1920, 2560, 3840].includes(Number(prefs.macRecordMaxWidth)) ? Number(prefs.macRecordMaxWidth) : 1920,
    segmentMs: 1000, hdrToneMapping: false };
}
function argsFor(base, options) {
  const monitor = options.getMonitor?.(), prefs = options.getPreferences?.() || {};
  const id = String(monitor?.display?.id ?? "");
  if (!/^\d+$/.test(id)) throw Error("capture-monitor-unconfirmed: select the notification monitor");
  return [...base, "--display-id", id, "--max-width", String([1280, 1920, 2560, 3840].includes(Number(prefs.macRecordMaxWidth)) ? Number(prefs.macRecordMaxWidth) : 1920)];
}
class MacRecorderController extends AchievementRecorderController {
  constructor(options) {
    super({ ...options, resolveHelper, mapHelperArgs: args => argsFor(args, options), startTimeoutMs: 30_000 });
    this.macOptions = options;
    this.captureInfo = null; this.activeTimings = null;
    this.on("starting", () => { this.activeTimings = { ...this.timings }; });
    this.on("ready", message => { this.captureInfo = message; });
    this.on("exit", () => { this.captureInfo = null; });
    this.validateTrigger = payload => !!payload.configKey && payload.configKey === this.configKey;
  }
  ensureStarted(reason) {
    // Validate before the base controller allocates its start promise. A missing
    // monitor must be retryable after display selection, not leave a pending
    // promise behind when mapHelperArgs throws.
    try { if (this.enabled) argsFor([], this.macOptions); }
    catch (error) { error.code = "capture-monitor-unconfirmed"; this.emit("recorder-error", error); return Promise.reject(error); }
    return super.ensureStarted(reason);
  }
  needsTimingRestart() { return !!this.child && (!this.activeTimings || Object.keys(this.timings).some(key => this.timings[key] !== this.activeTimings[key])); }
  updateTimings(next = {}) {
    const current = { ...this.timings, ...next };
    if (!Object.keys(current).some(key => current[key] !== this.timings[key])) return false;
    const previous = this.timings; this.timings = current; this.restartBlockedError = null;
    this.emit("timings-changed", { previous, current }); return true;
  }
}
async function checkRecorder(options) {
  const binary = resolveHelper(options);
  if (!binary) return { ok: false, code: "macos-recorder-missing" };
  const timings = macTimings(options.getPreferences?.());
  let output = "", args;
  try {
    if (options.recordTest) {
      const folder = path.join(options.userDataDir, "cache"); fs.mkdirSync(folder, { recursive: true });
      output = path.join(folder, `recording-check-${randomUUID()}.mp4`); fs.closeSync(fs.openSync(output, "wx"));
    }
    args = argsFor([...(output ? ["--test-output", output] : ["--check"]), "--fps", String(timings.fps)], options);
  } catch (error) { if (output) fs.rmSync(output, { force: true }); return { ok: false, code: "capture-monitor-unconfirmed", error: error.message }; }
  return new Promise(resolve => {
    let done = false, ready = null, saved = null, error = null, stderr = "", child;
    const finish = result => {
      if (done) return; done = true; clearTimeout(timer); options.signal?.removeEventListener("abort", abort);
      if (!result.ok && output) { try { fs.unlinkSync(output); } catch {} }
      resolve(result);
    };
    const abort = () => { child?.kill("SIGKILL"); finish({ ok: false, code: "capture-check-cancelled" }); };
    const timer = setTimeout(() => { child?.kill("SIGKILL"); finish({ ok: false, code: "capture-check-timeout" }); }, 75_000);
    try { child = (options.spawnProcess || spawn)(binary, args, { stdio: ["pipe", "pipe", "pipe"] }); }
    catch (cause) { finish({ ok: false, code: cause.code, error: cause.message }); return; }
    const reader = readline.createInterface({ input: child.stdout });
    reader.on("line", line => {
      try {
        if (line.length > 65536) throw Error("Oversized recorder response");
        const message = JSON.parse(line);
        if (message.type === "ready") ready = message;
        if (message.type === "saved") saved = message;
        if (["fatal", "failed"].includes(message.type)) error = message;
      } catch (cause) { error = { error: cause.message, errorCode: "invalid-recorder-response" }; child.kill("SIGKILL"); }
    });
    child.stderr.on("data", bytes => { stderr = (stderr + bytes).slice(-2000); });
    child.once("error", cause => finish({ ok: false, code: cause.code, error: cause.message }));
    child.once("close", code => {
      reader.close();
      try {
        if (code !== 0 || !ready || error || output && (!saved || saved.outputPath !== output)) throw Error(error?.error || stderr || "Recorder did not finish its setup check");
        if (output && (!fs.lstatSync(output).isFile() || fs.statSync(output).size < 256)) throw Error("Recording file is missing or empty");
        finish({ ...ready, ok: true, ...(output ? { testFile: output, durationMs: saved.durationMs, audio: saved.audio } : {}) });
      } catch (cause) { finish({ ok: false, code: error?.errorCode || "macos-recorder-unavailable", error: cause.message }); }
    });
    options.signal?.addEventListener("abort", abort, { once: true }); if (options.signal?.aborted) abort();
  });
}
module.exports = { MacRecorderController, macTimings, checkRecorder, argsFor };
