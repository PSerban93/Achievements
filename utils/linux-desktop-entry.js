"use strict";
const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const { quoteDesktop } = require("./native-startup");
const desktopFile = require("../package.json").desktopName;
const desktopId = desktopFile.replace(/\.desktop$/, "");
const isDroidDeckExecutable = executable => /^\/opt\/appimages\/user\/[^/]+\/app\/[Aa]chievements$/.test(executable);

async function readOptional(file) {
  try { return (await fs.readFile(file, "utf8")).replace(/\r\n/g, "\n"); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return ""; throw error; }
}

async function install({ executable, icon, env = process.env, home = os.homedir() }) {
  if (!path.isAbsolute(executable) || !path.isAbsolute(icon)) throw new Error("Desktop entry requires absolute paths");
  const data = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  const file = path.join(data, "applications", desktopFile);
  const command = path.join(home, ".local", "bin", "achievements");
  if (isDroidDeckExecutable(executable)) {
    // DroidDeck owns the menu entry and the FEX/sandbox launch environment.
    // Retire only shortcuts generated here by older builds, never its entries.
    const previous = await readOptional(file);
    const target = /^Exec="([^"\n]+)"$/m.exec(previous)?.[1] || "";
    const wrapper = await readOptional(command);
    const wrapperTarget = /^#!\/bin\/sh\nexec '([^'\n]+)' "\$@"\n$/.exec(wrapper)?.[1] || "";
    const obsolete = [];
    if (previous.includes("\nName=Achievements\n") && previous.includes(`\nStartupWMClass=${desktopId}\n`) && isDroidDeckExecutable(target)) obsolete.push(file);
    if (isDroidDeckExecutable(wrapperTarget)) obsolete.push(command);
    for (const entry of obsolete) {
      try { await fs.unlink(entry); }
      catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
    }
    return { managedBy: "droiddeck" };
  }
  const targetIcon = path.join(data, "icons", "hicolor", "256x256", "apps", desktopId + ".png");
  const content = ["[Desktop Entry]", "Type=Application", "Name=Achievements", "Terminal=false", "Categories=Game;Utility;",
    "Exec=" + quoteDesktop(executable), "Icon=" + desktopId, "StartupWMClass=" + desktopId, ""].join("\n");
  await fs.mkdir(path.dirname(file), { recursive: true });
  if (await fs.readFile(file, "utf8").catch(() => "") !== content) {
    await fs.writeFile(file + ".tmp", content, { mode: 0o644 });
    await fs.rename(file + ".tmp", file);
  }
  await fs.mkdir(path.dirname(targetIcon), { recursive: true });
  const bytes = await fs.readFile(icon);
  if (!(await fs.readFile(targetIcon).catch(() => Buffer.alloc(0))).equals(bytes)) await fs.writeFile(targetIcon, bytes);
  const wrapper = "#!/bin/sh\nexec '" + executable.replace(/'/g, "'\\''") + "' \"$@\"\n";
  await fs.mkdir(path.dirname(command), { recursive: true });
  if (await fs.readFile(command, "utf8").catch(() => "") !== wrapper) {
    await fs.writeFile(command + ".tmp", wrapper, { mode: 0o755 });
    await fs.rename(command + ".tmp", command);
  }
}
module.exports = { install };
