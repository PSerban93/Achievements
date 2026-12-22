"use strict";

// Installation declarations only. Consumers validate the native game identity;
// no launcher, Python module or command from a declaration is executed.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const NAME = "achievements-source.json";
const platforms = new Set(["ps3recomp", "ps4recomp", "x360recomp", "pcports"]);
const cache = new Map();
const knownFiles = new Map();
const object = value => value && typeof value === "object" && !Array.isArray(value);
function inside(root, file) {
  const rel = path.relative(root, file);
  return !rel || !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`);
}
function allowed(file, options = {}) {
  for (let at = path.resolve(file); ; at = path.dirname(at)) {
    if (options.isBlocked?.(at)) return false;
    try { if (fs.lstatSync(at).isSymbolicLink()) return false; }
    catch (error) { if (error.code !== "ENOENT") return false; }
    if (path.dirname(at) === at) return true;
  }
}
function bytes(file, options, max = 2 * 1024 * 1024) {
  if (!allowed(file, options)) throw new Error("Blocked or linked port declaration");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > max) throw new Error("Port declaration exceeds its file limit");
  return fs.readFileSync(file);
}
function json(file, options) {
  const data = JSON.parse(bytes(file, options).toString("utf8").replace(/^\uFEFF/, ""), (key, value) => {
    if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error("Invalid port declaration key");
    return value;
  });
  if (!object(data)) throw new Error("Invalid port declaration");
  return data;
}
function resolve(root, value, options, local = false) {
  if (typeof value !== "string" || !value.trim() || value.length > 32768 || /[\0\r\n]/.test(value) || /^(?:[a-z]+:\/\/|\\\\)/i.test(value)) throw new Error("Invalid declared port path");
  if (process.platform !== "win32" && /^[a-z]:[\\/]/i.test(value)) throw new Error("Port path belongs to another OS");
  const file = path.resolve(root, value);
  if (local && !inside(root, file) || !allowed(file, options)) throw new Error("Port path is outside its declared scope");
  return file;
}
function stamp(files) {
  return files.map(file => { try { const s = fs.lstatSync(file); return [file, s.size, s.mtimeMs, s.ctimeMs, s.isSymbolicLink()]; } catch { return [file, null]; } });
}
function setting(file, key, options) {
  if (/\.json$/i.test(file)) return key.split(".").reduce((value, part) => object(value) && Object.hasOwn(value, part) ? value[part] : undefined, json(file, options));
  const source = bytes(file, options).toString("utf8"); let section = "", found;
  for (const line of source.split(/\r?\n/)) {
    const header = /^\s*\[([\w.-]+)\]\s*(?:[#;].*)?$/.exec(line);
    if (header) { section = header[1]; continue; }
    const pair = /^\s*([\w.-]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!pair || (section ? `${section}.${pair[1]}` : pair[1]) !== key) continue;
    const literal = /^(["'])(.*?)\1\s*(?:[#;].*)?$/.exec(pair[2]);
    const value = literal ? literal[2] : pair[2].replace(/\s+[#;].*$/, "").trim();
    if (found !== undefined && found !== value) throw new Error("Conflicting declared game paths");
    found = value;
  }
  return found;
}
function literal(source, name) {
  const match = source.match(new RegExp(`^${name}\\s*=\\s*"((?:\\\\.|[^"\\\\])*)"\\s*$`, "m"));
  return match ? JSON.parse(`"${match[1]}"`) : "";
}
function packagedLaunch(root, entries, options) {
  // Only documentation shipped in a verified port package can describe a
  // direct-play entry point. Identical binaries can behave differently when
  // renamed, so never merge candidates by hash or guess from their filenames.
  const programs = entries.filter(row => typeof row.path === "string" && /^[^/\\]+\.exe$/i.test(row.path));
  const documents = entries.filter(row => typeof row.path === "string" && /^[^/\\]+\.(?:txt|md)$/i.test(row.path));
  if (programs.length > 8 || documents.length > 8) return { files: [] };
  const files = [], commands = new Set(); let total = 0;
  for (const row of documents) {
    let file;
    try {
      file = resolve(root, row.path, options, true); files.push(file);
      const data = bytes(file, options, 256 * 1024); total += data.length;
      if (total > 1024 * 1024) return { files };
      if (!/^[a-f0-9]{64}$/i.test(row.sha256 || "") || crypto.createHash("sha256").update(data).digest("hex") !== row.sha256.toLowerCase()) continue;
      const text = data.toString("utf8").replace(/\s+/g, " ");
      const described = [];
      for (const program of programs) {
        const name = program.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pattern = new RegExp(`(?:^|[\\s"'\x60])${name}["'\x60]?\\s+(?:starts|launches|runs)\\s+(?:the\\s+)?game\\s+directly\\b`, "gi");
        for (const match of text.matchAll(pattern)) described.push({ command: program.path, start: match.index, end: match.index + match[0].length });
      }
      // A filename can contain another shipped filename as a suffix. Use the
      // complete documented command, not the shorter suffix within it.
      for (const hit of described) if (!described.some(other => other !== hit && other.start < hit.start && other.end >= hit.end)) commands.add(hit.command);
    } catch { /* Missing/unverified optional launch documentation cannot stop schema generation. */ }
  }
  if (commands.size !== 1) return { files };
  const executable = [...commands][0], program = resolve(root, executable, options, true);
  files.push(program);
  try { if (!fs.lstatSync(program).isFile()) return { files }; } catch { return { files }; }
  return { executable, arguments: [], files };
}
function packaged(root, manifest, options) {
  const buildFile = path.join(root, "bin", "runtime-build.json"), build = json(buildFile, options);
  if (!/^PS4BOOT\d+$/.test(build.prepared_format || "") || !/^[a-z0-9_-]{1,64}$/i.test(build.game_profile || "") ||
      manifest.runtime_build?.prepared_format !== build.prepared_format || manifest.runtime_sha256 !== build.runtime_sha256) return null;
  const files = Array.isArray(manifest.files) ? manifest.files : [];
  if (files.length > 8192) throw new Error("Port package file list exceeds its limit");
  const runtime = files.filter(row => row?.sha256 === build.runtime_sha256 && typeof row.path === "string");
  if (runtime.length !== 1) throw new Error("Port package does not declare one runtime");
  const scripts = files.filter(row => /(?:^|\/)\w*trophy_history\.py$/i.test(row.path || ""));
  if (scripts.length !== 1) throw new Error("Port package has no supported progress declaration");
  const scriptFile = resolve(root, scripts[0].path, options, true), scriptBytes = bytes(scriptFile, options, 256 * 1024);
  if (crypto.createHash("sha256").update(scriptBytes).digest("hex") !== scripts[0].sha256) throw new Error("Port progress declaration does not match its package manifest");
  const source = scriptBytes.toString("utf8"), relativePath = literal(source, "RELATIVE_PATH"), header = literal(source, "HEADER");
  if (!relativePath || !header || !source.includes("14695981039346656037") || !source.includes("1099511628211") || !source.includes('b"END "')) throw new Error("Port progress encoding is not supported");
  const user = `user/${build.game_profile}`;
  const launch = packagedLaunch(root, files, options);
  return { version: 1, platform: "ps4recomp", game: { settings: `${user}/settings.json`, key: "game_dir" },
    user, data: user, runtime: runtime[0].path, files: [buildFile, scriptFile, ...launch.files],
    ...(launch.executable ? { executable: launch.executable, arguments: launch.arguments } : {}),
    progress: { reader: "checksummed-text-v1", path: relativePath.replace(/\{\}/g, "{titleId}"),
      header: header.replace(/\{\}/g, "{titleId}"), checksum: "fnv1a64", timestampUnit: "auto", maxRecords: 128 } };
}
function normalize(root, declaration, file, options) {
  if (declaration.version !== 1 || !platforms.has(declaration.platform)) throw new Error("Unsupported port declaration platform/version");
  let gamePath = declaration.game?.path, settingsFile = "";
  if (declaration.game?.settings) {
    settingsFile = resolve(root, declaration.game.settings, options, true);
    if (!/^[\w.-]{1,128}$/.test(declaration.game.key || "") || declaration.game.key.split(".").some(key => ["__proto__", "constructor", "prototype"].includes(key))) throw new Error("Invalid declared game setting");
    gamePath = setting(settingsFile, declaration.game.key, options);
  }
  const game = resolve(root, gamePath, options), user = resolve(root, declaration.user, options);
  const data = declaration.data ? resolve(root, declaration.data, options) : user;
  const runtime = declaration.runtime ? resolve(root, declaration.runtime, options, true) : "";
  const executable = declaration.executable ? resolve(root, declaration.executable, options, true) : "";
  for (const program of [runtime, executable].filter(Boolean)) {
    if (!fs.lstatSync(program).isFile()) throw new Error("Declared runtime is not a regular file");
    const fd = fs.openSync(program, "r"), head = Buffer.alloc(4);
    try { if (fs.readSync(fd, head, 0, 4, 0) < 4) throw new Error("Incomplete runtime header"); }
    finally { fs.closeSync(fd); }
    if (head.toString("ascii", 0, 2) !== "MZ" && !head.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) &&
        (head.length < 4 || ![0xfeedface, 0xfeedfacf, 0xcafebabe, 0xbebafeca, 0xcefaedfe, 0xcffaedfe].includes(head.readUInt32BE(0)))) throw new Error("Declared runtime is not an executable");
  }
  const args = declaration.arguments || [];
  if (!Array.isArray(args) || args.length > 64 || args.some(arg => typeof arg !== "string" || /[\0\r\n]/.test(arg))) throw new Error("Invalid declared port arguments");
  const progress = declaration.progress;
  if (progress && progress.reader !== "native" && progress.reader !== "checksummed-text-v1") throw new Error("Unsupported port progress reader");
  if (progress?.reader === "checksummed-text-v1" && declaration.platform !== "ps4recomp") throw new Error("This native platform adapter does not support the declared progress reader yet");
  if (progress?.reader === "native" && progress.path) throw new Error("Native progress locations are resolved by the existing platform adapter; declare its user directory");
  if (declaration.titleId !== undefined && (typeof declaration.titleId !== "string" || !/^[a-z0-9._-]{1,128}$/i.test(declaration.titleId))) throw new Error("Invalid declared native title ID");
  if (progress?.reader === "checksummed-text-v1") {
    require("./recomp-progress-readers").validate(progress);
    // Unknown template keys are not silently expanded into a different source.
    if (/\{(?!titleId\}|npcommid\})/.test(progress.path + progress.header)) throw new Error("Unsupported port identity placeholder");
  }
  const dependencies = declaration.files || [];
  if (!Array.isArray(dependencies) || dependencies.length > 32) throw new Error("Invalid port dependency list");
  return { root, platform: declaration.platform, gameKey: "", executable, runtimeExecutable: runtime, cwd: root, args: [...args], env: {},
    paths: { game: [game], user: [user], data: [data], metadata: [] }, saves: [], titleId: (declaration.titleId || "").toUpperCase(), expectedIds: [],
    settingsFile, files: [...new Set([file, settingsFile, ...dependencies.map(f => resolve(root, f, options, true))].filter(Boolean))], dataRoot: data,
    launchComplete: !!executable, sourceContract: progress || null, declared: true };
}
function read(root, options = {}) {
  root = path.resolve(root);
  const result = { owned: false, platform: "", contexts: [], errors: [], files: [], collection: false };
  if (!allowed(root, options)) return result;
  const explicit = path.join(root, NAME), packageFile = path.join(root, "package-manifest.json");
  if (!fs.existsSync(explicit) && !fs.existsSync(packageFile)) return result;
  const previous = cache.get(root);
  if (previous && JSON.stringify(stamp(previous.files)) === previous.stamp && previous.files.every(f => allowed(f, options)) &&
      previous.result.contexts.every(context => Object.values(context.paths).flat().every(f => allowed(f, options)))) return previous.result;
  let declaration, file;
  try {
    file = fs.existsSync(explicit) ? explicit : packageFile;
    if (file === explicit) result.owned = true;
    const raw = json(file, options);
    if (file === explicit) { result.owned = true; result.platform = raw.platform || ""; }
    else {
      if (!/^PS4BOOT\d+$/.test(raw.runtime_build?.prepared_format || "")) return result;
      result.owned = true; result.platform = "ps4recomp";
    }
    declaration = file === explicit ? raw : packaged(root, raw, options);
    if (!declaration) throw new Error("Port package metadata does not match its runtime");
    const context = normalize(root, declaration, file, options);
    result.files = context.files; result.contexts.push(context);
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    const watched = [...new Set([explicit, packageFile, ...result.files])];
    cache.set(root, { files: watched, stamp: JSON.stringify(stamp(watched)), result });
  } catch (error) {
    result.files = [file].filter(Boolean);
    if (declaration?.game?.settings) {
      try { result.files.push(resolve(root, declaration.game.settings, options, true)); } catch {}
    }
    result.errors.push({ root, error: error.message, code: "RECOMP_SOURCE_PENDING" });
  }
  if (result.owned) {
    if (knownFiles.size >= 64 && !knownFiles.has(root)) knownFiles.delete(knownFiles.keys().next().value);
    knownFiles.set(root, { platform: result.platform, files: result.files });
  }
  return result;
}
function discoveryRoot(file, options = {}) {
  file = path.resolve(file);
  for (const [root, entry] of knownFiles) {
    if (entry.platform === "ps4recomp" && (!options.watchRoot || inside(path.resolve(options.watchRoot), root)) && entry.files.includes(file)) return root;
  }
  if (![NAME, "package-manifest.json", "runtime-build.json"].includes(path.basename(file).toLowerCase())) return "";
  const root = path.basename(file).toLowerCase() === "runtime-build.json" ? path.dirname(path.dirname(file)) : path.dirname(file);
  if (options.watchRoot && !inside(path.resolve(options.watchRoot), root)) return "";
  const result = read(root, options);
  return result.owned && result.platform === "ps4recomp" ? root : "";
}
function bindProgress(context, { titleId, npcommid }) {
  const spec = context.sourceContract;
  if (!spec || spec.reader === "native") return null;
  const expand = text => text.replace(/\{titleId\}/g, titleId).replace(/\{npcommid\}/g, npcommid);
  const header = expand(spec.header), relative = expand(spec.path), root = context.paths.user[0];
  const identities = (header + "\n" + relative).match(/\b(?:CUSA\d{5}|NPWR\d{5}_\d{2})\b/gi) || [];
  if (identities.some(id => id.toUpperCase() !== titleId && id.toUpperCase() !== npcommid)) throw new Error("Port progress identity differs from the native game");
  const file = path.resolve(root, relative);
  if (!inside(root, file) || /[{}]/.test(header + relative)) throw new Error("Port progress path is outside its declared profile");
  return { ...spec, path: file, header };
}
module.exports = { NAME, read, bindProgress, discoveryRoot, allowed, inside };
