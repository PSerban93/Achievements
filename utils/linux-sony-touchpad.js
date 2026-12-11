"use strict";
const fs = require("fs"), path = require("path");
const ds4 = new Set(["05c4", "09cc", "0ba0"]), ds5 = new Set(["0ce6", "0df2"]);
// Input-report layouts: Linux hid-playstation.c. Only the physical click bit
// is read; never send output/feature reports, enable modes or grab devices.
function parseClick(product, data) {
  let offset = null;
  if (ds4.has(product)) {
    if (data[0] === 1 && (data.length === 64 || data.length === 10)) offset = 7;
    if (data[0] === 0x11 && data.length === 78) offset = 9;
  } else if (ds5.has(product)) {
    if (data[0] === 1 && data.length === 64) offset = 10;
    if (data[0] === 0x31 && data.length === 78) offset = 11;
  }
  if (offset === null) return null;
  if (data.length === 78) {
    let crc = 0xffffffff;
    for (const byte of [0xa1, ...data.subarray(0, 74)]) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    if (((crc ^ 0xffffffff) >>> 0) !== data.readUInt32LE(74)) return null;
  }
  return !!(data[offset] & 2);
}
function createTouchpadReader({ io = fs, sys = "/sys/class/hidraw", devices = "/dev", now = Date.now, logger = console } = {}) {
  let nextScan = 0, candidates = [];
  const opened = new Map(), retry = new Map(), reported = new Set();
  function close(key) {
    const state = opened.get(key);
    if (state) try { io.closeSync(state.fd); } catch {}
    opened.delete(key);
  }
  function scan() {
    nextScan = now() + 2000; const found = [];
    try {
      for (const name of io.readdirSync(sys).filter(name => /^hidraw\d+$/.test(name))) try {
        const device = path.join(sys, name, "device"), parent = io.realpathSync(device);
        const identity = /^HID_ID=[a-f\d]+:([a-f\d]+):([a-f\d]+)$/im.exec(io.readFileSync(path.join(device, "uevent"), "utf8"));
        if (!identity) continue;
        const vendor = identity[1].toLowerCase().slice(-4), product = identity[2].toLowerCase().slice(-4);
        if (vendor === "054c" && (ds4.has(product) || ds5.has(product))) found.push({ name, parent, product });
      } catch {}
    } catch {}
    candidates = found;
    for (const key of opened.keys()) if (!found.some(item => item.parent === key && item.name === opened.get(key).name)) close(key);
    for (const key of retry.keys()) if (!found.some(item => item.parent === key)) { retry.delete(key); reported.delete(key); }
  }
  function snapshot(pad) {
    if (!pad.hidParent || pad.vendor !== "054c" || !(ds4.has(pad.product) || ds5.has(pad.product))) return null;
    const time = now(); if (time >= nextScan) scan();
    const matches = candidates.filter(item => item.parent === pad.hidParent && item.product === pad.product);
    if (matches.length !== 1) return null;
    const candidate = matches[0], key = candidate.parent;
    if (time < (retry.get(key) || 0)) return null;
    try {
      let state = opened.get(key);
      if (!state) {
        const fd = io.openSync(path.join(devices, candidate.name), fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
        state = { fd, name: candidate.name, down: null, updated: -Infinity, polled: -Infinity }; opened.set(key, state);
        logger.info?.("controller:linux:touchpad-hid-opened", { device: candidate.name, gamepad: pad.deviceKey, product: pad.product });
        reported.delete(key);
      }
      const buffer = Buffer.alloc(128); let rising = false, drained = false;
      const synchronized = time - state.polled <= 250;
      for (let count = 0; count < 64; count++) {
        let size;
        try { size = io.readSync(state.fd, buffer, 0, buffer.length, null); }
        catch (error) { if (["EAGAIN", "EWOULDBLOCK"].includes(error.code)) { drained = true; break; } throw error; }
        if (!size) throw new Error("Sony HID device disconnected");
        const down = parseClick(pad.product, buffer.subarray(0, size));
        if (down === null) continue;
        if (state.down === false && down) rising = true;
        state.down = down; state.updated = time;
      }
      state.polled = drained ? time : -Infinity;
      if (!drained || time - state.updated > 250 || state.down === null) return null;
      return { pressed: state.down || (synchronized && rising), source: `hidraw:${candidate.name}` };
    } catch (error) {
      close(key); retry.set(key, time + 2000);
      if (!reported.has(key)) logger.warn?.("controller:linux:touchpad-hid-unavailable", {
        device: candidate.name, gamepad: pad.deviceKey, code: error.code || null, error: error.message, fallback: "evdev-touchpad",
      });
      reported.add(key); return null;
    }
  }
  return { snapshot, retain(parents) { for (const key of opened.keys()) if (!parents.has(key)) close(key); },
    dispose() { for (const key of opened.keys()) close(key); } };
}
module.exports = { parseClick, createTouchpadReader };
