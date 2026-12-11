"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { pipeline } = require("stream/promises");

// The bundled Linux runtime contains regular files/directories. Reject links
// and paths outside the empty staging directory rather than relying on tar's
// platform-specific extraction behavior. No shell interpolation is involved.
async function extractLinuxRuntime(archive, destination, options = {}) {
  const root = path.resolve(destination);
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(new Error("Schema Parse extraction timed out")), options.extractionTimeoutMs || 120_000);
  timer.unref?.();
  const extract = require("tar-stream").extract();
  let count = 0, total = 0, entryWork = Promise.resolve();
  extract.on("entry", (header, input, next) => {
    entryWork = (async () => {
      signal.throwIfAborted();
      const name = String(header.name || "").replace(/\\/g, "/");
      if (++count > 20_000 || !Number.isSafeInteger(header.size) || header.size < 0 || (total += header.size) > 512 * 1024 * 1024) throw new Error("Schema Parse archive exceeds extraction limits");
      if (path.posix.isAbsolute(name) || path.win32.isAbsolute(name) || name.split("/").includes("..") || name.includes("\0")) throw new Error("Schema Parse archive path escapes its runtime");
      const target = path.resolve(root, ...name.split("/"));
      const relative = path.relative(root, target);
      if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw new Error("Schema Parse archive path escapes its runtime");
      if (header.type === "directory") { await fs.promises.mkdir(target, { recursive: true }); input.resume(); return; }
      if (header.type !== "file" || target === root) throw new Error("Unsupported entry in Schema Parse archive");
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      await pipeline(input, fs.createWriteStream(target, { flags: "wx", mode: (header.mode || 0o644) & 0o777 }), { signal });
      if (process.platform !== "win32") await fs.promises.chmod(target, (header.mode || 0o644) & 0o777);
    })();
    entryWork.then(next, error => extract.destroy(error));
  });
  try {
    await fs.promises.mkdir(root, { recursive: true });
    await pipeline(fs.createReadStream(archive), zlib.createGunzip(), extract, { signal });
    await entryWork;
  } catch (error) {
    controller.abort(error); await entryWork.catch(() => {});
    throw options.signal?.aborted ? options.signal.reason : error;
  } finally { clearTimeout(timer); }
}
module.exports = { extractLinuxRuntime };
