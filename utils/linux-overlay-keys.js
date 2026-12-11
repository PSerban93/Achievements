"use strict";
const { normalizeShortcutAccelerator } = require("./overlay-shortcut-manager");
const symbols = { Backslash: 92, Backquote: 96, Minus: 45, Equal: 61, BracketLeft: 91,
  BracketRight: 93, Semicolon: 59, Quote: 39, Comma: 44, Period: 46, Slash: 47,
  Space: 32, Escape: 0xff1b, Enter: 0xff0d, Tab: 0xff09, Backspace: 0xff08,
  Insert: 0xff63, Delete: 0xffff, Home: 0xff50, End: 0xff57, PageUp: 0xff55,
  PageDown: 0xff56, ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53,
  ArrowDown: 0xff54, CapsLock: 0xffe5, NumLock: 0xff7f, ScrollLock: 0xff14,
  PrintScreen: 0xff61, NumpadAdd: 0xffab, NumpadSubtract: 0xffad,
  NumpadMultiply: 0xffaa, NumpadDivide: 0xffaf, NumpadDecimal: 0xffae };
const aliases = { Left: "ArrowLeft", Up: "ArrowUp", Right: "ArrowRight", Down: "ArrowDown",
  Return: "Enter", Esc: "Escape", numadd: "NumpadAdd", numsub: "NumpadSubtract",
  nummult: "NumpadMultiply", numdiv: "NumpadDivide", numdec: "NumpadDecimal" };
function binding(id, shortcut, required = false) {
  const normalized = normalizeShortcutAccelerator(shortcut, { allowSingle: true });
  if (!normalized) return null;
  const parts = normalized.split("+"), token = parts.pop();
  const alias = Object.keys(aliases).find(k => k.toLowerCase() === token.toLowerCase());
  const key = (alias && aliases[alias]) || Object.keys(symbols).find(k => k.toLowerCase() === token.toLowerCase()) || token;
  let symbol = symbols[key];
  if (/^[a-z0-9]$/i.test(key)) symbol = key.toLowerCase().charCodeAt(0);
  const f = /^F([1-9]|[12][0-9]|3[0-5])$/i.exec(key);
  const pad = /^(?:num|numpad)([0-9])$/i.exec(key);
  if (f) symbol = 0xffbd + Number(f[1]);
  if (pad) symbol = 0xffb0 + Number(pad[1]);
  if (key.length === 1 && key.charCodeAt(0) >= 32 && key.charCodeAt(0) < 127) symbol = key.charCodeAt(0);
  if (!symbol) return null;
  const masks = { Control: 4, Shift: 1, Alt: 8, Meta: 64 };
  const alternatives = key === "Enter" ? [0xff8d] : key === "Period" || key === "." ? [0xffae] : [];
  return { id, symbol, alternatives, modifiers: parts.reduce((mask, p) => mask | (masks[p] || 0), 0), required, normalized };
}
module.exports = { binding };
