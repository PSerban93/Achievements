"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { execFileSync } = require("child_process");
const { pipeline } = require("stream/promises");
const { createGzip } = require("zlib");
const { verifyMachO } = require("../utils/macos-native");
const source = require("./macos-schema-source.json");
const root = path.resolve(__dirname, "..");
const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const recipeHash = () => hash(__filename) + hash(path.join(__dirname, "macos-schema-source.json"));
const run = (file, args, cwd = root, options = {}) => execFileSync(file, args, { cwd, stdio: "inherit", timeout: 600_000, ...options });
const output = arch => path.join(root, "utils/vendor/macos-native", arch);
const archiveName = arch => `schema_parse_macos_${arch}.tar.gz`;
const manifestPath = arch => path.join(root, "tools", `schema_parse_macos_${arch}.provenance.json`);

function verify({ arch = process.arch, directory = path.join(root, "tools"), helpers = output(arch) } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, path.basename(manifestPath(arch))), "utf8"));
  if (manifest.platform !== "darwin" || manifest.arch !== arch || manifest.sourceCommit !== source.commit || manifest.recipeHash !== recipeHash() ||
      manifest.archive !== archiveName(arch) || !/^[a-f0-9]{64}$/.test(manifest.sha256) ||
      hash(path.join(directory, archiveName(arch))) !== manifest.sha256) throw Error("Invalid macOS Schema Parse provenance or archive hash");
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

async function pack(directory, destination) {
  const packer = require("tar-stream").pack();
  let streamError = null;
  const pending = pipeline(packer, createGzip({ level: 9 }), fs.createWriteStream(destination, { flags: "wx" }))
    .catch(error => { streamError = error; packer.destroy(error); });
  let count = 0, bytes = 0;
  async function add(dir, relative = "", ancestors = new Set()) {
    const real = fs.realpathSync(dir);
    if (ancestors.has(real)) throw Error("Cycle in macOS Schema Parse runtime");
    const next = new Set([...ancestors, real]);
    for (const name of fs.readdirSync(dir).sort()) {
      if (streamError) throw streamError;
      const file = path.join(dir, name), target = relative ? `${relative}/${name}` : name, stat = fs.statSync(file);
      if (++count > 20000) throw Error("macOS Schema Parse runtime has too many files");
      if (stat.isDirectory()) await add(file, target, next);
      else if (stat.isFile()) {
        if ((bytes += stat.size) > 512 * 1024 * 1024) throw Error("macOS Schema Parse runtime is too large");
        // Dereference framework links at build time. Runtime extraction retains
        // the existing strict no-links policy on Linux and macOS alike.
        await new Promise((resolve, reject) => packer.entry({ name: target, size: stat.size, mode: stat.mode & 0o777, mtime: new Date(0) }, fs.readFileSync(file), error => error ? reject(error) : resolve()));
      } else throw Error(`Unsupported runtime entry: ${target}`);
    }
  }
  try { await add(directory); packer.finalize(); await pending; if (streamError) throw streamError; }
  catch (error) { packer.destroy(error); await pending.catch(() => {}); throw error; }
}

