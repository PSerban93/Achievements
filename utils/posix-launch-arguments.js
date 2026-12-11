"use strict";
const { execFile } = require("child_process");

// These strings are parsed by the launcher, never executed through a shell by
// Achievements. Keep empty tokens, quotes, percent signs and paths with spaces.
function joinArguments(args) {
  return args.map(value => /^[a-zA-Z0-9_@%+=:,./-]+$/.test(value) ? value : "'" + value.replace(/'/g, "'\"'\"'") + "'").join(" ");
}
function argumentError(launcher) {
  return Object.assign(new Error(`${launcher} cannot accept these launch arguments through its detected interface. Set them in the launcher's game settings, or use a supported launch interface. No game was launched.`),
    { code: "LAUNCH_ARGUMENTS_UNSUPPORTED" });
}
function heroicUri(record, args) {
  const runner = record.platform === "epic" ? "legendary" : "gog";
  if (!args.length) return `heroic://launch/${runner}/${encodeURIComponent(record.appid)}`;
  const query = new URLSearchParams({ appName: record.appid, runner });
  // Heroic's protocol handler decodes searchParams, then decodeURIComponent
  // on each arg. Encode the argument for both layers, including literal %.
  for (const arg of args) query.append("arg", encodeURIComponent(arg));
  return `heroic://launch?${query}`;
}
function steamUri(appid, args) {
  const quoted = args.map(value => /^[a-zA-Z0-9_@%+=:,./\\-]+$/.test(value) ? value :
    '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1') + '"').join(" ");
  return args.length ? `steam://run/${appid}//${encodeURIComponent(quoted)}/` : `steam://rungameid/${appid}`;
}
const bottlesModes = new Map();
async function bottlesArgumentMode(executable, prefix, env, { run = execFile, now = Date.now } = {}) {
  const key = JSON.stringify([executable, prefix, env.PATH || "", env.FLATPAK_ID || ""]), cached = bottlesModes.get(key);
  if (cached && now() >= cached.at && now() - cached.at < 300_000) return cached.mode;
  const help = await new Promise((resolve, reject) => run(executable, [...prefix, "run", "--help"],
    { env, timeout: 3000, maxBuffer: 64 * 1024, windowsHide: true }, (error, stdout, stderr) => error ? reject(argumentError("Bottles")) : resolve(String(stdout || "") + String(stderr || ""))));
  const mode = /--args(?=[\s=,\]]|$)/.test(help) ? "legacy" : /\[args\s+\.\.\.\]|\bargs\s+\.\.\./.test(help) ? "positional" : null;
  if (!mode) throw argumentError("Bottles");
  bottlesModes.delete(key); bottlesModes.set(key, { at: now(), mode });
  while (bottlesModes.size > 8) bottlesModes.delete(bottlesModes.keys().next().value);
  return mode;
}
module.exports = { joinArguments, heroicUri, steamUri, argumentError, bottlesArgumentMode };
