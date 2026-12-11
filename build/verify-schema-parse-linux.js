"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

async function verify({ projectDir = path.resolve(__dirname, ".."), directory = path.join(projectDir, "tools") } = {}) {
  const name = "schema_parse_linux.provenance.json";
  const expected = await fs.promises.readFile(path.join(projectDir, "tools", name), "utf8");
  const actual = await fs.promises.readFile(path.join(directory, name), "utf8");
  if (actual !== expected) throw new Error("Packaged Linux Schema Parse provenance differs from the source");
  const manifest = JSON.parse(expected);
  if (manifest.platform !== "linux" || manifest.arch !== "x64" || manifest.archive !== "schema_parse_linux.tar.gz" || !/^[a-f0-9]{64}$/.test(manifest.sha256)) throw new Error("Invalid Linux Schema Parse manifest");
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(path.join(directory, manifest.archive))) hash.update(chunk);
  if (hash.digest("hex") !== manifest.sha256) throw new Error("Linux Schema Parse archive hash mismatch");
  console.log("Linux x64 Schema Parse archive and provenance verified.");
  return manifest;
}
if (require.main === module) verify().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { verify };
