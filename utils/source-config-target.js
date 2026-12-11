"use strict";
const fs = require("fs"), path = require("path");
// POSIX sources can contain the same store/game in different prefixes. Reuse
// only the config bound to this exact save source, and keep the filename stable.
function sourceConfigTarget({ outputDir, name, appid, platform, savePath, context }) {
  if (!context?.root) return null;
  const compare = value => { try { return fs.realpathSync(value); } catch { return path.resolve(value); } };
  const matches = [];
  for (const file of (fs.existsSync(outputDir) ? fs.readdirSync(outputDir) : []).filter(file => file.toLowerCase().endsWith(".json"))) try {
    const filePath = path.join(outputDir, file), data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (data.wine_prefix && compare(data.wine_prefix) !== compare(context.root)) continue;
    if (String(data.appid) === String(appid) && data.platform === platform && typeof data.save_path === "string" && compare(data.save_path) === compare(savePath)) matches.push({ filePath, name: data.name || path.basename(file, ".json"), reused: true });
  } catch {}
  if (matches.length > 1) throw Object.assign(new Error("Multiple configs already use this achievement source"), { code: "SOURCE_CONFIG_AMBIGUOUS" });
  if (matches.length === 1) return matches[0];
  let base = name, suffix = 2;
  while (fs.existsSync(path.join(outputDir, base + ".json"))) base = `${name} [${suffix++}]`;
  return { filePath: path.join(outputDir, base + ".json"), name: base, reused: false };
}
module.exports = { sourceConfigTarget };
