"use strict";

const path = require("path");
const state = require("./x360-recomp-state");
const { argumentPaths, pathArguments } = require("./x360-recomp-paths");
const { allowed } = require("./x360-recomp-cogbox");

function inside(root, file) {
  if (!root || !file) return false;
  const relative = path.relative(root, file);
  return !relative || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
function boundary(item) {
  if (item.format !== "toml" || !item.userRoot) return "";
  const name = path.basename(item.userRoot).toLowerCase(), parent = path.dirname(item.userRoot);
  if (["user", "user-data"].includes(name)) return parent;
  return ["profiles", "user-data"].includes(path.basename(parent).toLowerCase()) && state.validProfile(path.basename(item.userRoot)) ? path.dirname(parent) : "";
}
function fromDeclarations(root, id, declarations, options) {
  const candidates = [];
  for (const declaration of declarations.filter(entry => entry.kind === "launcher" && entry.executable)) {
    const dataRoot = options.resolve(declaration, "game_data_root");
    if (!dataRoot || options.blocked(dataRoot) || options.readXexTitle(path.join(dataRoot, "default.xex")) !== id) continue;
    const directory = path.dirname(declaration.executable);
    const native = options.nativeAt(directory, id, [declaration]);
    if (!native?.names.includes(path.basename(declaration.executable).toLowerCase())) continue;
    candidates.push({ ...native, declaredExecutable: declaration.executable, associated: true });
  }
  const unique = candidates.filter((entry, index) => candidates.findIndex(other => state.samePath(entry.declaredExecutable, other.declaredExecutable)) === index);
  return { native: unique.length === 1 ? unique[0] : null, ambiguous: unique.length > 1 };
}
function associate({ root, states, runtimes, xexes, existing, games, nativeAt, declarationsAt, blocked }) {
  const results = [], errors = [], handled = new Set();
  for (const item of states) {
    const installRoot = boundary(item);
    if (!installRoot || !inside(root, installRoot) || !allowed(installRoot, blocked) || !item.id) continue;
    const key = `${installRoot}\0${item.id}`;
    if (handled.has(key)) continue;
    handled.add(key);
    if (games.some(game => game.titleId === item.id && !game.sourceOnly && inside(game.installRoot, item.file))) continue;
    // The source itself bounds the installation. Never associate an executable
    // in one library child with a save/XEX in a different child.
    let originals = xexes.filter(game => game.titleId === item.id && inside(installRoot, game.xexPath));
    const prior = existing.filter(config => config.appid === item.id && state.samePath(config.x360_recomp_install_root, installRoot));
    const selected = originals.filter(game => prior.some(config => state.samePath(config.x360_recomp_xex_path, game.xexPath)));
    if (selected.length === 1) originals = selected;
    originals = originals.filter((game, index) => originals.findIndex(other => state.samePath(game.xexPath, other.xexPath)) === index);
    const nativeRoots = runtimes.filter(directory => inside(installRoot, directory));
    const declarations = declarationsAt(installRoot);
    const candidates = nativeRoots.map(directory => ({ directory, native: nativeAt(directory, item.id, declarations) }))
      .filter(entry => entry.native?.names.length === 1);
    if (originals.length !== 1 || candidates.length !== 1 || nativeRoots.length !== 1) {
      if (originals.length && nativeRoots.length) errors.push({ root: installRoot, appid: item.id, error: "Ambiguous local ReXGlue executable/data association; explicit launcher paths or a manifest required" });
      continue;
    }
    const chosen = candidates[0], executable = chosen.native.declaredExecutable || path.join(chosen.directory, chosen.native.names[0]);
    if (blocked(executable) || declarations.filter(entry => entry.runtime.game_data_root || entry.runtime.user_data_root).length > 1) {
      errors.push({ root: installRoot, appid: item.id, error: "Conflicting local ReXGlue path declarations" }); continue;
    }
    results.push({ appid: item.id, titleId: item.id, title: path.basename(installRoot).replace(/_/g, " "), installRoot,
      adapter: "rexglue", native: { ...chosen.native, associated: true, declaredExecutable: executable }, executable,
      xexPath: originals[0].xexPath, metadataPaths: [], declarations, sourceOnly: false, installationConfirmed: true,
      inferredUserRoot: item.userRoot, profileLaunch: true, stateAliases: [item.userRoot, chosen.directory, path.dirname(originals[0].xexPath)] });
  }
  return { games: results, errors };
}
function matchesInstallation(config, game) {
  if (config.platform !== "x360recomp" || config.appid !== game.titleId || !game.native?.associated) return false;
  if (state.samePath(config.x360_recomp_install_root, game.installRoot)) return true;
  return state.samePath(config.executable, game.executable) && inside(game.installRoot, config.x360_recomp_install_root) ||
    Object.keys(config.x360_recomp_profiles || {}).some(profile => Object.values(game.progress || {}).some(source => state.samePath(source.file, state.progressPath(config, profile))));
}
function isSplitConfig(config) {
  if (config.platform !== "x360recomp" || !config.x360_recomp_generic || !config.executable) return false;
  return Object.values(config.x360_recomp_progress || {}).some(source => {
    const root = boundary({ format: source.format, userRoot: source.file && path.dirname(path.dirname(source.file)) });
    return root && inside(root, config.executable) && inside(root, config.x360_recomp_xex_path) && !inside(config.x360_recomp_install_root, source.file);
  });
}
function syncProfileLaunch(config, profile) {
  if (!config.x360_recomp_profile_launch) return false;
  const generated = config.x360_recomp_generated_launch, target = config.x360_recomp_profiles?.[profile];
  if (!generated || !target || config.arguments !== generated.arguments || !state.samePath(config.executable, generated.executable) ||
      !state.samePath(config.working_directory || path.dirname(config.executable), generated.workingDirectory)) return false;
  const runtime = argumentPaths(generated.arguments, generated.workingDirectory);
  if (!runtime.game_data_root || !runtime.user_data_root) return false;
  const args = pathArguments({ ...runtime, user_data_root: target });
  config.arguments = args; config.x360_recomp_generated_launch = { ...generated, arguments: args };
  return true;
}

module.exports = { boundary, fromDeclarations, associate, matchesInstallation, isSplitConfig, syncProfileLaunch };
