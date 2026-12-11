"use strict";

const ENV_KEY = "ACHIEVEMENTS_BROWSER_LINUX_ARGS";
const FLAGS = ["no-sandbox", "disable-setuid-sandbox", "disable-gpu", "disable-gpu-compositing"];

function selectedArgs(argv, commandLine) {
  const args = [];
  for (const flag of FLAGS) {
    if (commandLine?.hasSwitch(flag) || argv.some(arg => typeof arg === "string" && (arg === `--${flag}` || arg.startsWith(`--${flag}=`)))) args.push(`--${flag}`);
  }
  const index = argv.findIndex(arg => typeof arg === "string" && (arg === "--ozone-platform" || arg.startsWith("--ozone-platform=")));
  const value = commandLine?.getSwitchValue("ozone-platform") || (index < 0 ? "" : argv[index].includes("=") ? argv[index].slice(17) : argv[index + 1]);
  if (["x11", "wayland"].includes(value)) args.push(`--ozone-platform=${value}`);
  return args;
}

function captureLinuxBrowserArgs(commandLine, { platform = process.platform, argv = process.argv, env = process.env } = {}) {
  if (platform !== "linux") return;
  env[ENV_KEY] = JSON.stringify(selectedArgs(argv, commandLine));
}

function inheritBrowserArgs(args, { platform = process.platform, argv = process.argv, env = process.env, commandLine } = {}) {
  if (platform !== "linux") return args;
  let inherited = [];
  try {
    const value = env[ENV_KEY];
    if (typeof value === "string" && value.length <= 4096) {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) inherited = selectedArgs(parsed);
    }
  } catch {}
  const explicit = new Set(args.filter(arg => typeof arg === "string").map(arg => arg.split("=", 1)[0]));
  // The current process overrides the captured parent policy; caller options
  // override both. Never enable sandbox-disabling flags merely because UID=0.
  const policy = new Map([...inherited, ...selectedArgs(argv, commandLine)].map(arg => [arg.split("=", 1)[0], arg]));
  return [...args, ...[...policy.values()].filter(arg => !explicit.has(arg.split("=", 1)[0]))];
}

module.exports = { captureLinuxBrowserArgs, inheritBrowserArgs };
