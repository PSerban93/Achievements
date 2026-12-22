// Recover only an uncommitted initial navigation. Once the document exists,
// reloading could interrupt user input or repeat renderer startup operations.
function loadMainWindowPage(window, file, options, { logger, timeoutMs = 30_000 } = {}) {
  const contents = window.webContents;
  let timer = null;
  let finished = false;
  let attempt = 0;

  function dispose() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    contents.removeListener("dom-ready", dispose);
    contents.removeListener("did-finish-load", dispose);
    contents.removeListener("destroyed", dispose);
    window.removeListener("closed", dispose);
  }

  function load() {
    const currentAttempt = ++attempt;
    timer = setTimeout(() => {
      if (finished) return;
      if (window.isDestroyed() || contents.isDestroyed() || contents.getURL()) {
        dispose();
        return;
      }
      const state = {
        attempt,
        timeoutMs,
        loading: contents.isLoading(),
        mainFrameLoading: contents.isLoadingMainFrame(),
      };
      if (attempt >= 2) {
        logger?.error("create-main-window:navigation-timeout", state);
        dispose();
        return;
      }
      logger?.warn("create-main-window:navigation-retry", state);
      contents.stop();
      load();
    }, timeoutMs);
    timer.unref?.();
    try {
      Promise.resolve(window.loadFile(file, options)).catch(error => {
        // stop() aborts the previous promise when the watchdog retries.
        if (finished || currentAttempt !== attempt) return;
        logger?.error("create-main-window:load-failed", {
          attempt,
          error: error?.message || String(error),
          code: error?.code,
        });
        dispose();
      });
    } catch (error) {
      logger?.error("create-main-window:load-failed", {
        attempt,
        error: error?.message || String(error),
        code: error?.code,
      });
      dispose();
    }
  }

  contents.once("dom-ready", dispose);
  contents.once("did-finish-load", dispose);
  contents.once("destroyed", dispose);
  window.once("closed", dispose);
  load();
  return dispose;
}

module.exports = { loadMainWindowPage };
