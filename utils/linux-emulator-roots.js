"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
function emulatorRoots({ env = process.env, home = os.homedir(), io = fs } = {}) {
  const config = env.XDG_CONFIG_HOME || path.join(home, ".config"), data = env.XDG_DATA_HOME || path.join(home, ".local/share");
  const roots = [];
  const children = root => { try { return io.readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name); } catch { return []; } };
  const rpcs3 = [path.join(config, "rpcs3"), path.join(data, "rpcs3"), path.join(home, ".var/app/net.rpcs3.RPCS3/config/rpcs3")];
  for (const base of rpcs3) {
    let hdd = path.join(base, "dev_hdd0");
    try {
      const file = path.join(base, "vfs.yml");
      if (io.statSync(file).size < 1024 * 1024) {
        const parsed = require("yaml").parse(io.readFileSync(file, "utf8"), { maxAliasCount: 50 });
        const value = parsed?.["/dev_hdd0/"];
        if (typeof value === "string") {
          const resolved = value.replace(/\$\(EmulatorDir\)/g, base + path.sep).replace(/\$\(ConfigDir\)/g, base + path.sep);
          if (path.isAbsolute(resolved)) hdd = resolved;
        }
      }
    } catch {}
    for (const user of children(path.join(hdd, "home"))) if (/^\d+$/.test(user)) roots.push(path.join(hdd, "home", user, "trophy"));
  }
  for (const base of [path.join(config, "shadPS4"), path.join(data, "shadPS4"), path.join(data, "shadps4"),
    path.join(home, ".var/app/net.shadps4.shadPS4/config/shadPS4"), path.join(home, ".var/app/net.shadps4.shadPS4/data/shadPS4")]) {
    for (const userRoot of [base, path.join(base, "user")]) {
      roots.push(path.join(userRoot, "trophy"));
      for (const user of children(path.join(userRoot, "home"))) if (/^\d+$/.test(user)) roots.push(path.join(userRoot, "home", user, "trophy"));
    }
  }
  return [...new Set(roots)];
}
module.exports = { emulatorRoots };
