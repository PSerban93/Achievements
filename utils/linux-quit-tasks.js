"use strict";

// Linux services share one app listener; adding a service must not consume a
// new EventEmitter listener slot or require raising the global listener limit.
const registries = new WeakMap();
function registerQuitTask(app, task, onError = error => console.error("Linux shutdown task failed:", error?.message || error)) {
  let state = registries.get(app);
  if (!state) {
    state = { tasks: new Map(), finished: false };
    registries.set(app, state);
    app.once("will-quit", () => {
      state.finished = true;
      const tasks = [...state.tasks]; state.tasks.clear();
      for (const [callback, report] of tasks) {
        try { const result = callback(); if (result?.then) void Promise.resolve(result).catch(report); }
        catch (error) { report(error); }
      }
    });
  }
  if (state.finished) return () => {};
  state.tasks.set(task, onError);
  return () => state.tasks.delete(task);
}
module.exports = { registerQuitTask };
