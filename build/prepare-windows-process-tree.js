"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { createGunzip } = require("node:zlib");
const { pipeline } = require("node:stream/promises");

const PACKAGE = "@vscode/windows-process-tree";
const PACKAGE_PATH = `node_modules/${PACKAGE}`;

function checkProvider(projectDir, version) {
  const projectRequire = createRequire(path.join(projectDir, "package.json"));
  const manifest = projectRequire(`${PACKAGE}/package.json`);
  if (manifest.version !== version) throw new Error("Installed version differs from package-lock.json");
  const provider = projectRequire(PACKAGE);
  if (typeof provider.getAllProcesses !== "function" || !provider.ProcessDataFlag) {
    throw new Error("Invalid windows-process-tree native API");
  }
}

function validateProvider(projectDir, version) {
  // Node also caches failed package.json lookups outside require.cache. A
  // failed check before extraction must not poison the check after recovery.
  // A short-lived process also releases native DLLs before any replacement.
  try {
    execFileSync(process.execPath, [__filename, "--verify-native", projectDir, version], {
      encoding: "utf8", windowsHide: true, timeout: 15000,
      maxBuffer: 64 * 1024, stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    throw new Error(String(error.stderr || "").trim() || error.message);
  }
}

function packLockedPackage(locked, temporary) {
  // npm handles its cache, proxy and registry credentials. This command only
  // fetches the locked archive: it never installs packages or changes the tree.
  const npmCli = process.env.npm_execpath;
  if (!npmCli || !fs.existsSync(npmCli)) {
    throw new Error("Run this preparation through npm run prepare:process-tree");
  }
  const output = execFileSync(process.execPath, [npmCli, "pack", locked.resolved,
    "--ignore-scripts", "--json", "--pack-destination", temporary], {
    cwd: temporary, encoding: "utf8", windowsHide: true,
    timeout: 180000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
  });
  const results = JSON.parse(output);
  const filename = results?.[0]?.filename;
  if (!Array.isArray(results) || results.length !== 1 || typeof filename !== "string" ||
      path.basename(filename) !== filename || !filename.endsWith(".tgz")) {
    throw new Error("npm pack returned an invalid archive name");
  }
  return path.join(temporary, filename);
}

function verifyArchive(archive, integrity) {
  const expected = String(integrity || "").split(/\s+/).find(value => value.startsWith("sha512-"));
  if (!expected) throw new Error("The locked package must have SHA-512 integrity");
  const actual = crypto.createHash("sha512").update(fs.readFileSync(archive)).digest();
  const digest = Buffer.from(expected.slice(7), "base64");
  if (digest.length !== actual.length || !crypto.timingSafeEqual(digest, actual)) {
    throw new Error("windows-process-tree archive failed package-lock.json integrity verification");
  }
}

async function extractArchive(archive, destination) {
  const extract = require("tar-stream").extract();
  let totalSize = 0;
  let entries = 0;
  extract.on("entry", (header, stream, next) => {
    try {
      const name = header.name;
      if (++entries > 4096 || typeof name !== "string" || !name.startsWith("package/") ||
          name.includes("\\") || name.includes(":") || name.split("/").includes("..") ||
          !["file", "directory"].includes(header.type)) {
        throw new Error("Unsafe entry in windows-process-tree archive");
      }
      totalSize += header.size || 0;
      if (totalSize > 64 * 1024 * 1024) throw new Error("Package archive is too large");
      const target = path.resolve(destination, name.slice("package/".length));
      const relative = path.relative(destination, target);
      if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Archive entry escapes its directory");
      if (header.type === "directory") {
        fs.mkdirSync(target, { recursive: true });
        stream.resume();
        next();
      } else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        pipeline(stream, fs.createWriteStream(target, { flags: "wx" })).then(next, error => extract.destroy(error));
      }
    } catch (error) { stream.resume(); extract.destroy(error); }
  });
  await pipeline(fs.createReadStream(archive), createGunzip(), extract);
}

async function prepareWindowsProcessTree({
  platform = process.platform,
  projectDir = path.resolve(__dirname, ".."),
  pack = packLockedPackage,
  validate = validateProvider,
  log = console.log,
} = {}) {
  // No downloads, native loads or extra prerequisites on Linux/macOS.
  if (platform !== "win32") return;
  projectDir = path.resolve(projectDir);
  const lock = JSON.parse(fs.readFileSync(path.join(projectDir, "package-lock.json"), "utf8"));
  const locked = lock.packages?.[PACKAGE_PATH];
  if (!locked?.version || !locked.resolved || !locked.integrity) {
    throw new Error("windows-process-tree is missing from package-lock.json");
  }
  try {
    validate(projectDir, locked.version);
    log(`windows-process-tree ${locked.version}: native module ready`);
    return;
  } catch (error) {
    log(`Preparing locked windows-process-tree ${locked.version}: ${error.message}`);
  }

  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "achievements-process-tree-"));
  const installed = path.resolve(projectDir, PACKAGE_PATH);
  let stage;
  try {
    const archive = await pack(locked, temporary);
    verifyArchive(archive, locked.integrity);
    fs.mkdirSync(path.dirname(installed), { recursive: true });
    stage = fs.mkdtempSync(path.join(path.dirname(installed), ".process-tree-"));
    await extractArchive(archive, stage);
    const manifest = JSON.parse(fs.readFileSync(path.join(stage, "package.json"), "utf8"));
    if (manifest.name !== PACKAGE || manifest.version !== locked.version) {
      throw new Error("Archive package identity differs from package-lock.json");
    }
    // Restrict replacement to this dependency, never the rest of node_modules.
    if (installed !== path.join(projectDir, "node_modules", "@vscode", "windows-process-tree")) {
      throw new Error("Invalid dependency installation path");
    }
    fs.rmSync(installed, { recursive: true, force: true });
    fs.renameSync(stage, installed);
    stage = null;
    validate(projectDir, locked.version);
    log(`windows-process-tree ${locked.version}: verified locked prebuilt native module`);
  } finally {
    if (stage && path.dirname(stage) === path.dirname(installed) && path.basename(stage).startsWith(".process-tree-")) {
      fs.rmSync(stage, { recursive: true, force: true });
    }
    if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("achievements-process-tree-")) {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  if (process.argv[2] === "--verify-native") {
    try { checkProvider(process.argv[3], process.argv[4]); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  } else {
    prepareWindowsProcessTree().catch(error => {
      console.error(`Windows process monitoring preparation failed: ${error.message}`);
      console.error("The locked native module must load on this Windows architecture before building. Check npm registry access and package integrity; source builds require the matching MSVC Spectre libraries.");
      process.exitCode = 1;
    });
  }
}

module.exports = { prepareWindowsProcessTree };
