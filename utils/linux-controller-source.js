(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AchievementsLinuxControllerSource = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  function deviceId(pad) {
    if (pad.vendor && pad.product) return `${pad.vendor}:${pad.product}`.toLowerCase();
    const id = String(pad.id || "");
    const match = /Vendor:\s*([a-f\d]{4})\s+Product:\s*([a-f\d]{4})/i.exec(id) || /^([a-f\d]{4})-([a-f\d]{4})-/i.exec(id);
    return match ? `${match[1]}:${match[2]}`.toLowerCase() : null;
  }
  function merge(browserPads, nativePads) {
    const browser = Array.from(browserPads || []).filter(pad => pad && pad.connected !== false);
    // Steam Input can hide Sony-only controls on a virtual gamepad. Supplement
    // its touchpad only when one physical Sony and one known virtual pad form
    // an unambiguous pair. Keep Steam's stick/button mapping untouched.
    const virtual = browser.filter(pad => deviceId(pad) === "28de:11ff");
    if (virtual.length === 1 && nativePads.length === 1) {
      const physical = nativePads[0], physicalId = deviceId(physical);
      const matching = browser.filter(pad => deviceId(pad) === physicalId);
      if (physicalId?.startsWith("054c:") && physical.nativeTouchpad && physical.buttons?.[17] &&
          matching.length <= 1 && browser.length === 1 + matching.length) {
        const buttons = Array.from(virtual[0].buttons);
        buttons[17] = physical.buttons[17];
        return [{ ...virtual[0], buttons, nativeTouchpad: true, touchpadAvailable: true,
          nativeTouchpadKey: physical.nativeTouchpadKey || physical.id }];
      }
    }
    const result = [...browser];
    let nextIndex = Math.max(-1, ...browser.map(pad => pad.index || 0)) + 1;
    for (const pad of nativePads) {
      const key = deviceId(pad); if (!key) continue;
      const peers = nativePads.filter(candidate => deviceId(candidate) === key);
      const matches = browser.filter(candidate => deviceId(candidate) === key);
      // Vendor/product does not distinguish two identical controllers. Do not
      // guess which physical device belongs to a browser slot in that case.
      if (peers.length !== 1 || matches.length > 1) continue;
      if (matches.length === 1) {
        const existing = matches[0];
        const buttons = [...pad.buttons];
        if (!pad.touchpadAvailable && existing.buttons?.[17]) buttons[17] = existing.buttons[17];
        result[result.indexOf(existing)] = { ...pad, buttons, index: existing.index };
      }
      else result.push({ ...pad, index: nextIndex++ });
    }
    return result;
  }
  function createSource({ request, now = () => performance.now(), intervalMs = 32, onDiagnostic = () => {} } = {}) {
    let active = false, generation = 0, pending = false, nextRead = 0, updated = -Infinity, native = [], lastError = "";
    function suspend() {
      if (!active) return;
      active = false; generation++; native = []; updated = -Infinity; nextRead = 0;
    }
    function getGamepads(browserPads) {
      if (typeof request !== "function") return browserPads;
      active = true;
      const time = now();
      if (!pending && time >= nextRead) {
        pending = true; nextRead = time + intervalMs;
        const revision = generation;
        Promise.resolve().then(request).then(result => {
          if (!active || generation !== revision) return;
          native = Array.isArray(result?.pads) ? result.pads : []; updated = now(); lastError = "";
        }).catch(error => {
          if (!active || generation !== revision) return;
          native = [];
          if (lastError !== error.message) onDiagnostic("controller:main:linux-source-failed", { error: error.message });
          lastError = error.message;
        }).finally(() => { pending = false; });
      }
      return time - updated <= 250 ? merge(browserPads, native) : browserPads;
    }
    return { getGamepads, suspend };
  }
  function createTouchpadSession({ onDiagnostic = () => {} } = {}) {
    let key = null, armed = false, held = false;
    const emit = (name, data) => { try { onDiagnostic(name, data); } catch {} };
    function suspend() {
      if (key !== null) emit("controller:main:touchpad-suspended", { source: key });
      key = null; armed = false; held = false;
    }
    function sample(pad) {
      if (!pad?.nativeTouchpad) { suspend(); return false; }
      const nextKey = pad.nativeTouchpadKey || pad.key || `${pad.index}:${pad.id}`;
      if (key !== nextKey) {
        suspend(); key = nextKey;
        emit("controller:main:touchpad-source", { source: key, controller: pad.id });
      }
      const down = pad.buttons?.[17]?.pressed === true;
      if (!down && !armed) { armed = true; emit("controller:main:touchpad-armed", { source: key }); }
      const fire = armed && down && !held;
      held = down;
      if (fire) emit("controller:main:touchpad-pressed", { source: key });
      return fire;
    }
    return { sample, suspend };
  }
  return { deviceId, merge, createSource, createTouchpadSession };
});
