"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const FALLBACK = "img/fh2.png";
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
let catalog = null;
const loggerFor = options => options.logger || require("./logger").createLogger("schema-parse");
const normalize = value => String(typeof value === "string" ? value : value?.english || "")
  .normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const key = (title, description) => `${normalize(title)}|${normalize(description)}`;

function matchAchievements(schema, items) {
  const unique = (rows, getKey) => {
    const map = new Map();
    for (const row of rows) {
      const id = getKey(row);
      map.set(id, map.has(id) ? null : row);
    }
    return map;
  };
  const localKey = row => key(row.displayName, row.description);
  const local = unique(schema, localKey);
  const remote = unique(items, row => key(row.titles, row.descriptions));
  return schema.map(entry => ({ entry, item: local.get(localKey(entry)) === entry
    ? remote.get(localKey(entry)) : null }));
}

async function fetchCatalog(schema, options = {}) {
  // Profiles share the same Xbox One list. Coalesce lookups, including failures,
  // so a folder rescan cannot open a browser for every local profile.
  if (catalog && (catalog.pending || catalog.expires > Date.now() && (!options.refreshCatalog || catalog.failed))) return catalog.promise;
  const entry = { pending: true, expires: 0 };
  entry.promise = Promise.resolve().then(() => require("./exophase-scraper").fetchExophaseAchievementsMultiLang({
    title: "Forza Horizon 2", platform: "xbox-one", schemaAchievements: schema,
    langKeys: ["english"], logger: loggerFor(options),
  })).then(result => {
    const url = new URL(result.baseUrl);
    if (url.protocol !== "https:" || url.hostname !== "www.exophase.com" || url.port || url.username || url.password ||
        !/^\/game\/forza-horizon-2-xbox-one\/achievements\/?$/.test(url.pathname)) {
      throw new Error("Exophase returned a different FH2 achievement list");
    }
    entry.pending = false; entry.expires = Date.now() + 10 * 60 * 1000;
    return result;
  }).catch(error => {
    entry.pending = false; entry.failed = true; entry.expires = Date.now() + 60 * 1000;
    throw error;
  });
  catalog = entry;
  return entry.promise;
}

function validPng(bytes) {
  return bytes.length >= 33 && bytes.length <= MAX_IMAGE_BYTES &&
    bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
    bytes.toString("ascii", 12, 16) === "IHDR" &&
    bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(16) <= 2048 &&
    bytes.readUInt32BE(20) > 0 && bytes.readUInt32BE(20) <= 2048;
}
function cachedImage(file) {
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() && !stat.isSymbolicLink() && stat.size <= MAX_IMAGE_BYTES && validPng(fs.readFileSync(file));
  } catch { return false; }
}
function needsImage(schemaDir, icon) {
  if (!icon || icon === FALLBACK) return true;
  // Keep custom artwork. Only repair files owned by this downloader.
  return /^img\/fh2-exophase-[a-z0-9_]+\.png$/.test(icon) && !cachedImage(path.join(schemaDir, icon));
}
const needsIcons = (schemaDir, schema) => schema.some(entry =>
  needsImage(schemaDir, entry.icon) || needsImage(schemaDir, entry.icon_gray));

async function downloadImage(iconUrl, destination, options) {
  const url = new URL(iconUrl);
  if (url.protocol !== "https:" || url.hostname !== "m.exophase.com" || url.port || url.username || url.password ||
      !/^\/xbox\/awards\/[sml]\/[^/]+\.png$/.test(url.pathname)) throw new Error("Invalid Exophase Xbox icon URL");
  const large = new URL(url); large.pathname = large.pathname.replace(/\/awards\/[sm]\//, "/awards/l/");
  let bytes;
  for (const candidate of [...new Set([large.href, url.href])]) {
    if (options.isCancelled?.()) return false;
    try {
      const response = await require("axios").get(candidate, {
        timeout: 10000, maxContentLength: MAX_IMAGE_BYTES, responseType: "arraybuffer", maxRedirects: 0,
      });
      bytes = Buffer.from(response.data);
      if (!validPng(bytes)) throw new Error("Invalid Exophase PNG image");
      break;
    } catch (error) {
      if (candidate === url.href) throw error;
    }
  }
  if (!bytes || !validPng(bytes) || options.isCancelled?.()) return false;
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(temporary, bytes, { flag: "wx" });
    if (options.isCancelled?.()) return false;
    await fs.promises.rename(temporary, destination);
    return true;
  } finally { await fs.promises.unlink(temporary).catch(() => {}); }
}

async function updateIcons(schemaDir, schema, options = {}) {
  const summary = { matched: 0, downloaded: 0, updated: 0, failed: 0 };
  if (!needsIcons(schemaDir, schema) || options.isCancelled?.()) return summary;
  for (const entry of schema) for (const field of ["icon", "icon_gray"]) {
    if (needsImage(schemaDir, entry[field])) entry[field] = FALLBACK;
  }
  const logger = loggerFor(options);
  try {
    const fetched = options.fetched || await fetchCatalog(schema, options);
    if (options.isCancelled?.()) return summary;
    const jobs = matchAchievements(schema, fetched.items || []).filter(({ entry, item }) => item?.icon_url &&
      /^[a-z0-9_]+$/.test(entry.name) &&
      (needsImage(schemaDir, entry.icon) || needsImage(schemaDir, entry.icon_gray)));
    summary.matched = jobs.length;
    const deadline = Date.now() + 60000;
    fs.mkdirSync(path.join(schemaDir, "img"), { recursive: true });
    await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, async () => {
      while (jobs.length && !options.isCancelled?.() && Date.now() < deadline) {
        const { entry, item } = jobs.shift();
        const relative = `img/fh2-exophase-${entry.name}.png`, destination = path.join(schemaDir, relative);
        try {
          if (!cachedImage(destination)) {
            if (!await downloadImage(item.icon_url, destination, options)) continue;
            summary.downloaded++;
          }
          if (options.isCancelled?.()) continue;
          for (const field of ["icon", "icon_gray"]) if (needsImage(schemaDir, entry[field])) entry[field] = relative;
          summary.updated++;
        } catch (error) {
          summary.failed++;
          logger.warn("fh2:icons:download-failed", { achievement: entry.name, error: error.message });
        }
      }
    }));
    logger.info("fh2:icons:complete", { schemaDir, baseUrl: fetched.baseUrl, ...summary, pending: jobs.length });
  } catch (error) {
    logger.warn("fh2:icons:unavailable", { schemaDir, error: error.message });
  }
  return summary;
}

module.exports = { fetchCatalog, matchAchievements, updateIcons, needsIcons };
