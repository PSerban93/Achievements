"use strict";

// Optional, portable runtime files belong to one .san archive. A SAN
// usecustomfiles flag alone cannot describe changes to another installation.
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { pathToFileURL } = require("url");
const MANIFEST = "san-runtime.json";
const XBOX_ADAPTER = "xbox-series-x-v1";
const reportedWarnings = new Map();
const recognisedLogoRevisions = new Map();
// Recognise the original Xbox Series X family by its authored identity AND
// the actual referenced logo bytes. Neither a filename nor "xboxone" alone
// is evidence that a theme wants this layout. Explicit manifests take priority.
const XBOX_LOGO_HASHES = new Set([
  "12266cc6b1b3f2cb0716613d39e4576ca95ad4abfa5589760639df447cacd37e",
  "75780092e3600c545dc579c52b71a8778a7a293e80de2a0e03c6071487ab55e1",
  "8924dce39bc56e7e72acb0d9b8d7cdc22b85e4423da0abda554f18b213a52415",
]);

function recogniseOriginal(entries, theme, preset, sourceRevision) {
  if (preset !== "xboxone" || theme.usecustomfiles === false) return null;
  const explicit = theme.achievementsCompatibility === XBOX_ADAPTER;
  const label = String(theme.label || "").trim().toUpperCase();
  const directory = String(theme.userthemedir || "");
  if (!explicit) {
    if (label !== "XBOX SERIES X" && !/^XboxSeriesX_(?:Main_main|Rare_rare|Plat_plat)$/i.test(directory)) return null;
    const logo = theme.customisation?.customicons?.xboxone?.logo;
    if (typeof logo !== "string") return null;
    const entry = entries.get(`assets/${path.win32.basename(logo)}`);
    if (!entry || entry.header.size > 16 * 1024 * 1024) return null;
    const key = sourceRevision ? `${sourceRevision}:${entry.entryName}:${entry.header.crc}` : "";
    let matches = key ? recognisedLogoRevisions.get(key) : undefined;
    if (matches === undefined) {
      const hash = crypto.createHash("sha256").update(entry.getData()).digest("hex");
      matches = XBOX_LOGO_HASHES.has(hash);
      if (key) {
        if (recognisedLogoRevisions.size >= 128) recognisedLogoRevisions.delete(recognisedLogoRevisions.keys().next().value);
        recognisedLogoRevisions.set(key, matches);
      }
    }
    if (!matches) return null;
  }
  return {
    status: "ready", compatibility: XBOX_ADAPTER, adapter: XBOX_ADAPTER,
    dimensions: { width: 420, height: 50, offset: 20 }, paintPadding: 80,
  };
}

