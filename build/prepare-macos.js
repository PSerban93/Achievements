"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { execFileSync } = require("child_process");
const { verifyMachO } = require("../utils/macos-native");
const root = path.resolve(__dirname, "..");
const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const run = (file, args, cwd = root, options = {}) => execFileSync(file, args, { cwd, stdio: "inherit", timeout: 600_000, ...options });
const output = arch => path.join(root, "utils/vendor/macos-native", arch);

function verifySchemaRuntime({ arch = process.arch, directory = path.join(root, "tools") } = {}) {
  if (!["x64", "arm64"].includes(arch)) throw Error("Unsupported macOS Schema Parse architecture");
  const archive = `schema_parse_macos_${arch}.tar.gz`;
  const manifestFile = path.join(directory, archive.replace(".tar.gz", ".provenance.json"));
  const instruction = `Provide the precompiled ${archive} and its provenance JSON in ${directory}. Achievements does not compile Schema Parse.`;
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")); }
  catch (cause) { throw new Error(`Missing or invalid macOS Schema Parse provenance. ${instruction}`, { cause }); }
  if (manifest.platform !== "darwin" || manifest.arch !== arch || manifest.archive !== archive ||
      manifest.executable !== "generate_emu_config" || !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
    throw Error(`Invalid macOS Schema Parse provenance for ${arch}. ${instruction}`);
  }
  let actual;
  try { actual = hash(path.join(directory, archive)); }
  catch (cause) { throw new Error(`Missing or unreadable macOS Schema Parse archive. ${instruction}`, { cause }); }
  if (actual !== manifest.sha256) throw Error(`macOS Schema Parse archive hash mismatch. ${instruction}`);
  return manifest;
}

function verify({ arch = process.arch, directory = path.join(root, "tools"), helpers = output(arch) } = {}) {
  const manifest = verifySchemaRuntime({ arch, directory });
  const nativeManifest = JSON.parse(fs.readFileSync(path.join(helpers, "provenance.json"), "utf8"));
  if (nativeManifest.arch !== arch) throw Error("macOS helper architecture mismatch");
  for (const name of ["controller", "recorder"]) {
    if (nativeManifest.sources?.[name] !== hash(path.join(root, "native/macos", `${name}.swift`))) throw Error(`macOS ${name} helper source changed; prepare the native helpers again`);
    const binary = path.join(helpers, `achievements-${name}-macos`);
    verifyMachO(binary, arch);
    if (hash(binary) !== nativeManifest.binaries[name]) throw Error(`macOS ${name} helper hash mismatch`);
  }
  return manifest;
}

async function prepare({ arch = process.arch } = {}) {
  if (process.platform !== "darwin") throw Error("Build the macOS runtime on macOS");
  if (!["arm64", "x64"].includes(arch) || arch !== process.arch) throw Error("Build each macOS package with Node of the target architecture");
  const binaries = output(arch);
  fs.mkdirSync(binaries, { recursive: true });
  const sourceHashes = Object.fromEntries(["controller", "recorder"].map(name => [name, hash(path.join(root, "native/macos", `${name}.swift`))]));
  let nativeState;
  try { nativeState = JSON.parse(fs.readFileSync(path.join(binaries, "provenance.json"), "utf8")); } catch {}
  for (const name of ["controller", "recorder"]) {
    const binary = path.join(binaries, `achievements-${name}-macos`);
    if (nativeState?.sources?.[name] === sourceHashes[name] && fs.existsSync(binary) && nativeState.binaries?.[name] === hash(binary)) continue;
    const staged = `${binary}.building`;
    run("xcrun", ["swiftc", "-swift-version", "5", "-O", "-target", `${arch === "x64" ? "x86_64" : "arm64"}-apple-macos13.0`, path.join(root, "native/macos", `${name}.swift`), "-o", staged]);
    verifyMachO(staged, arch);
    run("codesign", ["--force", "--sign", "-", staged]); fs.renameSync(staged, binary);
  }
  fs.writeFileSync(path.join(binaries, "provenance.json"), JSON.stringify({ arch, minimumMacOS: "13.0", sources: sourceHashes,
    binaries: Object.fromEntries(["controller", "recorder"].map(name => [name, hash(path.join(binaries, `achievements-${name}-macos`))])) }, null, 2) + "\n");
  verify({ arch });
}
if (require.main === module) prepare().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { prepare, verify, verifySchemaRuntime, output };
