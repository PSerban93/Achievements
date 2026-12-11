"use strict";

const fs = require("fs");
const path = require("path");
const { createRequire } = require("module");

// Node workers do not inherit Electron's ASAR module loader. Keep their package
// dependencies (including lazy imports) next to their unpacked entry points.
// This is a build contract, not a runtime dependency on build/ or local tests.
const workers = [
  { file: "exophase-achievement-groups-worker.js", packages: ["axios", "cheerio", "playwright-core", "smol-toml", "ini"],
    utilities: ["pocketpsn.js", "trophy-source-router.js", "trophy-languages.js", "trophy-image.js"] },
  { file: "psn-achievement-groups-worker.js", packages: ["cheerio", "crc-32", "smol-toml", "ini"] },
  { file: "profile-backup-worker.js", packages: ["tar-stream"] },
  { file: "x360-recomp-progress-worker.js", packages: ["smol-toml", "ini"] },
  { file: "x360-recomp-xex-worker.js", packages: [] },
  { file: "xlivelessness-worker.js", packages: [] },
  { file: "ps3-recomp-trophies.js", packages: [] },
  { file: "ps4-recomp-compiled-launcher.js", packages: [] },
  { file: "x360-recomp-reblue.js", packages: ["adm-zip", "axios"] },
  { file: "screenshot-capture-worker.js", packages: [] },
  { file: "screenshot-capture-worker.js", packages: ["screenshot-desktop"], platforms: ["linux", "darwin"] },
  { file: "electron-browser-host.js", packages: [] },
  { file: "capture-thumbnail-host.js", packages: [] },
  { file: "raw-hid-controller-worker.js", packages: ["koffi"], platforms: ["win32"] },
  { file: "gamebar-widget-pipe-worker.js", packages: ["koffi"], platforms: ["win32"] },
  { file: "achievement-enabler/worker.js", packages: [], platforms: ["win32"] },
  { file: "linux-overlay-input-worker.js", packages: ["koffi"], platforms: ["linux"] },
  { file: "linux-overlay-interaction-worker.js", packages: ["koffi"], platforms: ["linux"] },
];
const forPlatform = platform => workers.filter(worker => !worker.platforms || worker.platforms.includes(platform));
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

function packageFile(from, name) {
  // Some packages hide package.json via exports. Resolve its physical directory
  // using Node's search order, including nested copies of a dependency.
  for (const directory of createRequire(from).resolve.paths(name) || []) {
    const file = path.join(directory, name, "package.json");
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function dependencies({ projectDir, platform }) {
  const root = path.resolve(projectDir);
  const modules = path.join(root, "node_modules");
  const pending = [...new Set(forPlatform(platform).flatMap(worker => worker.packages))]
    .map(name => ({ name, from: path.join(root, "package.json") }));
  const packages = new Map();
  while (pending.length) {
    const { name, from, optional } = pending.shift();
    const file = packageFile(from, name);
    if (!file) {
      if (optional) continue;
      throw new Error(`Worker runtime dependency missing: ${name} (required by ${from})`);
    }
    if (!inside(modules, file)) throw new Error(`Worker dependency resolved outside the project: ${file}`);
    if (packages.has(file)) continue;
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    const directory = path.dirname(file);
    packages.set(file, { name, directory, relative: path.relative(root, directory), manifest });
    for (const dependency of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
      pending.push({ name: dependency, from: file,
        optional: Object.hasOwn(manifest.optionalDependencies || {}, dependency) });
    }
  }
  return [...packages.values()];
}

function prepare(context) {
  const projectDir = context.packager.projectDir;
  const config = context.packager.config;
  const packages = dependencies({ projectDir, platform: context.electronPlatformName });
  const existing = config.asarUnpack == null ? [] : [].concat(config.asarUnpack);
  config.asarUnpack = [...new Set([...existing, ...packages.map(pkg =>
    // electron-builder can hoist a production dependency that npm installed
    // under a parent package. Match the name at any depth, not its source path.
    `**/node_modules/${pkg.manifest.name}/**`)])];
}

function verify({ projectDir, resourcesDir, platform }) {
  const root = path.join(resourcesDir, "app.asar.unpacked");
  const packages = dependencies({ projectDir, platform });
  const entries = forPlatform(platform);
  const expected = new Map(packages.map(pkg => [path.join(pkg.directory, "package.json"), pkg]));
  const assertLocal = (file, description) => {
    if (!file || !inside(root, file) || !fs.existsSync(file)) {
      throw new Error(`Packaged worker runtime missing ${description}: ${file || "not found"}`);
    }
  };
  const pending = [], checked = new Set();
  for (const worker of entries) {
    const file = path.join(root, "utils", worker.file);
    assertLocal(file, worker.file);
    for (const utility of worker.utilities || []) assertLocal(path.join(root, "utils", utility), `${worker.file} -> ${utility}`);
    const resolve = createRequire(file).resolve;
    for (const name of worker.packages) {
      let entry;
      try { entry = resolve(name); } catch (cause) {
        throw new Error(`Packaged worker ${worker.file} cannot resolve ${name}`, { cause });
      }
      assertLocal(entry, `${worker.file} -> ${name}`);
      pending.push({ name, from: file, expectedFile: packageFile(path.join(projectDir, "package.json"), name) });
    }
  }
  while (pending.length) {
    const { name, from, expectedFile } = pending.shift();
    const file = packageFile(from, name);
    assertLocal(file, name);
    const pkg = expected.get(expectedFile);
    const installed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!pkg || installed.name !== pkg.manifest.name || installed.version !== pkg.manifest.version) {
      throw new Error(`Packaged worker dependency version mismatch: ${name}`);
    }
    if (checked.has(file)) continue;
    checked.add(file);
    // Follow Node's actual packaged resolution graph after builder hoisting.
    // Never accept a module from the surrounding development checkout.
    for (const dependency of Object.keys({ ...pkg.manifest.dependencies, ...pkg.manifest.optionalDependencies })) {
      const next = packageFile(expectedFile, dependency);
      if (Object.hasOwn(pkg.manifest.optionalDependencies || {}, dependency) && !next) continue;
      pending.push({ name: dependency, from: file, expectedFile: next });
    }
  }
  return { workers: new Set(entries.map(worker => worker.file)).size, packages: checked.size };
}

module.exports = { workers, forPlatform, dependencies, prepare, verify };
