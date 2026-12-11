"use strict";
const fs = require("fs");
const { pathToFileURL } = require("url");
function register({ ipcMain, app, shell, options, getWindow, getController, isQuitting, log, onReady = () => {} }) {
  let pending = null, testFile = "";
  const abort = new AbortController();
  const valid = event => event.sender === getWindow()?.webContents && event.senderFrame === event.sender.mainFrame && !isQuitting();
  ipcMain.handle("platform:recorder-check", async (event, payload = {}) => {
    if (!valid(event)) return { ok: false, code: "invalid-sender" };
    const controller = getController();
    if (controller?.status.running) return payload.recordTest
      ? { ok: false, code: "recorder-session-active" }
      : { ...controller.captureInfo, ok: controller.ready };
    if (pending) return { ok: false, code: "capture-permission-pending" };
    pending = require("./macos-recorder").checkRecorder({ ...options(), signal: abort.signal, recordTest: payload.recordTest === true });
    try {
      const result = await pending;
      if (result.ok && !payload.recordTest) {
        if (controller) controller.restartBlockedError = null;
        // Run after finally clears the setup lock. The normal sync still checks
        // the latest preference/config/quit state before starting capture.
        queueMicrotask(() => { if (!isQuitting()) void Promise.resolve().then(onReady).catch(error => log("warn", "macos-recorder:resume-failed", { error: error.message })); });
      }
      if (result.testFile) { testFile = result.testFile; result.testPath = testFile; result.testUrl = pathToFileURL(testFile).toString(); delete result.testFile; }
      log(result.ok ? "info" : "warn", "macos-recorder:settings-check", { ...result, testUrl: undefined, recordTest: payload.recordTest === true });
      return result;
    } finally { pending = null; }
  });
  ipcMain.handle("platform:recorder-test-reveal", event => {
    if (!valid(event) || !testFile) return { ok: false, code: "test-recording-unavailable" };
    try { if (!fs.lstatSync(testFile).isFile()) throw Error("Test file no longer exists"); shell.showItemInFolder(testFile); return { ok: true }; }
    catch (error) { return { ok: false, code: "test-recording-unavailable", error: error.message }; }
  });
  require("./linux-quit-tasks").registerQuitTask(app, () => abort.abort(), error => log("warn", "macos-recorder:cleanup-failed", { error: error.message }));
  return { wait: () => pending || Promise.resolve(), get pending() { return !!pending; } };
}
module.exports = { register };
