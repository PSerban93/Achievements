"use strict";

// Data-only fallback for newer Python launchers: inspect constants, never
// interpret opcodes. Only literal filenames beside the executable are offered;
// the installation resolver must still verify the selected dump's PS4 identity.
function analyzeLiterals(bundle, executable) {
  const strings = new Set(), codes = [], seen = new Set();
  function visit(value, depth = 0) {
    if (depth > 64 || seen.size > 30000) throw new Error("Launcher declarations exceed discovery limits");
    if (typeof value === "string") { if (value.length <= 512) strings.add(value); return; }
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (value.kind === "code") { codes.push(value); visit(value.constants, depth + 1); }
    else if (Array.isArray(value)) for (const item of value) visit(item, depth + 1);
  }
  for (const script of bundle.scripts) visit(script.code);
  const titleIds = [...strings].filter(value => /^CUSA\d{5}$/.test(value));
  const filenames = extension => [...strings].filter(value => new RegExp(`^[\\w][\\w.-]{0,127}\\.${extension}$`, "i").test(value) && !value.includes(".."));
  const settings = filenames("(?:json|ini)"), logs = filenames("log");
  if (!strings.has("game_dir") || !titleIds.length || titleIds.length > 32 || !settings.length || settings.length > 16 || !logs.length || logs.length > 8) return null;
  const local = name => ({ op: "join", left: { op: "parent", value: { op: "executable" } }, right: name });
  const play = codes.some(code => (code.names.includes("add_argument") || code.names.includes("argv")) && code.constants.includes("--play"));
  return { executable, literalPackage: true, titleIds, settings: settings.map(local), logs: logs.map(local), users: [], runtime: [],
    launchArguments: play ? "--play" : "" };
}
module.exports = { analyzeLiterals };
