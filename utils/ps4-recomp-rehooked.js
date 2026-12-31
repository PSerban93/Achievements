"use strict";

// Ports installed inside the original PS4 dump: one native executable beside
// eboot.bin and a private "_rehooked_" folder for settings, logs and saves.
// Read files only; never run the executable while discovering an installation.
const fs = require("fs"), path = require("path");
const { regular, directory } = require("./ps4-recomp-installation");
const { executableFile, commandExecutable } = require("./ps4-recomp-executables");
const { samePath } = require("./pc-ports");
const { getProcessExecutableNames } = require("./process-name-utils");
const FOLDER = "_rehooked_", PROGRESS = "trophies.txt";

function programs(root) {
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.exe$/i.test(entry.name)).map(entry => path.join(root, entry.name))
    .filter(file => executableFile(root, file));
}
function isPackage(root) {
  try {
    return directory(path.join(root, FOLDER)) && regular(path.join(root, "eboot.bin")) &&
      regular(path.join(root, "sce_sys", "param.sfo")) && programs(root).length > 0;
  } catch { return false; }
}
function resolve(root, { identity, isBlocked } = {}) {
  if (!isPackage(root) || isBlocked?.(root) || isBlocked?.(path.join(root, FOLDER))) return null;
  const candidates = programs(root);
  if (candidates.length !== 1) throw new Error("More than one executable beside the PS4 dump; keep only the port's own executable");
  if (!identity?.(root)?.ps4_recomp_title_id) throw new Error("The PS4 dump used by this port has no readable title identity");
  const runtime = candidates[0], data = path.join(root, FOLDER), userRoot = path.join(data, "saves");
  return { port: "rehooked", env: "", hasRunner: false, script: "", launcher: path.basename(runtime),
    // The port's settings hold graphics and input only. The dump is the installation.
    settingsFile: path.join(root, "sce_sys", "param.sfo"), settingsFiles: [path.join(root, "sce_sys", "param.sfo")],
    identityFiles: [path.basename(runtime), "sce_sys/param.sfo"],
    dedicatedEnvironment: { gameRoot: root, userRoot, dataRoot: data, logRoot: userRoot, logFiles: [], logDirectories: [], userId: "", env: {} },
    dedicatedRuntime: runtime, allowRunnerGameDefault: false };
}
function progressFile(userRoot) { return path.join(userRoot, PROGRESS); }
function progressSource(config, name) { return config?.ps4_recomp_port === "rehooked" && path.basename(name).toLowerCase() === PROGRESS; }
function matchesProcess(config, entry) {
  const runtime = config.ps4_recomp_runtime_executable;
  if (typeof runtime !== "string" || !path.isAbsolute(runtime) || !samePath(path.dirname(runtime), config.ps4_recomp_install_root) ||
      !getProcessExecutableNames(config.process_name).includes(String(entry.name || "").toLowerCase())) return false;
  const actual = typeof entry.path === "string" && path.isAbsolute(entry.path) ? entry.path : commandExecutable(entry);
  return !!actual && samePath(actual, runtime);
}
module.exports = { isPackage, resolve, progressFile, progressSource, matchesProcess };
