"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const crc32 = require("crc-32");
const { token, allowed, samePath } = require("./evac-installation");
const grades = { platinum: "P", gold: "G", silver: "S", bronze: "B" };

function definitionHash(schema) {
  const bytes = Buffer.alloc(512), seen = new Set();
  if (!Array.isArray(schema) || !schema.length || schema.length > 128) throw new Error("Invalid EVAC PS4 trophy definitions");
  for (const entry of schema) {
    const id = Number(entry.name), grade = grades[entry.trophyType], parent = Number(entry.ps4_recomp_platinum_id ?? -1);
    if (!Number.isInteger(id) || id < 0 || id >= 128 || seen.has(id) || !grade || !Number.isInteger(parent) || parent < -1 || parent >= 128) throw new Error("Invalid EVAC PS4 trophy identity");
    seen.add(id);
    bytes[id * 4] = 1; bytes[id * 4 + 1] = grade.charCodeAt(0); bytes.writeInt16LE(parent, id * 4 + 2);
  }
  // The native array initializes absent definitions with parent = -1, too.
  for (let id = 0; id < 128; id++) if (!seen.has(id)) bytes.writeInt16LE(-1, id * 4 + 2);
  for (const entry of schema) {
    const parent = Number(entry.ps4_recomp_platinum_id ?? -1);
    if (entry.trophyType === "platinum" && parent !== -1 || parent >= 0 && (parent === Number(entry.name) || schema.find(item => Number(item.name) === parent)?.trophyType !== "platinum")) throw new Error("Invalid EVAC PS4 Platinum relationship");
  }
  return crypto.createHash("sha256").update(bytes).digest("hex");
}
function paths(config) {
  if (config.ps4_recomp_port !== "evac" || !token(config.ps4_recomp_evac_game_id) || !token(config.ps4_recomp_evac_profile) ||
      !/^CUSA\d{5}$/.test(config.ps4_recomp_title_id || "") || !Number.isInteger(config.ps4_recomp_trophy_set) ||
      config.ps4_recomp_trophy_set < 0 || config.ps4_recomp_trophy_set >= 100 || !path.isAbsolute(config.ps4_recomp_install_root || "")) throw new Error("Invalid EVAC PS4 progress configuration");
  const user = path.join(config.ps4_recomp_install_root, "user-data", config.ps4_recomp_evac_game_id, config.ps4_recomp_evac_profile);
  if (!samePath(user, config.ps4_recomp_user_root)) throw new Error("EVAC PS4 profile does not match its user directory");
  const root = path.join(user, "profiles", "1000", config.ps4_recomp_title_id, "trophy"), slot = `service-${config.ps4_recomp_trophy_set}`;
  const files = [path.join(root, ".kt-transactions", slot, "work", "unlocks.bin"), path.join(root, slot, "unlocks.bin")];
  if (files.some(file => !allowed(file))) throw new Error("Linked or inaccessible EVAC PS4 progress source");
  return files;
}
function journalSource(config, name) { return config.ps4_recomp_port === "evac" && path.basename(name) === "unlocks.bin"; }
function decode(bytes, schema, expectedHash) {
  if (bytes.length > 128 * 64) throw new Error("Oversized EVAC PS4 trophy journal");
  const hash = definitionHash(schema);
  if (!/^[a-f0-9]{64}$/.test(expectedHash || "") || hash !== expectedHash) throw new Error("EVAC PS4 schema differs from its native trophy definitions; rescan this game");
  const valid = new Set(schema.map(entry => Number(entry.name))), unlocked = new Map();
  for (let at = 0; at + 64 <= bytes.length; at += 64) {
    const record = bytes.subarray(at, at + 64), id = record.readUInt32LE(40), micros = record.readBigUInt64LE(48);
    if (record.toString("ascii", 0, 8) !== "KTTRP001" || record.subarray(8, 40).toString("hex") !== hash ||
        !valid.has(id) || unlocked.has(id) || record.readUInt32LE(44) !== 0 || !micros || micros > 8640000000000000000n ||
        record.readUInt32LE(56) !== at / 64 + 1 || record.readUInt32LE(60) !== (crc32.buf(record.subarray(0, 60)) >>> 0)) throw new Error("Invalid EVAC PS4 trophy journal record or game identity");
    unlocked.set(id, Number(micros / 1000n));
  }
  // Match the runtime: retain complete records while a final record is being
  // written, and recover a Platinum earned by all its actual child trophies.
  for (const entry of schema.filter(item => item.trophyType === "platinum")) {
    const id = Number(entry.name), children = schema.filter(item => Number(item.ps4_recomp_platinum_id ?? -1) === id);
    if (!unlocked.has(id) && children.length && children.every(item => unlocked.has(Number(item.name)))) unlocked.set(id, Math.max(...children.map(item => unlocked.get(Number(item.name)))));
  }
  return [...unlocked].map(([id, time]) => ({ key: `${id}:1`, id: String(id), context: "", time }));
}
function collector(name, config) {
  const chunks = []; let size = 0;
  return {
    push(bytes) { size += bytes.length; if (size > 8192) throw new Error("Oversized EVAC PS4 trophy journal"); chunks.push(Buffer.from(bytes)); },
    finish(target, stat) {
      if (!paths(config).some(file => samePath(file, target))) throw new Error("EVAC PS4 trophy journal is outside the selected profile");
      const bytes = Buffer.concat(chunks), schema = JSON.parse(fs.readFileSync(path.join(config.config_path, "achievements.json"), "utf8"));
      return { name, hash: crypto.createHash("sha256").update(bytes).digest("hex"), size, mtimeMs: stat.mtimeMs,
        identity: `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`, head: bytes, hasMarkers: false,
        records: decode(bytes, schema, config.ps4_recomp_evac_definition_hash) };
    },
  };
}
module.exports = { paths, journalSource, definitionHash, decode, collector };
