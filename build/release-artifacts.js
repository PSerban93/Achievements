"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto"), cp = require("child_process");
const yaml = require("yaml");

async function digest(file) {
  const sha256 = crypto.createHash("sha256"), sha512 = crypto.createHash("sha512");
  for await (const chunk of fs.createReadStream(file)) { sha256.update(chunk); sha512.update(chunk); }
  return { sha256: sha256.digest("hex"), sha512: sha512.digest("base64"), bytes: fs.statSync(file).size };
}
function nameOnly(name) {
  if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) throw Error(`Invalid release asset name: ${name}`);
  return name;
}
function validateUpdate(info, version, files) {
  if (info?.version !== version || !Array.isArray(info.files) || !info.files.length) throw Error("Missing or mismatched update metadata");
  for (const entry of info.files) {
    const name = nameOnly(decodeURIComponent(entry.url || "")), file = files.find(row => row.file === name);
    if (!file || entry.sha512 !== file.sha512 || entry.size !== file.bytes) throw Error(`Update metadata does not match ${name}`);
  }
  const primary = info.files.find(entry => entry.url === info.path);
  if (!primary || primary.sha512 !== info.sha512) throw Error("Primary update reference does not match the verified files");
}
async function writeManifest(platform, arch, files, { root = path.resolve(__dirname, ".."), commit,
  signed = false, updates } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const output = path.resolve(root, pkg.build.directories.output);
  const rows = [];
  for (const row of files) rows.push({ file: nameOnly(row.file), ...await digest(path.join(output, row.file)) });
  const metadata = [];
  for (const file of fs.readdirSync(output).filter(name => name.endsWith(platform === "linux" ? "-linux.yml" : "-mac.yml"))) {
    const info = yaml.parse(fs.readFileSync(path.join(output, file), "utf8"));
    if (info?.version !== pkg.version) continue;
    validateUpdate(info, pkg.version, rows);
    metadata.push({ file: nameOnly(file), info });
  }
  if (updates && !metadata.length) throw Error("Automatic updates are enabled but no verified update metadata was generated");
  const manifest = { schema: 1, version: pkg.version, platform, arch, signed, updates: !!updates,
    commit: commit || cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    files: rows, metadata };
  fs.writeFileSync(path.join(output, `release-${platform}-${arch}.json`), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}
async function collect({ root = path.resolve(__dirname, ".."), input, output, commit }) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const plugin = JSON.parse(fs.readFileSync(path.join(root, "integrations/decky/package.json"), "utf8"));
  if (!input || !output || !/^[a-f0-9]{40,64}$/.test(commit || "")) throw Error("Release input, output and exact source commit are required");
  if (fs.existsSync(output) && fs.readdirSync(output).length) throw Error("Release staging directory must be empty");
  const expected = [
    ["linux", "x64", "linux", [`${pkg.build.productName}-${pkg.version}-linux-x86_64.AppImage`, `${pkg.build.productName}-${pkg.version}-linux-x64.tar.gz`, `Achievements-Decky-${plugin.version}.zip`]],
    ...["x64", "arm64"].map(arch => ["darwin", arch, `macos-${arch}`, ["dmg", "zip"].map(ext => `${pkg.build.productName}-${pkg.version}-mac-${arch}.${ext}`)]),
  ];
  const manifests = [], assets = new Map(), metadata = new Map();
  // Validate every build before creating or modifying a GitHub draft.
  for (const [platform, arch, directory, names] of expected) {
    const base = path.join(input, directory);
    const manifest = JSON.parse(fs.readFileSync(path.join(base, `release-${platform}-${arch}.json`), "utf8"));
    if (manifest.schema !== 1 || manifest.version !== pkg.version || manifest.platform !== platform || manifest.arch !== arch || manifest.commit !== commit)
      throw Error(`Release manifest mismatch: ${directory}`);
    if (typeof manifest.signed !== "boolean" || manifest.updates !== (pkg.appUpdatesEnabled !== false && (platform === "linux" || manifest.signed)))
      throw Error(`Inconsistent update policy: ${directory}`);
    if (JSON.stringify(manifest.files.map(row => row.file).sort()) !== JSON.stringify(names.sort())) throw Error(`Unexpected or missing release files: ${directory}`);
    for (const row of manifest.files) {
      const source = path.join(base, nameOnly(row.file));
      if (!fs.lstatSync(source).isFile()) throw Error(`Release asset is not a regular file: ${row.file}`);
      const actual = await digest(source);
      if (actual.sha256 !== row.sha256 || actual.sha512 !== row.sha512 || actual.bytes !== row.bytes) throw Error(`Release asset hash mismatch: ${row.file}`);
      if (assets.has(row.file)) throw Error(`Duplicate release asset: ${row.file}`);
      assets.set(row.file, { source, ...actual });
    }
    if (manifest.updates) {
      if (!manifest.metadata?.length) throw Error(`Missing update metadata: ${directory}`);
      for (const item of manifest.metadata) {
        const name = nameOnly(item.file);
        if (!name.endsWith(platform === "linux" ? "-linux.yml" : "-mac.yml")) throw Error(`Wrong update channel file: ${name}`);
        validateUpdate(item.info, pkg.version, manifest.files);
        if (!metadata.has(name)) metadata.set(name, []);
        metadata.get(name).push(item.info);
      }
    }
    manifests.push(manifest);
  }
  const mac = manifests.filter(row => row.platform === "darwin");
  if (mac[0].signed !== mac[1].signed || mac[0].updates !== mac[1].updates || mac.some(row => row.updates && !row.signed))
    throw Error("macOS architectures must use the same signing/update policy");
  if (mac[0].updates) for (const infos of [...metadata].filter(([name]) => name.endsWith("-mac.yml")).map(([, infos]) => infos)) {
    if (infos.length !== 2) throw Error("macOS update metadata must cover both architectures");
  }
  fs.mkdirSync(output, { recursive: true });
  for (const [name, file] of assets) fs.copyFileSync(file.source, path.join(output, name));
  for (const [name, infos] of metadata) {
    const files = infos.flatMap(info => info.files);
    if (new Set(files.map(row => row.url)).size !== files.length) throw Error(`Duplicate update entry in ${name}`);
    const merged = { ...infos[0], files, path: files[0].url, sha512: files[0].sha512 };
    fs.writeFileSync(path.join(output, name), yaml.stringify(merged));
  }
  const hashes = [];
  for (const name of fs.readdirSync(output).sort()) hashes.push(`${(await digest(path.join(output, name))).sha256}  ${name}`);
  // Windows is built and attached separately; this list describes CI assets.
  fs.writeFileSync(path.join(output, "SHA256SUMS-linux-macos-decky.txt"), hashes.join("\n") + "\n");
  return { version: pkg.version, files: fs.readdirSync(output).sort(), macSigned: mac[0].signed, macUpdates: mac[0].updates };
}
module.exports = { digest, nameOnly, validateUpdate, writeManifest, collect };
