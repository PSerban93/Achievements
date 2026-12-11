"use strict";

// Packaging tool, not a startup step. Never run scripts supplied by a theme.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const AdmZip = require("adm-zip");
const { MANIFEST, XBOX_ADAPTER, inspectArchive, archivePath } = require("../utils/san-custom-runtime");

function packageSanCustomRuntime({ source, customFiles, output, adapter = "" }) {
  if (fs.existsSync(output)) throw Error("Output already exists; choose a new archive path.");
  const zip = new AdmZip(source);
  const theme = JSON.parse(zip.readAsText("usertheme.json"));
  const preset = String(theme.customisation?.preset || "default").toLowerCase();
  if (!/^[a-z0-9]+$/.test(preset)) throw Error("Invalid SAN base preset.");
  for (const entry of zip.getEntries()) {
    if (!archivePath(entry.entryName.replace(/[/\\]$/, ""))) throw Error("Unsafe source archive entry.");
  }
  const root = fs.realpathSync(customFiles);
  const copied = new Set();
  function include(relative) {
    const safe = archivePath(relative.replace(/\\/g, "/"));
    if (!safe) throw Error(`Invalid custom file: ${relative}`);
    if (copied.has(safe)) return;
    const file = fs.realpathSync(path.join(root, ...safe.split("/")));
    if (!file.startsWith(root + path.sep) || !fs.statSync(file).isFile()) throw Error(`Custom file escaped source folder: ${safe}`);
    if (fs.statSync(file).size > 32 * 1024 * 1024) throw Error(`Custom file is too large: ${safe}`);
    copied.add(safe);
    const bytes = fs.readFileSync(file);
    zip.addFile(`customfiles/${safe}`, bytes);
    if (!safe.endsWith(".css")) return;
    const css = bytes.toString("utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    // CSS imports would need parsing/evaluation beyond a portable asset bundle.
    if (/@import\b/i.test(css)) throw Error("Inline CSS imports before packaging the preset.");
    for (const match of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]+))\s*\)/gi)) {
      const reference = match[1] ?? match[2] ?? match[3];
      if (!reference || reference.startsWith("#") || reference.startsWith("data:")) continue;
      if (/^(?:[a-z]+:|\/)/i.test(reference)) throw Error(`Custom CSS asset must be relative: ${reference}`);
      const decoded = decodeURIComponent(reference.split(/[?#]/)[0]);
      include(path.posix.normalize(path.posix.join(path.posix.dirname(safe), decoded)));
    }
  }
  const styles = `notify/presets/${preset}/styles.css`;
  include(styles);
  const manifest = { version: 1, preset, styles: `customfiles/${styles}` };
  if (adapter) {
    if (adapter !== XBOX_ADAPTER || preset !== "xboxone") throw Error("Unsupported custom adapter for this preset.");
    const css = fs.readFileSync(path.join(root, styles), "utf8");
    if (!css.includes("USER_MOD:XBOXONE_PLAT_MYTHIC_CONFIG") || !css.includes("USER_MOD:XBOXONE_LAUREL_ANIM"))
      throw Error("The selected files do not contain the Xbox Series X custom runtime.");
    manifest.adapter = adapter;
    // Reserve a stable, padded paint envelope; the renderer measures the actual
    // plate from the text. Transparent space must not clip the Mythic GIF.
    manifest.dimensions = { width: 420, height: 50, offset: 20 };
    manifest.paintPadding = 80;
    manifest.assets = {};
    for (const [key, name] of [["rareLaurel", "xbox_laurel_rare.gif"], ["platinumLaurel", "xbox_laurel_mythic.gif"]]) {
      include(`img/laurel/${name}`);
      manifest.assets[key] = `customfiles/img/laurel/${name}`;
    }
  }
  // SAN exports keep installation-specific paths even for packed assets.
  // Rewrite only references with a matching asset in this archive.
  const assetNames = new Set(zip.getEntries().filter(e => !e.isDirectory).map(e => e.entryName.replace(/\\/g, "/")));
  function portable(value) {
    if (Array.isArray(value)) return value.map(portable);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, portable(v)]));
    if (typeof value !== "string") return value;
    const asset = `assets/${path.win32.basename(value)}`;
    return assetNames.has(asset) ? asset : value;
  }
  theme.customisation = portable(theme.customisation);
  theme.usecustomfiles = true;
  zip.updateFile("usertheme.json", Buffer.from(JSON.stringify(theme, null, 2) + "\n"));
  zip.addFile(MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2) + "\n"));
  const checked = inspectArchive(zip, theme, preset);
  if (checked.status !== "ready") throw Error(checked.error || "Invalid custom runtime.");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const staging = path.join(path.dirname(output), `.san-stage-${crypto.randomUUID()}`);
  try {
    zip.writeZip(staging);
    // Exclusive copy avoids replacing a file created while packaging.
    fs.copyFileSync(staging, output, fs.constants.COPYFILE_EXCL);
  } finally { fs.rmSync(staging, { force: true }); }
  return { output, files: copied.size, adapter: adapter || "css" };
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.length % 2 || args.some((arg, i) => i % 2 === 0 && !["--source", "--custom-files", "--output", "--adapter"].includes(arg)))
      throw Error("Usage: node build/package-san-custom-runtime.js --source theme.san --custom-files SAN/customfiles --output portable.san [--adapter xbox-series-x-v1]");
    const options = Object.fromEntries(Array.from({ length: args.length / 2 }, (_, i) => [args[i * 2].slice(2), args[i * 2 + 1]]));
    if (!options.source || !options["custom-files"] || !options.output) throw Error("Source, custom-files and output are required.");
    console.log(JSON.stringify(packageSanCustomRuntime({ ...options, customFiles: options["custom-files"] })));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { packageSanCustomRuntime };
