const fs = require("fs");
const path = require("path");

function normalizeAbsolutePath(value) {
  const raw = String(value || "").trim();
  if (!raw || !path.isAbsolute(raw)) return "";
  try {
    return fs.realpathSync(raw);
  } catch {
    return path.resolve(raw);
  }
}

function isStrictDescendantPath(rootPath, targetPath) {
  const root = normalizeAbsolutePath(rootPath);
  const target = normalizeAbsolutePath(targetPath);
  if (!root || !target) return false;
  let relative = "";
  try {
    relative = path.relative(root, target);
  } catch {
    return false;
  }
  if (!relative || relative === "." || path.isAbsolute(relative)) return false;
  return relative !== ".." && !relative.startsWith(`..${path.sep}`);
}

function validateAppIdDirectoryTarget(targetPath, appid) {
  const target = normalizeAbsolutePath(targetPath);
  const expectedName = String(appid || "").trim().toLowerCase();
  if (!target || !expectedName) return "";
  if (path.basename(target).toLowerCase() !== expectedName) return "";
  return target;
}

function findMostSpecificContainingRoot(targetPath, rootPaths) {
  const target = normalizeAbsolutePath(targetPath);
  if (!target) return null;
  let bestRoot = "";
  for (const rootPath of rootPaths || []) {
    const root = normalizeAbsolutePath(rootPath);
    if (!root || !isStrictDescendantPath(root, target)) continue;
    if (!bestRoot || root.length > bestRoot.length) bestRoot = root;
  }
  return bestRoot ? { root: bestRoot, target } : null;
}

function collectShadPs4SaveDeletionFiles(config = {}) {
  const text = value => typeof value === "string" ? value.trim() : "";
  // Stay with the configured source, even if it is missing. The runtime reader
  // can select another active user's file, which must never be used for deletion.
  const source = text(config.shadps4_progress_path) || text(config.save_path);
  if (!source || !path.isAbsolute(source)) return [];
  if (/\.xml$/i.test(source)) return [path.normalize(source)];

  const xmlDir = path.basename(source).toLowerCase() === "xml"
    ? source : path.join(source, "Xml");
  try {
    return fs.readdirSync(xmlDir, { withFileTypes: true })
      .filter(entry => entry.isFile() && /^trop(_\d{2})?\.xml$/i.test(entry.name))
      .map(entry => path.join(xmlDir, entry.name));
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return [];
    throw error;
  }
}

module.exports = {
  collectShadPs4SaveDeletionFiles,
  findMostSpecificContainingRoot,
  isStrictDescendantPath,
  normalizeAbsolutePath,
  validateAppIdDirectoryTarget,
};
