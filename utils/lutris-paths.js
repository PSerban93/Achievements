"use strict";
const fs = require("fs").promises, path = require("path"), os = require("os");

// Lutris uses its legacy config directory when present; otherwise profiles
// live beside the database in the data directory. Apply the same rule to
// prefix discovery and executable discovery, including Flatpak installations.
async function lutrisLocations({ platform = process.platform, env = process.env, home = os.homedir(), signal } = {}) {
  if (platform === "win32") return [];
  const config = env.XDG_CONFIG_HOME || (platform === "darwin" ? path.join(home, "Library", "Application Support") : path.join(home, ".config"));
  const data = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  const layouts = [
    { installation: "native", configBase: config, dataBase: data },
    { installation: "flatpak", configBase: path.join(home, ".var", "app", "net.lutris.Lutris", "config"), dataBase: path.join(home, ".var", "app", "net.lutris.Lutris", "data") },
  ];
  const result = [];
  for (const { installation, configBase, dataBase } of layouts) {
    signal?.throwIfAborted();
    const legacy = path.join(configBase, "lutris"), dataRoot = path.join(dataBase, "lutris");
    const configRoot = await fs.stat(legacy).then(stat => stat.isDirectory() ? legacy : dataRoot, () => dataRoot);
    signal?.throwIfAborted();
    result.push({ installation, configRoot, dataRoot });
  }
  return result;
}

module.exports = { lutrisLocations };
