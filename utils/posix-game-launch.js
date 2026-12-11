"use strict";
const path = require("path");
const fs = require("fs").promises;
const { discoverInstallations, matchesInstallation, matchingLutrisInstallations } = require("./posix-game-installations");
const { samePath } = require("./posix-path-identity");
const { prefixForPath } = require("./process-source-match");
const { heroicUri, steamUri, joinArguments, argumentError, bottlesArgumentMode } = require("./posix-launch-arguments");

function within(root, file) { const relative = path.relative(root, file); return relative === "" || relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative); }
async function planLaunch(config, executable, args, { platform = process.platform, env = process.env, discover = discoverInstallations, getBottlesArgumentMode = bottlesArgumentMode } = {}) {
  if (platform === "win32") return null;
  if (!Array.isArray(args) || args.some(arg => typeof arg !== "string" || /[\0\r\n]/.test(arg))) throw new Error("Invalid game launch arguments.");
  if (!path.isAbsolute(executable)) throw new Error("An absolute executable path is required.");
  await fs.access(executable);
  const installations = await discover({ platform, env });
  let matching = installations.filter(row => matchesInstallation(config, row) && within(row.installRoot, executable));
  if (platform === "linux" && (config.lutris_profile || !matching.length)) {
    matching = matchingLutrisInstallations(config, installations, { executable, platform });
    if (config.lutris_profile && !matching.length) throw new Error("The selected Lutris profile no longer matches this executable and Wine prefix. Use Find Executable again or launch the game through Lutris.");
  }
  const exact = matching.filter(row => row.executable === executable ||
    platform === "linux" && row.executable && samePath(row.executable, executable));
  const candidates = exact.length ? exact : matching;
  if (new Set(candidates.map(row => JSON.stringify([row.platform, row.appid, row.namespace, row.catalogItemId, row.launcher, row.launchId, row.winePrefix, row.executable]))).size > 1) throw new Error("Multiple launcher entries match this executable; select the game's launcher profile explicitly.");
  const launcherRecord = candidates[0];
  if (launcherRecord?.launcher === "lutris") {
    if (args.length) throw argumentError("Lutris");
    return { kind: "uri", uri: `lutris:rungame/${encodeURIComponent(launcherRecord.launchId)}` };
  }
  if (launcherRecord?.launcher === "bottles") {
    const launcher = launcherRecord.flatpak ? "flatpak" : "bottles-cli";
    const prefix = launcherRecord.flatpak ? ["run", "--command=bottles-cli", "com.usebottles.bottles"] : [];
    const mode = args.length ? await getBottlesArgumentMode(launcher, prefix, env) : null;
    if (args.length && !["legacy", "positional"].includes(mode)) throw argumentError("Bottles");
    return { kind: "spawn", executable: launcher,
      args: [...prefix, "run", "-b", launcherRecord.bottle, "-p", launcherRecord.launchId,
        ...(mode === "legacy" ? [`--args=${joinArguments(args)}`] : mode === "positional" ? ["--", ...args] : [])], env, pending: true };
  }
  if (launcherRecord?.launcher === "heroic" && ["gog", "epic"].includes(launcherRecord.platform)) return { kind: "uri", uri: heroicUri(launcherRecord, args) };
  if (config?.platform === "steam-official" && /^\d+$/.test(String(config.appid))) {
    const installation = launcherRecord;
    if (!installation) throw new Error("The executable does not belong to this Steam installation.");
    return { kind: "uri", uri: steamUri(config.appid, args) };
  }
  if (config?.platform === "epic-official") {
    const installation = launcherRecord;
    if (installation?.launcher === "heroic") return { kind: "uri", uri: heroicUri(installation, args) };
    if (installation?.launcher === "legendary") {
      // Legendary parses its own options together with unknown game arguments;
      // forwarding a colliding flag could change the launcher instead of the game.
      if (args.length) throw argumentError("Legendary");
      return { kind: "spawn", executable: "legendary", args: ["launch", installation.appid], env, pending: true };
    }
  }
  if (platform === "darwin" && /\.app$/i.test(executable)) return { kind: "spawn", executable: "/usr/bin/open", args: ["-a", executable, "--args", ...args], env, pending: true };
  if (/\.(?:bat|cmd|ps1|lnk)$/i.test(executable)) throw new Error("This Windows launcher needs its original launcher or a compatible runner configuration.");
  if (/\.exe$/i.test(executable)) {
    const prefix = config?.wine_prefix || prefixForPath(config?.save_path) || prefixForPath(executable);
    const runner = config?.wine_runner;
    if (!prefix || !runner || !path.isAbsolute(runner)) throw new Error("Configure the Wine prefix and runner, or launch this game through Steam/Heroic/Lutris/Bottles.");
    await fs.access(path.join(prefix, "user.reg"));
    await fs.access(runner, require("fs").constants.X_OK);
    return { kind: "spawn", executable: runner, args: [executable, ...args], env: { ...env, WINEPREFIX: prefix }, pending: true };
  }
  await fs.access(executable, require("fs").constants.X_OK);
  return { kind: "spawn", executable, args, env };
}
module.exports = { planLaunch };
