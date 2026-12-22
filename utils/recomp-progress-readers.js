"use strict";
const fs = require("fs"), crypto = require("crypto");
function validate(spec) {
  if (spec?.reader !== "checksummed-text-v1" || spec.checksum !== "fnv1a64" ||
      typeof spec.path !== "string" || !spec.path || spec.path.length > 32768 || /[\0\r\n]/.test(spec.path) || typeof spec.header !== "string" || !spec.header.endsWith("\n") ||
      spec.header.length > 512 || !/^[\x20-\x7e]*\n$/.test(spec.header) ||
      !["seconds", "milliseconds", "auto"].includes(spec.timestampUnit) ||
      !Number.isInteger(spec.maxRecords) || spec.maxRecords < 1 || spec.maxRecords > 4096) throw new Error("Invalid checksummed text progress declaration");
}
function checksumOf(data, end) {
  let checksum = 14695981039346656037n;
  for (const byte of data.subarray(0, end)) checksum = BigInt.asUintN(64, (checksum ^ BigInt(byte)) * 1099511628211n);
  return checksum;
}
function decode(data, spec, schema, checksum) {
  validate(spec);
  if (data.length > 256 * 1024 || !data.subarray(0, Buffer.byteLength(spec.header)).equals(Buffer.from(spec.header)) || data.at(-1) !== 10) throw new Error("Incomplete or mismatched progress header");
  const end = data.lastIndexOf(Buffer.from("END "));
  if (end < Buffer.byteLength(spec.header) || data[end - 1] !== 10) throw new Error("Incomplete progress checksum footer");
  const footer = /^END (\d+) ([0-9a-f]{1,16})\n$/i.exec(data.subarray(end).toString("ascii"));
  checksum ??= checksumOf(data, end);
  if (!footer || BigInt("0x" + footer[2]) !== checksum) throw new Error("Invalid progress checksum");
  const body = data.subarray(Buffer.byteLength(spec.header), end).toString("utf8"), lines = body ? body.slice(0, -1).split("\n") : [];
  if (Number(footer[1]) !== lines.length || lines.length > spec.maxRecords) throw new Error("Invalid progress record count");
  const ids = new Set(schema.map(row => String(row.name))), seen = new Set();
  return lines.map(line => {
    const match = /^(0|[1-9]\d{0,3}) ([1-9]\d{0,15})$/.exec(line);
    if (!match || !ids.has(match[1]) || seen.has(match[1])) throw new Error("Unknown or duplicate progress achievement ID");
    seen.add(match[1]);
    const stamp = Number(match[2]), time = spec.timestampUnit === "seconds" || spec.timestampUnit === "auto" && stamp < 100000000000 ? stamp * 1000 : stamp;
    if (!Number.isSafeInteger(time) || time <= 0 || time > 8640000000000000) throw new Error("Invalid progress timestamp");
    return { key: `${match[1]}:1`, id: match[1], time, context: "" };
  });
}
function parse(data, spec, schema) { return decode(data, spec, schema); }
function result(data, spec, schema, stat, checksum) {
  return { name: spec.path, hash: crypto.createHash("sha256").update(data).digest("hex"), size: data.length,
    mtimeMs: stat.mtimeMs, identity: `${stat.dev}:${stat.ino}`, head: data.subarray(0, Math.min(256, data.length)),
    records: decode(data, spec, schema, checksum), hasMarkers: false };
}
function schema(config) { return JSON.parse(fs.readFileSync(require("path").join(config.config_path, "achievements.json"), "utf8")); }
function readSync(config) {
  const spec = config.recomp_source_progress;
  let fd;
  try {
    validate(spec);
    if (!require("./recomp-source-contract").allowed(spec.path)) throw new Error("Linked progress source");
    fd = fs.openSync(spec.path, "r"); const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 256 * 1024) throw new Error("Invalid progress source size");
    const data = Buffer.alloc(stat.size); if (fs.readSync(fd, data, 0, data.length, 0) !== data.length) throw new Error("Progress source changed during reading");
    const after = fs.fstatSync(fd), current = fs.lstatSync(spec.path);
    if (stat.size !== after.size || stat.mtimeMs !== after.mtimeMs || current.ino !== stat.ino || current.dev !== stat.dev || current.isSymbolicLink()) throw new Error("Progress source changed during reading");
    return { files: [result(data, spec, schema(config), stat)], sourcePath: spec.path, observedAt: Date.now() };
  } catch (error) { return { files: [{ name: spec.path, ...(error.code === "ENOENT" || error.code === "ENOTDIR" ? { missing: true } : { error: error.message }) }], observedAt: Date.now() }; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
async function read(config) {
  const spec = config.recomp_source_progress;
  let handle;
  try {
    validate(spec);
    if (!require("./recomp-source-contract").allowed(spec.path)) throw new Error("Linked progress source");
    handle = await fs.promises.open(spec.path, "r"); const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 256 * 1024) throw new Error("Invalid progress source size");
    const data = Buffer.alloc(stat.size), { bytesRead } = await handle.read(data, 0, data.length, 0);
    if (bytesRead !== data.length) throw new Error("Progress source changed during reading");
    const after = await handle.stat(), current = await fs.promises.lstat(spec.path);
    if (stat.size !== after.size || stat.mtimeMs !== after.mtimeMs || current.ino !== stat.ino || current.dev !== stat.dev || current.isSymbolicLink()) throw new Error("Progress source changed during reading");
    const end = data.lastIndexOf(Buffer.from("END ")); let checksum = 14695981039346656037n;
    for (let at = 0; at < end; at++) {
      checksum = BigInt.asUintN(64, (checksum ^ BigInt(data[at])) * 1099511628211n);
      if (at && at % 4096 === 0) await new Promise(resolve => setImmediate(resolve));
    }
    return { files: [result(data, spec, schema(config), stat, checksum)], sourcePath: spec.path, observedAt: Date.now() };
  } catch (error) { return { files: [{ name: spec.path, ...(error.code === "ENOENT" || error.code === "ENOTDIR" ? { missing: true } : { error: error.message }) }], observedAt: Date.now() }; }
  finally { if (handle) await handle.close().catch(() => {}); }
}
module.exports = { validate, parse, readSync, read };
