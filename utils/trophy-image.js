"use strict";
const fs = require("fs"), axios = require("axios");
function allowed(url) {
  try {
    const value = new URL(url);
    return value.protocol === "https:" && !value.port && !value.username && !value.password &&
      (value.hostname === "m.exophase.com" || !!require("./pocketpsn").imageUrl(url));
  } catch { return false; }
}
async function download(url, target, stillCurrent, cooldown) {
  if (!allowed(url)) return false;
  const exophase = new URL(url).hostname === "m.exophase.com";
  if (exophase && cooldown.error()) return false;
  let response;
  try {
    response = await axios.get(url, { responseType: "arraybuffer", timeout: 15000, maxRedirects: 0,
      maxContentLength: 4 * 1024 * 1024, maxBodyLength: 4 * 1024 * 1024 });
  } catch (error) {
    if (exophase && error.response?.status === 429) cooldown.record(require("./exophase-request-errors").retryAtFromHeader(error.response.headers?.["retry-after"]));
    return false;
  }
  if (!/^image\//i.test(response.headers["content-type"] || "")) return false;
  const { nativeImage } = require("electron");
  if (!nativeImage) return false;
  const image = nativeImage.createFromBuffer(Buffer.from(response.data));
  if (image.isEmpty()) return false;
  const size = image.getSize();
  if (!size.width || !size.height || size.width > 2048 || size.height > 2048) return false;
  const bytes = image.toPNG(); if (!bytes.length || bytes.length > 4 * 1024 * 1024 || !stillCurrent()) return false;
  // The caller owns an existing schema directory. Never recreate it after deletion.
  const path = require("path"), schema = path.dirname(path.dirname(target));
  if (!fs.existsSync(schema)) return false;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${require("crypto").randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, bytes, { flag: "wx" });
    fs.renameSync(temporary, target); return true;
  } finally { try { fs.unlinkSync(temporary); } catch {} }
}
module.exports = { allowed, download };
