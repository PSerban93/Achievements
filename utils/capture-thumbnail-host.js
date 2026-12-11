"use strict";

// A separate Electron main process owns all synchronous image decoding. It never
// loads the application, its logger, preferences, windows or capture providers.
const { app, nativeImage } = require("electron");
const fs = require("fs").promises;
const path = require("path");
const root = process.env.ACHIEVEMENTS_THUMBNAIL_CACHE;
if (!root || !path.isAbsolute(root) || !process.send) {
  app.exit(1);
} else {
  if (process.platform === "darwin") app.setActivationPolicy("accessory");
  app.disableHardwareAcceleration();
  require("fs").mkdirSync(path.join(root, "host-profile"), { recursive: true });
  app.setPath("userData", path.join(root, "host-profile"));
  app.on("window-all-closed", () => {});
  process.once("disconnect", () => app.exit(0));
  let busy = false;
  process.on("message", async message => {
    if (message?.type !== "capture-thumbnail:create" || busy || !/^[a-f0-9]{64}$/.test(message.key || "")) return;
    busy = true;
    const temporary = path.join(root, message.key + ".part");
    try {
      const stat = await fs.stat(message.source);
      if (!stat.isFile() || stat.size !== message.size || stat.mtimeMs !== message.modifiedAt) throw Error("Capture changed before thumbnail generation");
      let image = nativeImage.createFromPath(message.source);
      if (image.isEmpty()) throw Error("Capture could not be decoded");
      const size = image.getSize(), ratio = Math.min(1, 512 / size.width, 512 / size.height);
      if (!Number.isFinite(ratio) || ratio <= 0) throw Error("Invalid capture dimensions");
      image = image.resize({ width: Math.max(1, Math.round(size.width * ratio)), height: Math.max(1, Math.round(size.height * ratio)), quality: "good" });
      const after = await fs.stat(message.source);
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw Error("Capture changed during thumbnail generation");
      await fs.writeFile(temporary, image.toJPEG(80));
      await fs.rename(temporary, path.join(root, message.key + ".jpg"));
      process.send?.({ id: message.id, ok: true });
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      process.send?.({ id: message.id, ok: false, error: error.message });
    } finally { busy = false; }
  });
}
