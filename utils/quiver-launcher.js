"use strict";

// Read-only: the ports that Quiver Launcher installed, and the covers it saved for them.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const EXTENSIONS = [".webp", ".png", ".jpg", ".jpeg"];
const ROOT_FIELDS = ["ps4_recomp_install_root", "ps3_recomp_install_root",
  "x360_recomp_install_root", "pc_port_install_root", "working_directory"];
const cache = new Map();

function dataDirectory() {
  const base = process.platform === "win32" ? process.env.APPDATA
    : process.platform === "darwin" ? path.join(os.homedir(), "Library", "Application Support")
      : process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return base ? path.join(base, "com.quiverlauncher.app") : "";
}

function readJson(file) {
  try {
    const stat = fs.statSync(file), stamp = `${stat.size}:${stat.mtimeMs}`;
    if (cache.get(file)?.stamp === stamp) return cache.get(file).value;
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return {};
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const value = parsed && typeof parsed === "object" ? parsed : {};
    cache.set(file, { stamp, value });
    return value;
  } catch {
    // Quiver may be replacing the file right now: keep the last complete version.
    return cache.get(file)?.value || {};
  }
}

const folderKey = (value) => {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};

// Ports in Quiver's own apps folder are stored without a full path: only the
// folder's name is saved, and the apps folder can be moved by the user.
function installFolder(install, directory) {
  if (typeof install?.dir === "string" && path.isAbsolute(install.dir)) return path.resolve(install.dir);
  const name = install?.folder;
  if (install?.dir || typeof name !== "string" || !name || path.basename(name) !== name || [".", ".."].includes(name)) return "";
  const moved = readJson(path.join(directory, "apps-folder.json")).path;
  const apps = typeof moved === "string" && path.isAbsolute(moved) ? moved : path.join(directory, "apps");
  return path.resolve(apps, name);
}

// Each installed port: its folder, and a stamp that changes when Quiver updates it.
function installs(directory = dataDirectory()) {
  if (!directory) return [];
  const found = new Map();
  for (const install of Object.values(readJson(path.join(directory, "installs.json")))) {
    const root = installFolder(install, directory);
    if (!root) continue;
    // A whole drive or the user's home is never a single game.
    if (root === path.parse(root).root || folderKey(root) === folderKey(os.homedir())) continue;
    const stamp = JSON.stringify([install.releaseId, install.version, install.installedAt, install.updatedAt]);
    found.set(folderKey(root), { root, stamp: (found.get(folderKey(root))?.stamp || "") + stamp });
  }
  return [...found.values()];
}

function coverFile(config, directory = dataDirectory()) {
  const roots = new Set(ROOT_FIELDS.map((field) => config?.[field])
    .filter((value) => typeof value === "string" && path.isAbsolute(value)).map(folderKey));
  if (!directory || !roots.size) return "";
  const match = Object.entries(readJson(path.join(directory, "installs.json"))).find(([, install]) =>
    roots.has(folderKey(installFolder(install, directory) || path.parse(directory).root)));
  const url = match && readJson(path.join(directory, "catalog.json"))[match[0]]?.libraryArt?.capsule;
  if (typeof url !== "string" || !url) return "";
  // Quiver names each saved image after the hash of its address.
  const base = `lib-${crypto.createHash("sha256").update(url).digest("hex").slice(0, 32)}`;
  return EXTENSIONS.map((extension) => path.join(directory, "library-art", base + extension))
    .find((file) => { try { return fs.statSync(file).size > 0; } catch { return false; } }) || "";
}

module.exports = { installs, coverFile };