async function prepare({ arch = process.arch } = {}) {
  if (process.platform !== "darwin") throw Error("Build the macOS runtime on macOS");
  if (!["arm64", "x64"].includes(arch) || arch !== process.arch) throw Error("Build each macOS runtime with a native Node and Python of the target architecture");
  const cache = path.join(root, ".cache/macos-build", arch), binaries = output(arch);
  fs.mkdirSync(cache, { recursive: true }); fs.mkdirSync(binaries, { recursive: true });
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
  try { verify({ arch }); return; } catch {}

  const checkout = path.join(cache, "gbe-tools");
  if (!fs.existsSync(path.join(checkout, ".git"))) {
    fs.mkdirSync(checkout, { recursive: true }); run("git", ["init"], checkout);
    run("git", ["remote", "add", "origin", source.repository], checkout);
  }
  run("git", ["fetch", "--depth", "1", "origin", source.commit], checkout);
  run("git", ["checkout", "--detach", source.commit], checkout);
  run("git", ["diff", "--exit-code", source.commit, "--", source.directory], checkout);
  const venv = path.join(cache, "venv"), python = path.join(venv, "bin/python");
  run(process.env.ACHIEVEMENTS_BUILD_PYTHON || "python3", ["-c", "import sys,platform; assert sys.version_info >= (3,11), 'Python 3.11 or newer is required'; assert platform.machine() == '" + (arch === "x64" ? "x86_64" : "arm64") + "', 'Python architecture does not match Node'"]);
  if (!fs.existsSync(python)) run(process.env.ACHIEVEMENTS_BUILD_PYTHON || "python3", ["-m", "venv", venv]);
  const requirements = path.join(cache, "requirements.txt");
  fs.writeFileSync(requirements, [source.steamDependency, ...source.requirements].join("\n") + "\n");
  run(python, ["-m", "pip", "install", "--disable-pip-version-check", "-r", requirements]);
  const work = path.join(checkout, source.directory), dist = path.join(cache, "dist");
  run(python, ["-m", "PyInstaller", "generate_emu_config.py", "--distpath", dist, "--workpath", path.join(cache, "pyinstaller"), "--specpath", cache,
    "--noconfirm", "--clean", "--onedir", "--name", "generate_emu_config", "--target-architecture", arch === "x64" ? "x86_64" : "arm64", "--noupx", "--console", "--collect-submodules", "steam", "--collect-all", "certifi", "--recursive-copy-metadata", "steam"], work);
  const runtime = path.join(dist, "generate_emu_config");
  for (const name of ["README.md", "steam_default_icon_locked.jpg", "steam_default_icon_unlocked.jpg"])
    fs.copyFileSync(path.join(work, name), path.join(runtime, name));
  fs.copyFileSync(path.join(checkout, "LICENSE"), path.join(runtime, "LICENSE-gbe-tools"));
  const licenses = path.join(runtime, "dependency-licenses"); fs.mkdirSync(licenses, { recursive: true });
  const pythonVersion = run(python, ["-c", "import platform; print(platform.python_version())"], root, { stdio: "pipe", encoding: "utf8" }).trim();
  if (!/^\d+\.\d+\.\d+$/.test(pythonVersion)) throw Error("Use a released Python version for distributable runtimes");
  const pythonLicense = await require("axios").get(`https://raw.githubusercontent.com/python/cpython/v${pythonVersion}/LICENSE`, { timeout: 30000, maxContentLength: 1024 * 1024, responseType: "text" });
  fs.writeFileSync(path.join(licenses, "LICENSE-Python"), pythonLicense.data);
  run(python, ["-c", "import importlib.metadata as m,pathlib,shutil; dest=pathlib.Path(__import__('sys').argv[1]); [( (dest/str(d.metadata['Name'])).mkdir(exist_ok=True), [(shutil.copyfile(d.locate_file(f),dest/str(d.metadata['Name'])/str(f).replace('/','_'))) for f in (d.files or []) if any(x in str(f).lower() for x in ('license','copying','notice')) and d.locate_file(f).is_file()]) for d in m.distributions()]", licenses]);
  verifyMachO(path.join(runtime, "generate_emu_config"), arch);
  const tools = path.join(root, "tools"); fs.mkdirSync(tools, { recursive: true });
  const archive = path.join(tools, archiveName(arch)), temporary = `${archive}.${crypto.randomUUID()}.tmp`;
  try { await pack(runtime, temporary); fs.renameSync(temporary, archive); }
  finally { fs.rmSync(temporary, { force: true }); }
  const dependencies = run(python, ["-m", "pip", "freeze"], root, { stdio: "pipe", encoding: "utf8" }).trim().split(/\r?\n/);
  fs.writeFileSync(manifestPath(arch), JSON.stringify({ platform: "darwin", arch, archive: archiveName(arch), sha256: hash(archive),
    sourceRepository: source.repository, sourceCommit: source.commit, recipeHash: recipeHash(), pythonVersion, dependencies, executable: "generate_emu_config",
    executableSha256: hash(path.join(runtime, "generate_emu_config")) }, null, 2) + "\n");
  verify({ arch });
}
if (require.main === module) prepare().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { prepare, verify, output, pack };
