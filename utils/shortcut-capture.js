(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AchievementShortcutCapture = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const codes = {
    Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]",
    Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
    Space: "Space", Escape: "Escape", Enter: "Enter", NumpadEnter: "Enter", Tab: "Tab", Backspace: "Backspace",
    Delete: "Delete", Insert: "Insert", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
    ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down",
    CapsLock: "CapsLock", NumLock: "NumLock", ScrollLock: "ScrollLock", PrintScreen: "PrintScreen",
    ControlLeft: "Control", ControlRight: "Control", ShiftLeft: "Shift", ShiftRight: "Shift",
    AltLeft: "Alt", AltRight: "Alt", MetaLeft: "Meta", MetaRight: "Meta",
    NumpadAdd: "numadd", NumpadSubtract: "numsub", NumpadMultiply: "nummult", NumpadDivide: "numdiv", NumpadDecimal: "numdec",
  };
  const modifiers = new Set(["Control", "Shift", "Alt", "AltGraph", "Meta"]);
  function altGraph(event) {
    if (event.key === "AltGraph") return true;
    if (typeof event.getModifierState === "function") return event.getModifierState("AltGraph") === true;
    return event.code === "AltRight" && event.ctrlKey === true && event.altKey === true;
  }
  function keyFromEvent(event) {
    if ((event.code === "AltRight" || event.key === "AltGraph") && altGraph(event)) return "AltGraph";
    if (codes[event.code]) return codes[event.code];
    if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
    if (/^Digit[0-9]$/.test(event.code)) return event.code.slice(5);
    if (/^Numpad[0-9]$/.test(event.code)) return `num${event.code.slice(6)}`;
    if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(event.code)) return event.code;
    // Only older synthetic events without code use the character fallback.
    if (!event.code) {
      if (event.key === " ") return "Space";
      if (modifiers.has(event.key)) return event.key;
      if (/^[a-z0-9]$/i.test(event.key || "")) return event.key.toUpperCase();
      if (codes[event.key]) return codes[event.key];
      if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(event.key || "")) return event.key;
      if (Object.values(codes).includes(event.key)) return event.key;
    }
    return null;
  }
  function buildCombo(keysSet, { allowSingle = false } = {}) {
    if ([...keysSet].some(key => typeof key !== "string" || !key || /[^\x21-\x7e]/.test(key))) return null;
    const keys = [];
    if (keysSet.has("Control")) keys.push("Control");
    if (keysSet.has("Shift")) keys.push("Shift");
    if (keysSet.has("AltGraph")) keys.push("AltGr");
    else if (keysSet.has("Alt")) keys.push("Alt");
    if (keysSet.has("Meta")) keys.push("Meta");
    const main = [...keysSet].filter(key => !modifiers.has(key));
    if (main.length !== 1 || (!allowSingle && !keys.length)) return null;
    keys.push(main[0].length === 1 ? main[0].toUpperCase() : main[0]);
    return keys.join("+");
  }
  function createRecorder() {
    const held = new Map();
    let stroke = null, invalidChord = false;
    const identity = event => event.code || `${event.location || 0}:${event.key}`;
    const mainKeys = () => [...held.values()].filter(key => !modifiers.has(key));
    return {
      reset() { held.clear(); stroke = null; invalidChord = false; },
      keyDown(event) {
        const key = event.isComposing ? null : keyFromEvent(event);
        const id = identity(event);
        if (event.repeat && held.has(id)) return mainKeys().length > 0;
        if (!modifiers.has(key) && mainKeys().length === 0) invalidChord = false;
        held.set(id, key);
        const main = mainKeys();
        if (main.length === 0) return false;
        if (main.length !== 1 || main[0] === null) invalidChord = true;
        if (invalidChord) { stroke = null; return true; }
        const keys = new Set([main[0]]);
        const hasAltGr = altGraph(event) || [...held.values()].includes("AltGraph");
        if (hasAltGr) keys.add("AltGraph");
        else {
          if (event.ctrlKey) keys.add("Control");
          if (event.altKey) keys.add("Alt");
        }
        if (event.shiftKey) keys.add("Shift");
        if (event.metaKey) keys.add("Meta");
        stroke = keys;
        return true;
      },
      keyUp(event) {
        const id = identity(event);
        // Some platforms deliver PrintScreen only on release.
        const releaseOnly = !held.has(id) && keyFromEvent(event) === "PrintScreen";
        if (releaseOnly) this.keyDown(event);
        held.delete(id);
        return releaseOnly;
      },
      combo(options) { return stroke ? buildCombo(stroke, options) : null; },
    };
  }
  return { keyFromEvent, buildCombo, createRecorder };
});
