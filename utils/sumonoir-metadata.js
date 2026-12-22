"use strict";

const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { TextDecoder } = require("util");
const catalog = require("./vendor/larp-achievements/sumonoir-pack.json");
const decoder = new TextDecoder("utf-8", { fatal: true });
const languages = { en: "english", ru: "russian", uk: "ukrainian", de: "german", fr: "french", es: "spanish",
  it: "italian", pl: "polish", "pt-BR": "brazilian", tr: "turkish", "zh-CN": "schinese", "zh-TW": "tchinese" };
const fail = message => { throw Object.assign(new Error(message), { code: "LARP_MOD_INCOMPLETE" }); };

function rows(text, columns, count, complete = true) {
  const result = new Map();
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const parts = line.split("\t"), id = Number(parts[0]);
    if (parts.length !== columns || !/^\d+$/.test(parts[0]) || id < 1 || id > count || result.has(id) ||
        parts.slice(1).some(value => !value.trim() || /[\u0000-\u0008\u000b-\u001f]/.test(value))) fail("Invalid SumoNoir content pack");
    result.set(id, parts.slice(1));
  }
  if (complete && result.size !== count) fail("Incomplete SumoNoir content pack");
  return result;
}

// include_str! embeds the public TSV files unchanged. Locate complete blocks
// and identify their language by the source file digest, never by row order,
// image similarity, native code execution or a guessed language.
function embedded(data, definitions, images) {
  const pe = data.length >= 64 ? data.readUInt32LE(60) : data.length;
  if (pe + 4 > data.length || data.toString("ascii", pe, pe + 4) !== "PE\0\0" ||
      !/Achievements 3\.\d+\.\d+ by SumoNoir/.test(data.toString("latin1"))) fail("Unrecognized SumoNoir DLL layout");
  const files = new Map(), expected = new Map(catalog.files.map(file => [file.sha256, file]));
  for (const header of ["# id\thidden", "# id\tname\tdescription"]) {
    const signature = Buffer.from(header);
    for (let at = data.indexOf(signature); at >= 0; at = data.indexOf(signature, at + signature.length)) {
      let end = at, records = 0;
      for (let line = 0; line <= definitions.achievements.length; line++) {
        const next = data.indexOf(10, end);
        if (next < 0 || next - end > 8192) break;
        if (line && /^\d+\t/.test(data.toString("ascii", end, Math.min(end + 8, next)))) records++;
        end = next + 1;
      }
      if (records !== definitions.achievements.length) continue;
      let text;
      try { text = decoder.decode(data.subarray(at, end)).replace(/\r\n/g, "\n"); } catch { continue; }
      const file = expected.get(crypto.createHash("sha256").update(text).digest("hex"));
      if (file) files.set(file.name, { ...file, text });
    }
  }
  if (files.size !== catalog.files.length) fail("The embedded SumoNoir pack is not a verified supported pack");
  const hidden = rows(files.get("list.tsv").text, 2, definitions.achievements.length);
  const localized = [...files.values()].filter(file => file.language)
    .map(file => ({ language: file.language, values: rows(file.text, 3, definitions.achievements.length) }));
  const entries = definitions.achievements.map(row => {
    const image = images.get(row.iconGitSha), flag = hidden.get(row.id)[0];
    if (!image || image.length !== row.iconSize || !/^[01]$/.test(flag)) fail(`Unverified SumoNoir data for achievement ${row.id}`);
    const displayName = {}, description = {};
    for (const file of localized) [displayName[file.language], description[file.language]] = file.values.get(row.id);
    return { name: String(row.id), displayName, description, hidden: Number(flag), gamerscore: row.gamerscore,
      icon: `img/${row.id}.png`, icon_gray: `img/${row.id}.png`, image };
  });
  return { entries, kind: "sumonoir", source: catalog.source };
}

function overrides(metadata, modFile, progressDir, options = {}) {
  if (metadata.kind !== "sumonoir" || !progressDir) return metadata;
  let externalPack = false;
  const files = [], entries = metadata.entries.map(row => ({ ...row, displayName: { ...row.displayName }, description: { ...row.description } }));
  const read = file => {
    if (options.isBlocked?.(file)) throw Object.assign(new Error(`Blocked SumoNoir pack file: ${file}`), { code: "LARP_PATH_BLOCKED" });
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8 * 1024 * 1024) fail(`Invalid SumoNoir pack file: ${file}`);
    files.push(file); return fs.readFileSync(file);
  };
  const readIcon = (directory, row) => {
    files.push(directory);
    if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) fail("Symlinked SumoNoir icons directory is unsupported");
    for (const ext of ["png", "jpg", "jpeg", "webp", "bmp"]) {
      const file = path.join(directory, `${row.name}.${ext}`);
      if (!fs.existsSync(file)) continue;
      const image = read(file);
      const valid = ext === "png" ? image.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) :
        ext === "jpg" || ext === "jpeg" ? image.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")) :
        ext === "webp" ? image.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP" : image.toString("ascii", 0, 2) === "BM";
      if (!valid) fail(`Invalid SumoNoir icon: ${file}`);
      row.image = image; row.icon = row.icon_gray = `img/${row.name}.${ext}`; break;
    }
  };
  const roots = [path.join(path.dirname(modFile), "achievements"), path.join(progressDir, "pack")];
  for (const root of roots) {
    files.push(root, path.join(root, "list.tsv"));
    if (!fs.existsSync(path.join(root, "list.tsv"))) continue;
    externalPack = true;
    if (fs.lstatSync(root).isSymbolicLink()) fail("Symlinked SumoNoir pack is unsupported");
    const hidden = rows(decoder.decode(read(path.join(root, "list.tsv"))), 2, entries.length);
    for (const row of entries) {
      const flag = hidden.get(Number(row.name))[0];
      if (!/^[01]$/.test(flag)) fail("Invalid hidden flag in SumoNoir pack");
      row.hidden = Number(flag);
      row.displayName = {}; row.description = {};
    }
    for (const [tag, language] of Object.entries(languages)) {
      const file = path.join(root, `names.${tag}.tsv`); files.push(file);
      if (!fs.existsSync(file)) continue;
      const names = rows(decoder.decode(read(file)), 3, entries.length, false);
      for (const row of entries) if (names.has(Number(row.name))) [row.displayName[language], row.description[language]] = names.get(Number(row.name));
    }
    for (const row of entries) if (!row.displayName.english && !row.displayName.russian) fail("External SumoNoir pack has no English or Russian fallback");
    // The mod selects the first external pack, rather than combining two packs.
    for (const row of entries) readIcon(path.join(root, "icons"), row);
    break;
  }
  for (const row of entries) readIcon(path.join(progressDir, "icons"), row);
  return { ...metadata, entries, externalPack, files: [...new Set(files)] };
}

module.exports = { embedded, overrides };
