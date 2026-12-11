"use strict";
const fs = require("fs"), path = require("path");
const KEY_BYTES = 96;
const request = (number, bytes) => (0x80000000 | bytes << 16 | 0x45 << 8 | number) >>> 0;
// Linux BTN_NORTH = Y/Triangle; BTN_WEST = X/Square (not BTN_X/Y aliases).
const maskByCode = new Map([[304,0x1000],[305,0x2000],[307,0x8000],[308,0x4000],[310,0x100],[311,0x200],
  [314,0x20],[315,0x10],[317,0x40],[318,0x80],[544,1],[545,2],[546,4],[547,8]]);
const sonyProducts = new Set(["0268", "05c4", "09cc", "0ba0", "0ce6", "0df2"]);
const isSonyGamepad = pad => pad.vendor === "054c" && sonyProducts.has(pad.product);
function capability(raw, bit) {
  const words = String(raw).trim().split(/\s+/);
  if (!words.every(word => /^[a-f\d]{1,16}$/i.test(word))) return false;
  const bitmap = BigInt("0x" + words.map((word, index) => index ? word.padStart(16, "0") : word).join(""));
  return (bitmap & (1n << BigInt(bit))) !== 0n;
}
function loadIoctl() {
  const lib = require("koffi").load("libc.so.6");
  return lib.func("int ioctl(int fd, unsigned long request, void *argument)");
}
function stateFromSnapshot(keys, axes, key, packet, deadzone = 0.22) {
  const down = code => (keys[code >> 3] & (1 << (code & 7))) !== 0;
  const unit = (id, trigger = false) => {
    const axis = axes.get(id); if (!axis || axis.max <= axis.min) return 0;
    const ratio = Math.max(0, Math.min(1, (axis.value - axis.min) / (axis.max - axis.min)));
    if (trigger) return Math.round(ratio * 255);
    const value = ratio * 2 - 1;
    return Math.abs(value) <= deadzone ? 0 : Math.sign(value) * (Math.abs(value) - deadzone) / (1 - deadzone);
  };
  let buttons = 0;
  for (const [code, mask] of maskByCode) if (down(code)) buttons |= mask;
  const hatX = axes.get(16)?.value || 0, hatY = axes.get(17)?.value || 0;
  if (hatX < 0) buttons |= 4; if (hatX > 0) buttons |= 8;
  if (hatY < 0) buttons |= 1; if (hatY > 0) buttons |= 2;
  return { packetNumber: packet, buttons, systemButtons: down(316) ? 1 : 0, deviceKey: key,
    leftTrigger: unit(2, true), rightTrigger: unit(5, true), leftStickX: unit(0), leftStickY: -unit(1), rightStickX: unit(3), rightStickY: -unit(4) };
}
function createLinuxController({ io = fs, sys = "/sys/class/input", devices = "/dev/input", ioctl = loadIoctl(), logger = console, now = Date.now,
  acceptDevice = () => true, stickDeadzone = 0.22, includeTouchpad = false } = {}) {
  const opened = new Map(), refused = new Set(), retryAt = new Map();
  let nextScan = 0, packet = 0, candidates = [], touchpads = [];
  const close = name => { const pad = opened.get(name); try { io.closeSync(pad.fd); } catch {}
    if (pad?.touchpad) try { io.closeSync(pad.touchpad.fd); } catch {} opened.delete(name); };
  const read = (device, file) => { try { return io.readFileSync(path.join(device, file), "utf8").trim(); } catch { return ""; } };
  const parent = device => { try { const actual = io.realpathSync(device); return /\/input\/input\d+$/.test(actual) ? actual.replace(/\/input\/input\d+$/, "") : null; } catch { return null; } };
  function open(name, role) {
    if (now() < (retryAt.get(name) || 0)) return null;
    try { const fd = io.openSync(path.join(devices, name), "r"); refused.delete(name); retryAt.delete(name); return fd; }
    catch (error) {
      if (!refused.has(name)) logger.warn?.("controller:linux:permission", { device: name, role, code: error.code, error: error.message });
      refused.add(name); retryAt.set(name, now() + 2000); return null;
    }
  }
  function scan() {
    nextScan = now() + 2000;
    const pads = [], discoveredTouchpads = [];
    for (const name of io.readdirSync(sys).filter(name => /^event\d+$/.test(name))) try {
      const device = path.join(sys, name, "device");
      const keys = read(device, "capabilities/key"), absolute = read(device, "capabilities/abs");
      const metadata = { vendor: read(device, "id/vendor").toLowerCase(), product: read(device, "id/product").toLowerCase() };
      const gamepad = capability(keys, 304);
      // A Sony touchpad is a separate evdev node. Match only the same HID parent;
      // never interpret an unrelated mouse/laptop touchpad as a gamepad button.
      if (!gamepad) {
        if (includeTouchpad && isSonyGamepad(metadata) && capability(keys, 272) && capability(absolute, 53) && capability(absolute, 54)) {
          const group = parent(device); if (group) discoveredTouchpads.push({ name, group, ...metadata });
        }
        continue;
      }
      if (!acceptDevice(metadata)) continue;
      const virtual = metadata.vendor === "28de" && metadata.product === "11ff";
      pads.push({ name, virtual, ...metadata, label: read(device, "name").slice(0, 160), group: includeTouchpad ? parent(device) : null,
        axes: [0,1,2,3,4,5,16,17].filter(axis => capability(absolute, axis)) });
    } catch {}
    candidates = pads.sort((a,b) => Number(a.name.slice(5)) - Number(b.name.slice(5)));
    touchpads = discoveredTouchpads;
    for (const name of opened.keys()) if (!candidates.some(pad => pad.name === name)) close(name);
    const present = new Set([...candidates, ...touchpads].map(pad => pad.name));
    for (const name of retryAt.keys()) if (!present.has(name)) { retryAt.delete(name); refused.delete(name); }
  }
  function snapshot(candidate) {
    const name = candidate.name;
    try {
      if (!opened.has(name)) {
        const fd = open(name, "gamepad"); if (fd === null) return null;
        opened.set(name, { ...candidate, fd });
        logger.info?.("controller:linux:opened", { device: name, name: candidate.label, vendor: candidate.vendor, product: candidate.product });
      }
      const pad = opened.get(name);
      const matches = touchpads.filter(t => t.group === candidate.group && t.vendor === candidate.vendor && t.product === candidate.product);
      const next = matches.length === 1 ? matches[0] : null;
      if (pad.touchpad && pad.touchpad.name !== next?.name) { try { io.closeSync(pad.touchpad.fd); } catch {} pad.touchpad = null; }
      if (next && !pad.touchpad) {
        const fd = open(next.name, "sony-touchpad");
        if (fd !== null) { pad.touchpad = { name: next.name, fd }; logger.info?.("controller:linux:touchpad-linked", { device: name, touchpad: next.name }); }
      }
      const keys = Buffer.alloc(KEY_BYTES);
      if (ioctl(pad.fd, request(0x18, KEY_BYTES), keys) < 0) throw new Error("Controller key snapshot unavailable");
      const axes = new Map();
      for (const axis of pad.axes) {
        const bytes = Buffer.alloc(24);
        if (ioctl(pad.fd, request(0x40 + axis, 24), bytes) < 0) throw new Error("Controller axis snapshot unavailable");
        axes.set(axis, { value: bytes.readInt32LE(0), min: bytes.readInt32LE(4), max: bytes.readInt32LE(8) });
      }
      let touchpadPressed = false;
      if (pad.touchpad) {
        try {
          const touch = Buffer.alloc(KEY_BYTES);
          if (ioctl(pad.touchpad.fd, request(0x18, KEY_BYTES), touch) < 0) throw new Error("Sony touchpad snapshot unavailable");
          touchpadPressed = (touch[272 >> 3] & (1 << (272 & 7))) !== 0;
        } catch (error) {
          logger.warn?.("controller:linux:touchpad-disconnected", { device: name, error: error.message });
          retryAt.set(pad.touchpad.name, now() + 2000);
          try { io.closeSync(pad.touchpad.fd); } catch {} pad.touchpad = null;
        }
      }
      return { ...stateFromSnapshot(keys, axes, "evdev:" + name, ++packet, stickDeadzone),
        vendor: pad.vendor, product: pad.product, name: pad.label, touchpadPressed, touchpadAvailable: !!pad.touchpad,
        ...(includeTouchpad ? { hidParent: pad.group } : {}) };
    } catch (error) {
      logger.warn?.("controller:linux:disconnected", { device: name, error: error.message });
      close(name); retryAt.set(name, now() + 2000); return null;
    }
  }
  return { type: "evdev", dllName: "libc.so.6", backgroundInputCapable: true,
    poll() {
      if (now() >= nextScan) try { scan(); } catch (error) { logger.warn?.("controller:linux:scan-failed", { error: error.message }); }
      const states = [], selected = new Set();
      const collect = virtual => {
        for (const candidate of candidates.filter(pad => pad.virtual === virtual)) {
          const state = snapshot(candidate);
          if (state) { states.push(state); selected.add(candidate.name); }
          if (states.length >= 4) break;
        }
      };
      // Prefer usable Steam Input snapshots. An inaccessible/broken virtual
      // device must not disable a readable physical controller. Never mix the
      // mirrored groups in one poll, and count only usable devices toward slots.
      collect(true);
      if (!states.length) collect(false);
      for (const name of opened.keys()) if (!selected.has(name)) close(name);
      return states;
    }, shutdown() { for (const name of opened.keys()) close(name); },
  };
}
module.exports = { createLinuxController, stateFromSnapshot, capability, loadIoctl, isSonyGamepad };