function archivePath(value) {
  if (typeof value !== "string" || !value || /[\x00-\x1f:#?]/.test(value)) return "";
  const name = value.replace(/\\/g, "/");
  if (name.startsWith("/") || name.split("/").some(part => !part || part === ".." || part === ".")) return "";
  return name;
}

function inspectArchive(zip, theme, preset, sourceRevision = "") {
  const entries = new Map(zip.getEntries().filter(entry => !entry.isDirectory)
    .map(entry => [entry.entryName.replace(/\\/g, "/"), entry]));
  const manifestEntry = entries.get(MANIFEST);
  if (!manifestEntry) return recogniseOriginal(entries, theme, preset, sourceRevision) ||
    { status: theme.usecustomfiles === true ? "missing" : "standard" };
  if (theme.usecustomfiles === false) return { status: "disabled" };
  try {
    if (manifestEntry.header.size > 32768) throw Error("Runtime manifest is too large.");
    const manifest = JSON.parse(manifestEntry.getData().toString("utf8"));
    if (manifest.version !== 1 || manifest.preset !== preset) throw Error("Runtime version or base preset does not match.");
    const styles = archivePath(manifest.styles);
    if (!styles?.startsWith("customfiles/") || !styles.endsWith(".css") || !entries.has(styles))
      throw Error("Packaged custom stylesheet is missing.");
    if (entries.get(styles).header.size > 1024 * 1024) throw Error("Custom stylesheet is too large.");
    const adapter = manifest.adapter || "";
    if (adapter && (adapter !== XBOX_ADAPTER || preset !== "xboxone")) throw Error("Unsupported custom runtime adapter.");
    const assets = {};
    for (const [key, value] of Object.entries(manifest.assets || {})) {
      if (!["rareLaurel", "platinumLaurel"].includes(key)) throw Error("Unsupported custom runtime asset.");
      const name = archivePath(value);
      if (!name?.startsWith("customfiles/") || !/\.(gif|png|webp|svg)$/i.test(name) || !entries.has(name))
        throw Error("Packaged custom runtime asset is missing.");
      assets[key] = name;
    }
    const dimensions = manifest.dimensions;
    if (dimensions && (![dimensions.width, dimensions.height].every(n => Number.isFinite(n) && n >= 10 && n <= 2000) ||
        !Number.isFinite(dimensions.offset) || dimensions.offset < 0 || dimensions.offset > 200))
      throw Error("Invalid custom runtime dimensions.");
    const paintPadding = manifest.paintPadding ?? 0;
    if (!Number.isFinite(paintPadding) || paintPadding < 0 || paintPadding > 200) throw Error("Invalid custom runtime paint padding.");
    return { status: "ready", styles, adapter, assets, dimensions, paintPadding };
  } catch (error) {
    return { status: "invalid", error: error.message };
  }
}

function resolveRuntime(cacheDir, runtime, runtimeRoot = path.resolve(__dirname, "..", "assets", "san-runtime")) {
  if (runtime?.status !== "ready") return null;
  if (runtime.compatibility === XBOX_ADAPTER) {
    // main.js supplies the runtime root: utils may live in app.asar.unpacked,
    // while the artwork/styles remain inside app.asar in a packaged build.
    const root = path.join(runtimeRoot, "notify", "compat", "xbox-series-x");
    const bundled = name => {
      const file = path.join(root, name);
      if (!fs.statSync(file).isFile()) throw Error(`Missing SAN compatibility resource: ${name}`);
      return pathToFileURL(file).href;
    };
    return { ...runtime, cssUrl: bundled("styles.css"), assets: {
      rareLaurel: bundled("xbox_laurel_rare.gif"),
      platinumLaurel: bundled("xbox_laurel_mythic.gif"),
    } };
  }
  const root = fs.realpathSync(cacheDir);
  const resolve = relative => {
    const name = archivePath(relative);
    if (!name) throw Error("Invalid custom runtime path.");
    const target = fs.realpathSync(path.join(root, ...name.split("/")));
    if (!target.startsWith(root + path.sep) || !fs.statSync(target).isFile()) throw Error("Custom runtime escaped its archive.");
    return pathToFileURL(target).href;
  };
  return { ...runtime, cssUrl: resolve(runtime.styles),
    assets: Object.fromEntries(Object.entries(runtime.assets).map(([key, value]) => [key, resolve(value)])) };
}

function reportUnavailable(info, warn) {
  if (!["missing", "invalid"].includes(info?.customRuntime?.status)) return;
  const revision = `${info.size}:${info.mtimeMs}:${info.customRuntime.status}`;
  if (reportedWarnings.get(info.filePath) === revision) return;
  if (reportedWarnings.size >= 128) reportedWarnings.delete(reportedWarnings.keys().next().value);
  reportedWarnings.set(info.filePath, revision);
  warn("san-presets:custom-runtime-unavailable", {
    filePath: info.filePath, status: info.customRuntime.status,
    error: info.customRuntime.error || "Export declares custom files but does not include san-runtime.json and its resources.",
  });
}

module.exports = { MANIFEST, XBOX_ADAPTER, archivePath, inspectArchive, resolveRuntime, reportUnavailable };
