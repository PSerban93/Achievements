"use strict";
function supportedGameUri(uri) {
  if (typeof uri !== "string" || /[\s\0]/.test(uri)) return false;
  if (/^(?:steam:\/\/rungameid\/\d+|lutris:rungame\/[^\s?#]+|heroic:\/\/launch\/(?:legendary|gog)\/[^\s?#]+)$/.test(uri)) return true;
  if (/^steam:\/\/run\/\d+\/\/[^/\s]*\/$/.test(uri)) {
    try { return !/[\0\r\n]/.test(decodeURIComponent(uri.split("//").at(-1).slice(0, -1))); } catch { return false; }
  }
  try {
    const url = new URL(uri);
    return url.protocol === "heroic:" && url.hostname === "launch" && !url.username && !url.password && !url.port && !url.hash &&
      ["", "/"].includes(url.pathname) && ["legendary", "gog"].includes(url.searchParams.get("runner")) &&
      !!url.searchParams.get("appName") && !/[\0\r\n]/.test(url.searchParams.get("appName")) &&
      [...url.searchParams.keys()].every(key => ["appName", "runner", "arg"].includes(key)) &&
      url.searchParams.getAll("appName").length === 1 && url.searchParams.getAll("runner").length === 1 &&
      url.searchParams.getAll("arg").every(value => !/[\0\r\n]/.test(decodeURIComponent(value)));
  } catch { return false; }
}
function openGameUri(uri, { start = require("child_process").spawn, settleMs = 2000 } = {}) {
  if (!supportedGameUri(uri)) return Promise.reject(new Error("Unsupported game launcher URI"));
  return new Promise((resolve, reject) => {
    let settled = false, stderr = "";
    const child = start("xdg-open", [uri], { detached: true, stdio: ["ignore", "ignore", "pipe"] });
    const finish = error => {
      if (settled) return; settled = true; clearTimeout(timer);
      child.stderr?.destroy(); child.unref?.();
      if (error) reject(error); else resolve();
    };
    const timer = setTimeout(() => finish(), settleMs);
    child.stderr?.on("data", bytes => { stderr = (stderr + bytes).slice(-2048); });
    child.once("error", error => finish(error));
    child.once("exit", code => finish(code === 0 ? null : new Error(stderr.trim() || `Game launcher exited with ${code}`)));
  });
}
module.exports = { openGameUri, supportedGameUri };
