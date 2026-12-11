"use strict";

// A visible transparent BrowserWindow may still be blank. Anchor Linux clips
// to painted notification content; unsupported templates use the dispatch time.
function createNotificationRecording({ record, warn, now = Date.now,
  schedule = setTimeout, unschedule = clearTimeout, fallbackMs = 2000 }) {
  const pending = new Map();
  function complete(id, confirmed) {
    const state = pending.get(id);
    if (!state) return false;
    pending.delete(id);
    if (state.timer) unschedule(state.timer);
    if (state.dispatchedAt === null) {
      warn?.("achievement-recorder:notification-not-dispatched", { id });
      return false;
    }
    const at = confirmed ? now() : state.dispatchedAt;
    if (!confirmed) warn?.("achievement-recorder:notification-visibility-unconfirmed", { id, eventAtUnixMs: at });
    record(state.data, at);
    return true;
  }
  return {
    arm(id, data) {
      if (pending.get(id)?.timer) unschedule(pending.get(id).timer);
      pending.set(id, { data, dispatchedAt: null, timer: null });
    },
    dispatched(id) {
      const state = pending.get(id);
      if (!state || state.dispatchedAt !== null) return;
      state.dispatchedAt = now();
      state.timer = schedule(() => complete(id, false), fallbackMs);
      state.timer?.unref?.();
    },
    visible(id) { return pending.get(id)?.dispatchedAt != null && complete(id, true); },
    closed(id) { return complete(id, false); },
    clear() { for (const state of pending.values()) if (state.timer) unschedule(state.timer); pending.clear(); },
  };
}
module.exports = { createNotificationRecording };
