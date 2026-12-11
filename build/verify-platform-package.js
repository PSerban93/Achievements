"use strict";
const fs = require("fs"), path = require("path"), assert = require("assert/strict");

function verify(platform = process.platform, arch = process.arch, projectDir = path.resolve(__dirname, "..")) {
  const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, "package.json"), "utf8"));
  const output = path.resolve(projectDir, pkg.build?.directories?.output || "dist");
  const prefix = `${pkg.build.productName}-${pkg.version}-${platform === "darwin" ? "mac" : platform}-${arch}`;
  const files = [];
  const check = (name, signature, offset = 0) => {
    const file = path.join(output, name), stat = fs.statSync(file);
    assert(stat.isFile() && stat.size > 1024, `Missing or empty package: ${name}`);
    const descriptor = fs.openSync(file, "r");
    try {
      const bytes = Buffer.alloc(signature.length);
      assert.equal(fs.readSync(descriptor, bytes, 0, bytes.length, offset < 0 ? stat.size + offset : offset), bytes.length);
      assert(bytes.equals(Buffer.from(signature)), `Invalid package format: ${name}`);
    } finally { fs.closeSync(descriptor); }
    files.push({ file: name, bytes: stat.size });
    return file;
  };
  if (platform === "linux") {
    // AppImage follows AppImageKit's architecture names; tar.gz uses Node's.
    const appImageArch = arch === "x64" ? "x86_64" : arch;
    const appImage = check(`${pkg.build.productName}-${pkg.version}-linux-${appImageArch}.AppImage`, [127, 69, 76, 70]);
    const descriptor = fs.openSync(appImage, "r"), elf = Buffer.alloc(20);
    try { fs.readSync(descriptor, elf, 0, elf.length, 0); }
    finally { fs.closeSync(descriptor); }
    assert(elf[4] === 2 && elf[5] === 1 && elf.readUInt16LE(18) === 62, "Linux AppImage must be ELF64 x86-64");
    check(prefix + ".tar.gz", [31, 139]);
    const plugin = JSON.parse(fs.readFileSync(path.join(projectDir, "integrations/decky/package.json"), "utf8"));
    const file = check(`Achievements-Decky-${plugin.version}.zip`, [80, 75]);
    const zip = new (require("adm-zip"))(file);
    const expected = ["main.py", "plugin.json", "package.json", "dist/index.js", "README.md"].map(name => "Achievements/" + name).sort();
    assert.deepEqual(zip.getEntries().map(row => row.entryName).sort(), expected, "Decky ZIP contains missing or unexpected files");
    assert.equal(JSON.parse(zip.readAsText("Achievements/package.json")).version, plugin.version);
    assert.equal(JSON.parse(zip.readAsText("Achievements/plugin.json")).name, "Achievements by JokerVerse");
    assert(zip.readFile("Achievements/dist/index.js").length > 1024, "Decky bundle is empty");
  } else if (platform === "darwin") {
    check(prefix + ".dmg", [107, 111, 108, 121], -512);
    const file = check(prefix + ".zip", [80, 75]);
    const zip = new (require("adm-zip"))(file);
    const executable = zip.getEntries().find(row => row.entryName.endsWith(".app/Contents/MacOS/" + pkg.build.productName));
    assert(executable && !executable.isDirectory, "macOS ZIP has no application executable");
    const binary = zip.readFile(executable), magic = binary.readUInt32LE(0);
    assert.equal(magic, 0xfeedfacf, "Expected a thin 64-bit Mach-O executable");
    assert.equal(binary.readUInt32LE(4), arch === "arm64" ? 0x0100000c : 0x01000007, "macOS executable architecture does not match the artifact name");
    for (const name of ["controller", "recorder"]) {
      const entry = zip.getEntries().find(row => row.entryName.endsWith(`.app/Contents/Resources/macos-native/achievements-${name}-macos`));
      assert(entry, `macOS ZIP has no ${name} helper`);
      const bytes = zip.readFile(entry);
      assert(bytes.length > 12 && bytes.readUInt32LE(0) === 0xfeedfacf && bytes.readUInt32LE(4) === (arch === "arm64" ? 0x0100000c : 0x01000007), `Invalid ${name} helper architecture`);
    }
    const archive = zip.getEntries().find(row => row.entryName.endsWith(`.app/Contents/Resources/tools/schema_parse_macos_${arch}.tar.gz`));
    const provenance = zip.getEntries().find(row => row.entryName.endsWith(`.app/Contents/Resources/tools/schema_parse_macos_${arch}.provenance.json`));
    assert(archive && provenance, "macOS ZIP has no Schema Parse runtime or provenance");
    const manifest = JSON.parse(zip.readAsText(provenance));
    assert.equal(manifest.arch, arch);
    assert.equal(require("crypto").createHash("sha256").update(zip.readFile(archive)).digest("hex"), manifest.sha256, "Packaged macOS Schema Parse hash mismatch");
  } else throw new Error("Package validation supports Linux and macOS only");
  if (platform === "darwin" && process.platform === "darwin") {
    const signing = require("./macos-signing-policy").macosSigningPolicy();
    const bundle = path.join(output, arch === "arm64" ? "mac-arm64" : "mac", `${pkg.build.productName}.app`);
    const cp = require("child_process");
    cp.execFileSync("codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "pipe" });
    const details = cp.spawnSync("codesign", ["--display", "--verbose=4", bundle], { encoding: "utf8" });
    if (details.status !== 0 || !(signing.signed ? /Authority=Developer ID Application:/ : /Signature=adhoc/).test(details.stderr))
      throw Error("macOS application signing does not match the selected policy");
    if (signing.signed) cp.execFileSync("xcrun", ["stapler", "validate", bundle], { stdio: "pipe" });
    const bundled = JSON.parse(require("@electron/asar").extractFile(path.join(bundle, "Contents/Resources/app.asar"), "package.json").toString());
    if (!signing.signed && bundled.appUpdatesEnabled !== false) throw Error("Ad-hoc macOS builds must use manual updates");
  }
  console.log(JSON.stringify({ platform, arch, packages: files }));
  return files;
}
if (require.main === module) (async () => {
  const platform = process.argv[2], arch = process.argv[3];
  const files = verify(platform, arch), pkg = require("../package.json");
  const signing = platform === "darwin" ? require("./macos-signing-policy").macosSigningPolicy() : { signed: false, updates: true };
  await require("./release-artifacts").writeManifest(platform, arch, files, {
    signed: signing.signed, updates: signing.updates && pkg.appUpdatesEnabled !== false,
  });
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
module.exports = { verify };
