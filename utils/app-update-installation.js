"use strict";

async function withUpdateDeadline(task, timeoutMs = 30_000) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out waiting for update preparation")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Installation errors must not leave the live app in its quitting state.
// Keep preparation separate from the updater's installer handoff so data is
// saved before NSIS can attempt to close processes or replace files.
function createAppUpdateInstaller({ updater, platform = process.platform, verify, prepare,
  getQuitting, setQuitting, onState, logger, getVersion }) {
  let pending = null;
  let state = { phase: "idle" };
  let ownsQuit = false;
  let sequence = 0;
  const active = () => ["verifying", "preparing", "installing"].includes(state.phase);
  function publish(phase, extra = {}) {
    state = { ...state, phase, ...extra };
    logger.info("app-update:installation-state", state);
    onState(state);
  }
  function fail(error) {
    if (state.phase === "failed") return;
    const stage = state.phase;
    // electron-updater 6.x leaves this guard set after an asynchronous spawn
    // failure. Release it only for a known failed installer handoff so Retry
    // can use the same verified installer instead of silently doing nothing.
    if (stage === "installing" && updater.quitAndInstallCalled === true) {
      updater.quitAndInstallCalled = false;
    }
    if (ownsQuit) { setQuitting(false); ownsQuit = false; }
    publish("failed", { stage, error: error?.message || String(error) });
  }
  const failureResult = () => ({ success: false, state: "failed", stage: state.stage, error: state.error, notified: true });
  function checkFailure() {
    if (state.phase === "failed") throw new Error(state.error);
  }
  async function run() {
    state = { id: ++sequence, version: getVersion(), phase: "idle" };
    try {
      if (getQuitting()) throw new Error("Achievements is already closing");
      publish("verifying");
      await verify();
      checkFailure();
      setQuitting(true);
      ownsQuit = true;
      publish("preparing");
      await prepare();
      checkFailure();
      publish("installing");
      if (platform === "win32") updater.quitAndInstall(true, true);
      else updater.quitAndInstall();
      checkFailure();
      return { success: true, state: "installing" };
    } catch (error) {
      fail(error);
      return failureResult();
    }
  }
  return {
    isActive: active,
    hasFailedHandoff: () => state.phase === "failed" && state.stage === "installing",
    install() {
      if (pending) return pending;
      if (state.phase === "installing") return Promise.resolve({ success: true, state: "installing" });
      // Start on a microtask so even a synchronous verification failure has a
      // registered pending operation and concurrent clicks share one request.
      pending = Promise.resolve().then(run).finally(() => { pending = null; });
      return pending;
    },
    handleError(error) {
      if (!active()) return false;
      fail(error);
      return true;
    },
  };
}

module.exports = { createAppUpdateInstaller, withUpdateDeadline };
