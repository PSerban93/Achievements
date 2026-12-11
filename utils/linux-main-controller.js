"use strict";

// Browser-standard layout, derived from Linux gamepad codes. The touchpad click
// is read from the paired Sony node, not from a desktop mouse or finger contact.
function toGamepad(state, index) {
  const masks = [0x1000, 0x2000, 0x4000, 0x8000, 0x100, 0x200, 0, 0,
    0x20, 0x10, 0x40, 0x80, 1, 2, 4, 8];
  const buttons = masks.map(mask => ({ pressed: !!(state.buttons & mask), value: state.buttons & mask ? 1 : 0 }));
  for (const [slot, value] of [[6, state.leftTrigger], [7, state.rightTrigger]]) {
    const normalized = Math.max(0, Math.min(1, Number(value || 0) / 255));
    buttons[slot] = { pressed: normalized > 0.5, value: normalized };
  }
  buttons.push({ pressed: !!(state.systemButtons & 1), value: state.systemButtons & 1 ? 1 : 0 },
    { pressed: state.touchpadPressed === true, value: state.touchpadPressed ? 1 : 0 });
  return { id: `${state.name || "Sony controller"} (Vendor: ${state.vendor} Product: ${state.product}) [${state.deviceKey}]`,
    vendor: state.vendor, product: state.product, index, connected: true, mapping: "standard", buttons,
    axes: [state.leftStickX, -state.leftStickY, state.rightStickX, -state.rightStickY],
    nativeTouchpadKey: state.touchpadAvailable === true ? `${state.deviceKey}:${state.touchpadSource || "evdev"}` : null,
    touchpadAvailable: state.touchpadAvailable === true, nativeTouchpad: state.touchpadAvailable === true };
}

function createSnapshotService({ logger = console, createReader, createTouchpadReader, now = Date.now } = {}) {
  let reader, touchpadReader, disposed = false, nextRetry = 0, signature = "", lastError = "";
  return {
    snapshot() {
      if (disposed || now() < nextRetry) return { pads: [] };
      try {
        if (!reader) {
          const { createLinuxController, isSonyGamepad } = require("./linux-controller");
          reader = (createReader || createLinuxController)({ logger, acceptDevice: isSonyGamepad, stickDeadzone: 0, includeTouchpad: true });
        }
        const states = reader.poll();
        const pads = states.map((state, index) => {
          if (!state.hidParent) return toGamepad(state, index);
          touchpadReader ||= (createTouchpadReader || require("./linux-sony-touchpad").createTouchpadReader)({ logger, now });
          const touch = touchpadReader.snapshot(state);
          return toGamepad(touch ? { ...state, touchpadAvailable: true, touchpadPressed: touch.pressed, touchpadSource: touch.source } : state, index);
        });
        touchpadReader?.retain(new Set(states.map(state => state.hidParent).filter(Boolean)));
        const inventory = JSON.stringify(pads.map(pad => [pad.id, pad.touchpadAvailable, pad.nativeTouchpadKey]));
        if (inventory !== signature) {
          signature = inventory;
          logger.info?.("controller:linux:main-devices", { devices: pads.map(pad => ({ id: pad.id, touchpadAvailable: pad.touchpadAvailable, touchpadSource: pad.nativeTouchpadKey })) });
        }
        lastError = "";
        return { pads };
      } catch (error) {
        if (lastError !== error.message) logger.warn?.("controller:linux:main-unavailable", { error: error.message, fallback: "browser-gamepad" });
        lastError = error.message; nextRetry = now() + 5000;
        try { reader?.shutdown(); } catch {} reader = null;
        try { touchpadReader?.dispose(); } catch {} touchpadReader = null;
        return { pads: [] };
      }
    },
    dispose() { disposed = true; reader?.shutdown(); reader = null; touchpadReader?.dispose(); touchpadReader = null; },
  };
}
module.exports = { toGamepad, createSnapshotService };
