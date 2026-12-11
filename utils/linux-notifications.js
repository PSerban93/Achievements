"use strict";
// Compositor-owned fallback for sessions where Electron cannot position a
// non-focusable custom window. A show event is not a precise capture timestamp.
function createNotifications({ Notification, localize, resolveIcon = () => "", onClick = () => {}, log, warn, platform = process.platform, spawnProcess }) {
  const SystemNotification = platform === "linux" ? require("./linux-notify-send").createNotificationClass({ Notification, spawnProcess, log, warn }) : Notification;
  const active = new Set();
  let disposed = false;
  function show(data = {}, { kind = "achievement", durationMs = 5000, onFinished = () => {}, playSound } = {}) {
    if (disposed) return null;
    const finishUnavailable = error => { warn("platform:notification:unavailable", { kind, error }); queueMicrotask(onFinished); return null; };
    try { if (typeof SystemNotification?.isSupported !== "function" || !SystemNotification.isSupported()) return finishUnavailable("System notifications are unavailable"); }
    catch (error) { return finishUnavailable(error.message); }
    let notification, timer, done = false, shown = false;
    const finish = reason => {
      if (done) return;
      done = true; clearTimeout(timer); active.delete(entry);
      try { notification?.close(); } catch {}
      log("platform:notification:finished", { kind, reason });
      if (!disposed) onFinished();
    };
    const entry = { finish };
    try {
      const text = value => value == null ? "" : localize(value);
      const progress = kind === "progress" ? require("./notification-progress").getProgressValues(data) : null;
      const body = [text(data.description), progress ? progress.ratio === null ? progress.count : `${progress.count} (${progress.percent})` : "", text(data.gameName || data.configName)].filter(Boolean).join("\n");
      const icon = resolveIcon(data);
      const hold = Math.max(1000, Math.min(60_000, Number(durationMs) || 5000));
      notification = new SystemNotification({ title: text(data.displayName || data.name) || "Achievements", body, durationMs: hold,
        silent: true, urgency: "normal", timeoutType: "default", ...(icon ? { icon } : {}) });
      active.add(entry);
      if (active.size > 64) active.values().next().value.finish("capacity");
      timer = setTimeout(() => finish("no-show-signal"), 12_000); timer.unref?.();
      notification.once("show", () => {
        if (done || shown) return;
        shown = true; clearTimeout(timer);
        log("platform:notification:system-show", { kind, captureTiming: "unavailable" });
        try { playSound?.(); } catch (error) { warn("platform:notification:sound-failed", { kind, error: error.message }); }
        timer = setTimeout(() => finish("duration"), hold); timer.unref?.();
      });
      notification.once("close", () => finish("closed"));
      notification.once("failed", (_event, error) => { warn("platform:notification:failed", { kind, error: String(error || "Failed to display system notification") }); finish("failed"); });
      notification.once("click", () => { try { onClick(data); } catch (error) { warn("platform:notification:navigation-failed", { error: error.message }); } });
      log("platform:notification:system-fallback", { kind, configName: data.configName || null, preset: data.preset || null, position: data.position || null,
        customPositionSupported: false, captureTiming: "unavailable" });
      notification.show();
      return notification;
    } catch (error) { warn("platform:notification:failed", { kind, error: error.message }); finish("error"); return null; }
  }
  function dispose() { disposed = true; for (const entry of [...active]) entry.finish("shutdown"); }
  return { show, dispose };
}
module.exports = { createNotifications };
