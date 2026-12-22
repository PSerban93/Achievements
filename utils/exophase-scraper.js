const fs = require("fs");
const path = require("path");

// Electron main process may not define File; undici expects it.
if (typeof global.File === "undefined") {
  global.File = class File {};
}

const cheerio = require("cheerio");
const { httpError, responseError, isRateLimited, isAwardsAccessDenied, awardAccessError } = require("./exophase-request-errors");
const {
  cleanExophaseTitle, normalizeTitle, titleRank, validatedAwardsUrl, rankCatalogCandidates, htmlCatalogCandidates, htmlPageMatchesPlatform, compareAchievements,
  selectCatalogResult, searchExophaseCatalog,
} = require("./exophase-catalog");

const {
  launchBrowserSafe: launchPlaywrightBrowser,
} = require("./playwright-runtime");

const DEFAULT_WAIT_MS = 30000;
const EXOPHASE_RARITY_SOURCE = "exophase-achievement-percentages";
const htmlFallbacks = new Map();
const HTML_FALLBACK_CACHE_MS = 5 * 60 * 1000;

const EXOPHASE_PLATFORM_MAP = {
  x360recomp: "xbox-360",
  xenia: "xbox-360",
  ps3recomp: "ps3",
  rpcs3: "ps3",
  ps4recomp: "ps4",
  shadps4: "ps4",
  kytyps5: "ps5",
};

const EXOPHASE_LANG_MAP = {
  arabic: "ar",
  bulgarian: "bg",
  brazilian: "pt_BR",
  czech: "cs",
  danish: "dk",
  dutch: "nl",
  english: "us",
  finnish: "fi",
  french: "fr",
  german: "de",
  greek: "el",
  hungarian: "hu",
  indonesian: "in",
  italian: "it",
  japanese: "jp",
  koreana: "ko",
  latam: "es_MX",
  norwegian: "no",
  polish: "pl",
  portuguese: "pt",
  romanian: "ro",
  russian: "ru",
  spanish: "es",
  schinese: "zh-CN",
  tchinese: "zh-TW",
  thai: "th",
  turkish: "tr",
  swedish: "se",
  ukrainian: "uk",
  vietnamese: "vi",
};

const EXOPHASE_LANG_KEYS = [
  "arabic",
  "bulgarian",
  "brazilian",
  "czech",
  "danish",
  "dutch",
  "english",
  "finnish",
  "french",
  "german",
  "greek",
  "hungarian",
  "indonesian",
  "italian",
  "japanese",
  "koreana",
  "latam",
  "norwegian",
  "polish",
  "portuguese",
  "romanian",
  "russian",
  "spanish",
  "schinese",
  "tchinese",
  "thai",
  "turkish",
  "swedish",
  "ukrainian",
  "vietnamese",
];

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

async function launchBrowserSafe(opts = {}) {
  const baseArgs = ["--disable-blink-features=AutomationControlled"];

  return launchPlaywrightBrowser(
    "playwright-core",
    {
      headless: true,
      args: baseArgs,
      ...opts,
    },
    {
      headless: true,
      args: baseArgs,
    },
  );
}

function mapExophasePlatform(platform) {
  const key = String(platform || "")
    .trim()
    .toLowerCase();
  if (!key) return "";
  return EXOPHASE_PLATFORM_MAP[key] || key;
}

function ensureLangUrl(baseUrl, code) {
  let u = baseUrl;
  if (!u.endsWith("/")) u += "/";
  u = u.replace(/\/achievements\/[^/]+\/$/i, "/achievements/");
  u = u.replace(/\/trophies\/[^/]+\/$/i, "/trophies/");
  return u + encodeURIComponent(code) + "/";
}

function normalizeExophaseRarityPercent(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;
  }
  const raw = String(value || "")
    .replace(",", ".")
    .trim();
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const parsed = Number(raw);
    return Number.isFinite(parsed)
      ? Number(Math.min(100, Math.max(0, parsed)).toFixed(4))
      : null;
  }
  const match = raw.match(/(\d+(?:\.\d+)?)\s*%/);
  if (!match) return null;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed)) return null;
  return Number(parsed.toFixed(4));
}

function extractRarityPctFromText(value) {
  return normalizeExophaseRarityPercent(value);
}

function elementLooksLikeRarityNode($, el) {
  const node = $(el);
  const haystack = [
    node.attr("class"),
    node.attr("id"),
    node.attr("title"),
    node.attr("aria-label"),
    node.attr("data-title"),
    node.attr("data-label"),
    node.attr("data-percent"),
    node.attr("data-percentage"),
    node.attr("data-rarity"),
  ]
    .filter(Boolean)
    .join(" ");
  return /\b(rarity|rare|percent|percentage|unlock|unlocked|earned|owners|players|completion|completed)\b/i.test(
    haystack,
  );
}

function extractRarityPctFromCard($, card) {
  const average = card.find(".award-average.text-center > span").first();
  if (average && average.length) {
    const pct = extractRarityPctFromText(average.text());
    if (pct !== null) return pct;
  }

  const nodes = card.find("*").toArray();
  for (const el of nodes) {
    if (!elementLooksLikeRarityNode($, el)) continue;
    const node = $(el);
    const values = [
      node.attr("data-percent"),
      node.attr("data-percentage"),
      node.attr("data-rarity"),
      node.attr("title"),
      node.attr("aria-label"),
      node.text(),
    ];
    for (const value of values) {
      const pct = extractRarityPctFromText(value);
      if (pct !== null) return pct;
    }
  }

  const clone = card.clone();
  clone.find("[class*=award-title], [class*=award-description]").remove();
  return extractRarityPctFromText(clone.text());
}

function isAdHost(host) {
  const h = (host || "").toLowerCase();
  return (
    h.includes("doubleclick") ||
    h.includes("googlesyndication") ||
    h.includes("googleadservices") ||
    h.includes("adservice") ||
    h.includes("adsystem") ||
    h.includes("adnxs") ||
    h.includes("taboola") ||
    h.includes("outbrain") ||
    h.includes("criteo") ||
    h.includes("pubmatic") ||
    h.includes("rubiconproject") ||
    h.includes("openx") ||
    h.includes("mgid") ||
    h.includes("zedo") ||
    h.includes("scorecardresearch") ||
    h.includes("quantserve")
  );
}

async function installAdBlockRouting(context) {
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = req.url();
    const type = req.resourceType();

    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {}

    if (type === "document") return route.continue();
    if (host && isAdHost(host)) return route.abort();
    if (type === "frame" && host && !host.endsWith("exophase.com"))
      return route.abort();
    if (type === "media" || type === "font") return route.abort();
    if (type === "image" && host && !host.endsWith("exophase.com"))
      return route.abort();

    return route.continue();
  });
}

async function nukeOverlays(page) {
  await page.evaluate(() => {
    const killSelectors = [
      "iframe",
      ".adsbygoogle",
      "[id*='ad' i]",
      "[class*='ad' i]",
      "[id*='ads' i]",
      "[class*='ads' i]",
      "[class*='overlay' i]",
      "[id*='overlay' i]",
      "[class*='modal' i]",
      "[id*='modal' i]",
    ];

    for (const sel of killSelectors) {
      document.querySelectorAll(sel).forEach((el) => {
        const st = window.getComputedStyle(el);
        const zi = parseInt(st.zIndex || "0", 10);
        const pos = st.position;
        if (pos === "fixed" || pos === "sticky" || zi >= 1000) el.remove();
      });
    }

    document.documentElement.style.overflow = "auto";
    document.body.style.overflow = "auto";
  });
}

async function looksBlocked(page) {
  try {
    const html = (await page.content()).toLowerCase();
    if (
      html.includes("error 403") ||
      html.includes("access denied") ||
      html.includes("request blocked")
    )
      return true;
    if (html.includes("attention required") && html.includes("cloudflare"))
      return true;
  } catch {}
  return false;
}

async function loadAwardsPage(page, url, deadline = Infinity) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw Object.assign(new Error("Exophase lookup timed out"), { code: "EXOPHASE_TIMEOUT" });
  let resp;
  try {
    resp = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: Math.min(DEFAULT_WAIT_MS, remaining),
    });
  } catch (error) {
    throw Object.assign(new Error(`Exophase page request failed: ${error.message}`), {
      code: error.name === "TimeoutError" ? "EXOPHASE_TIMEOUT" : "EXOPHASE_NETWORK_ERROR", cause: error,
    });
  }
  if (resp && resp.status() >= 400) {
    const error = Object.assign(await responseError(resp, `Exophase HTTP ${resp.status()}`), { url: page.url() });
    throw resp.status() === 403 ? awardAccessError(error) : error;
  }
  if (Date.now() >= deadline) throw Object.assign(new Error("Exophase lookup timed out"), { code: "EXOPHASE_TIMEOUT" });
  await page
    .waitForSelector("[class*=award-detail]", {
      timeout: Math.max(1, Math.min(15000, deadline - Date.now())),
    })
    .catch(() => {});
  const html = await page.content();
  const status = resp ? resp.status() : 0;
  return { html, status, url: page.url() };
}

// The presentation worker may reuse a bounded snapshot across DLC/Platinum.
// Recheck console/schema on every use; a hit never establishes game identity.
async function loadGroupingPage(page, url, deadline, cache, logger, purpose = "groups", beforeRequest = () => {}) {
  const cached = cache?.get(url);
  if (cached) {
    logger?.info(`exophase:${purpose}:page-cache-hit`, { url, status: cached.error?.statusCode || cached.value.status });
    if (cached.error) throw cached.error;
    return cached.value;
  }
  beforeRequest();
  try {
    const value = await loadAwardsPage(page, url, deadline);
    if (cache) {
      const entry = { value };
      cache.set(url, entry);
      cache.set(value.url, entry);
      // A redirect can omit the explicit English locale segment.
      if (/^https:\/\/www\.exophase\.com\/game\/[\w%.-]+\/(?:trophies|achievements)\/$/.test(value.url)) {
        cache.set(ensureLangUrl(value.url, "us"), entry);
      }
    }
    return value;
  } catch (error) {
    if (cache && error.statusCode === 404) {
      const entry = { error }; cache.set(url, entry);
      if (error.url) cache.set(error.url, entry);
    }
    throw error;
  }
}

function extractAchievementsFromHtml(html, baseUrl) {
  const $ = cheerio.load(html || "");
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const abs = (u) => {
    try {
      return new URL(u, baseUrl).toString();
    } catch {
      return u;
    }
  };

  const details = $("[class*=award-detail]").toArray();
  const items = [];

  details.forEach((detail, idx) => {
    const title = clean($(detail).find("[class*=award-title]").first().text());
    if (!title) return;
    const description = clean(
      $(detail).find("[class*=award-description]").first().text(),
    );

    const card = $(detail).closest("li").length
      ? $(detail).closest("li")
      : $(detail).closest("[class*=award]").length
        ? $(detail).closest("[class*=award]")
        : $(detail).parent();

    let iconUrl = "";
    const img = card.find("[class*=award-image] img").first();
    if (img && img.length) {
      iconUrl = abs(img.attr("src") || "");
    } else {
      const imgEl = card.find("[class*=award-image]").first();
      const bg = imgEl.css("background-image") || "";
      const m = bg.match(/url\(["']?(.*?)["']?\)/i);
      const directSrc = imgEl.attr("src") || "";
      if (directSrc) iconUrl = abs(directSrc);
      else if (m && m[1]) iconUrl = abs(m[1]);
    }

    const rarityPct = extractRarityPctFromCard($, card);

    items.push({
      index: idx + 1,
      awardId: (() => {
        try {
          const url = new URL($(detail).find("[class*=award-title] a[href]").first().attr("href"), baseUrl);
          return url.origin === new URL(baseUrl).origin ? url.pathname.match(/^\/(?:trophy|achievement)\/[^/]+\/(\d+)(?:-|\/|$)/)?.[1] || "" : "";
        } catch { return ""; }
      })(),
      title,
      description,
      icon_url: iconUrl,
      trophyType: ["platinum", "gold", "silver", "bronze"].find(type =>
        card.find(`.exo-icon-trophy-${type}`).length > 0) || "",
      rarityPct,
      raritySource: rarityPct !== null ? EXOPHASE_RARITY_SOURCE : "",
    });
  });

  return items;
}

async function downloadExophaseIcon(iconUrl, outPath) {
  if (!iconUrl || !outPath) return false;
  if (typeof fetch !== "function") return false;
  try {
    const resp = await fetch(iconUrl);
    if (!resp.ok) return false;
    const buf = Buffer.from(await resp.arrayBuffer());
    ensureDir(path.dirname(outPath));
    fs.writeFileSync(outPath, buf);
    return true;
  } catch {
    return false;
  }
}

async function fetchExophaseAchievementsMultiLang(options = {}) {
  const platform = mapExophasePlatform(options.platform || "");
  if (!platform) {
    throw new Error("Missing platform for Exophase");
  }
  const title = cleanExophaseTitle(options.title);
  if (!title) throw new Error("Missing game title for Exophase catalog lookup");
  const schemaAchievements = Array.isArray(options.schemaAchievements) ? options.schemaAchievements : [];
  // Only the Larp importer requests a non-English baseline. Its source mod
  // ships Russian definitions; do not mislabel them as English for matching.
  const referenceLanguage = options.referenceLanguage === "russian" ? "russian" : "english";
  const strictAwardIdentity = referenceLanguage !== "english" || options.strictAwardIdentity === true;
  const comparisonSchema = referenceLanguage === "english" ? schemaAchievements : schemaAchievements.map(row => ({
    ...row, displayName: row.displayName?.[referenceLanguage] || "", description: row.description?.[referenceLanguage] || "",
  }));
  const localizedBaselines = new Map();

  const langMap = options.langMap || EXOPHASE_LANG_MAP;
  const langKeysRaw = options.langKeys || EXOPHASE_LANG_KEYS;
  const langKeys = langKeysRaw.filter((k) => langMap[k]);
  if (!langKeys.includes("english")) langKeys.unshift("english");

  const headed = options.headed === true;
  const logger = options.logger || null;
  const storageState = options.storageState;

  const ctxOpts = {
    locale: "en-US",
    viewport: { width: 1400, height: 1000 },
  };
  // Keep the runtime's actual Chromium/platform identity unless explicitly
  // overridden by the caller for diagnostics.
  if (options.userAgent) ctxOpts.userAgent = options.userAgent;
  let browser = null;
  let context = null;
  let page = null;
  let ownsBrowser = false;
  let ownsContext = false;
  let ownsPage = false;

  if (options.page) {
    page = options.page;
    context = page.context();
  } else if (options.context) {
    context = options.context;
    page = await context.newPage();
    ownsPage = true;
  } else if (options.browser) {
    browser = options.browser;
    context = await browser.newContext(ctxOpts);
    ownsContext = true;
    page = await context.newPage();
    ownsPage = true;
  } else {
    browser = await launchBrowserSafe({ headless: !headed });
    ownsBrowser = true;
    if (storageState && fs.existsSync(storageState)) {
      ctxOpts.storageState = storageState;
    }
    context = await browser.newContext(ctxOpts);
    ownsContext = true;
    page = await context.newPage();
    ownsPage = true;
  }

  if (context) {
    await context
      .addInitScript(() => {
        try {
          Object.defineProperty(navigator, "webdriver", {
            get: () => undefined,
          });
        } catch {}
      })
      .catch(() => {});

    await installAdBlockRouting(context).catch(() => {});
  }

  if (page && options.page) {
    await page
      .addInitScript(() => {
        try {
          Object.defineProperty(navigator, "webdriver", {
            get: () => undefined,
          });
        } catch {}
      })
      .catch(() => {});
  }

  try {
    const deadline = Math.min(Date.now() + 60000, Number(options.deadline) || Infinity);
    const presentationLookup = ["groups", "platinum"].includes(options.selectionPurpose) || strictAwardIdentity;
    const beforeRequest = () => { const error = options.requestCooldown?.error(); if (error) throw error; };
    const loadPage = async (url, until = deadline) => {
      try {
        if (presentationLookup) return await loadGroupingPage(page, url, until, options.awardsPageCache, logger, options.selectionPurpose, beforeRequest);
        beforeRequest();
        return await loadAwardsPage(page, url, until);
      } catch (error) {
        if (isRateLimited(error) || isAwardsAccessDenied(error)) options.requestCooldown?.record(error.retryAt, error);
        throw error;
      }
    };
    const fallbackKey = JSON.stringify([platform, title.toLowerCase()]);
    let fallbackError, candidates;
    const known = presentationLookup && !options.skipKnownPages ? [...new Set((options.htmlCandidates || [])
      .map(url => validatedAwardsUrl(url, platform)).filter(Boolean))].slice(0, 6) : [];
    const knownFirst = known.length > 0;
    const cachedFallback = htmlFallbacks.get(fallbackKey);
    if (knownFirst) {
      candidates = known.map(baseUrl => ({ title, baseUrl, rank: 2, source: "known-page" }));
      logger?.info("exophase:catalog:known-pages", { title, platform, candidates: known.length });
    } else if (cachedFallback && cachedFallback.expires > Date.now()) {
      fallbackError = cachedFallback.error;
      candidates = cachedFallback.candidates;
    } else {
      htmlFallbacks.delete(fallbackKey);
      try {
        if (presentationLookup && options.catalogAccessError?.code === "EXOPHASE_HTTP_ERROR" && options.catalogAccessError.statusCode === 403) throw options.catalogAccessError;
        const games = await searchExophaseCatalog(page, title, { deadline, logger, beforeRequest });
        const ranked = rankCatalogCandidates(games, title, platform);
        const exact = ranked.filter(candidate => candidate.rank === 2);
        candidates = options.selectionPurpose === "groups" ? ranked : exact.length ? exact : ranked;
      } catch (error) {
        if (isRateLimited(error)) options.requestCooldown?.record(error.retryAt);
        if (error.code !== "EXOPHASE_HTTP_ERROR" || error.statusCode !== 403 || !schemaAchievements.length) throw error;
        candidates = htmlCatalogCandidates(title, platform, presentationLookup ? options.htmlCandidates || [] : []);
        if (!candidates.length) throw error;
        fallbackError = error;
      }
    }
    if (fallbackError) logger?.info("exophase:catalog:html-fallback", {
      title, platform, status: 403, cached: Boolean(cachedFallback && cachedFallback.expires > Date.now()), candidates: candidates.length,
    });
    if (!candidates.length) throw Object.assign(new Error(`No Exophase ${platform} achievement list matches ${title}`), { code: "EXOPHASE_NOT_FOUND" });
    const candidateLimit = options.selectionPurpose === "platinum" ? 24 : 6;
    if (candidates.length > candidateLimit) throw Object.assign(new Error("Exophase catalog exceeded the candidate budget"), {
      code: options.selectionPurpose === "platinum" ? "EXOPHASE_CANDIDATE_LIMIT" : "EXOPHASE_AMBIGUOUS",
    });
    const results = [];
    let groupCandidateFailures = 0, rateLimitError, candidateError;
    for (const candidate of candidates) {
      const testUrl = ensureLangUrl(candidate.baseUrl, langMap.english);
      let html, loadedUrl;
      try {
        const loaded = await loadPage(testUrl);
        html = loaded.html; loadedUrl = loaded.url;
      }
      catch (error) {
        if (isAwardsAccessDenied(error)) throw error;
        if (options.selectionPurpose === "groups") {
          if (error.statusCode !== 404) { groupCandidateFailures++; candidateError ||= error; }
          logger?.info("exophase:catalog:group-candidate-failed", { title, platform, url: candidate.baseUrl, error: error.message });
          if (isRateLimited(error)) { rateLimitError = error; break; }
          continue;
        }
        if (isRateLimited(error)) throw error;
        if (!fallbackError && !(presentationLookup && error.statusCode === 404)) throw error;
        logger?.info("exophase:catalog:html-candidate-failed", { title, platform, url: candidate.baseUrl,
          code: error.code, status: error.statusCode, error: error.message });
        if (error.statusCode === 404) continue;
        htmlFallbacks.delete(fallbackKey);
        if (results.length) break;
        throw error;
      }
      const $ = cheerio.load(html);
      const heading = `${$("title").text()} ${$("h1, h2").first().text()}`;
      if (!$("[class*=award-detail]").length && /just a moment|attention required|access denied|request blocked|error\s*403/i.test(heading)) {
        const error = awardAccessError(Object.assign(httpError(403, "Exophase award page is blocked"), { challenge: true }));
        options.requestCooldown?.record(error.retryAt, error);
        throw error;
      }
      const gameTitle = $("h1, h2").first().text().replace(/\s+/g, " ").trim();
      const pageTitles = [candidate.title, ...candidate.title.split(/\s*[|｜]\s*/)].map(normalizeTitle);
      if (!pageTitles.includes(normalizeTitle(gameTitle)) && !(knownFirst && titleRank(title, gameTitle) > 0)) {
        logger?.warn("exophase:catalog:page-mismatch", { title, platform, url: candidate.baseUrl, gameTitle });
        continue;
      }
      if (/^ps[345]$/.test(platform) &&
          !new RegExp(`[-|][^-|]*\\b${platform}\\b[^-|]*[-|]\\s*Exophase\\.com`, "i").test($("title").text())) continue;
      if (fallbackError && !htmlPageMatchesPlatform($("title").text(), platform)) continue;
      const items = extractAchievementsFromHtml(html, testUrl);
      if (!items.length) {
        const error = Object.assign(new Error("No achievements extracted for english baseline."), { code: "EXOPHASE_EMPTY_PAGE" });
        if (options.selectionPurpose === "groups") { groupCandidateFailures++; candidateError ||= error; continue; }
        throw error;
      }
      if (strictAwardIdentity && (items.some(row => !row.awardId) || new Set(items.map(row => row.awardId)).size !== items.length)) continue;
      let comparisonItems = items;
      if (referenceLanguage !== "english") {
        const { html: localizedHtml } = await loadPage(ensureLangUrl(candidate.baseUrl, langMap[referenceLanguage]), Infinity);
        const localized = extractAchievementsFromHtml(localizedHtml, candidate.baseUrl);
        const ids = new Set(items.map(item => item.awardId));
        if (ids.has("") || ids.size !== items.length || localized.length !== items.length ||
            new Set(localized.map(item => item.awardId)).size !== ids.size || localized.some(item => !ids.has(item.awardId))) continue;
        comparisonItems = localized;
        localizedBaselines.set(candidate.baseUrl, localized);
      }
      const comparison = compareAchievements(comparisonSchema, comparisonItems);
      logger?.info("exophase:catalog:candidate", { title, platform, url: candidate.baseUrl, ...comparison });
      if ((fallbackError || knownFirst) && (!comparison.hasReference || !comparison.valid)) continue;
      if (knownFirst) { candidate.title = gameTitle; candidate.rank = titleRank(title, gameTitle); }
      if (fallbackError || options.selectionPurpose === "groups") {
        // An inferred address requires real schema evidence, including when a
        // supplied schema consists entirely of placeholder/hidden titles.
        const actual = new URL(loadedUrl);
        const match = actual.pathname.match(/^\/game\/([\w%.-]+)\/(trophies|achievements)\/(?:us\/)?$/);
        const kind = /^ps[345]$/.test(platform) ? "trophies" : "achievements";
        if (actual.origin !== "https://www.exophase.com" || actual.search || actual.hash || !match || match[2] !== kind) continue;
        candidate.baseUrl = `${actual.origin}/game/${match[1]}/${kind}/`;
        if (results.some(result => result.candidate.baseUrl === candidate.baseUrl)) continue;
      }
      results.push({ candidate, comparison, items, gameTitle, ...(["platinum", "groups"].includes(options.selectionPurpose) ? { html } : {}) });
    }
    if (rateLimitError && !results.length) throw rateLimitError;
    if (knownFirst && !results.length) {
      // Missing/mismatched hints do not replace catalog discovery. A real
      // award-page 403/429 was already thrown above and never reaches here.
      if (candidateError) throw candidateError;
      return await fetchExophaseAchievementsMultiLang({ ...options, page, deadline, skipKnownPages: true, htmlCandidates: [] });
    }
    if (fallbackError && !results.length) {
      htmlFallbacks.delete(fallbackKey);
      logger?.info("exophase:catalog:html-fallback-unresolved", { title, platform });
      if (candidateError) throw candidateError;
      // Guessed addresses that are absent or fail identity checks are not a
      // blocked trophy page, nor proof that this console has no release.
      if (presentationLookup) throw Object.assign(new Error(`No verified Exophase ${platform} page was discovered`), {
        code: "EXOPHASE_DISCOVERY_UNRESOLVED", catalogAccessError: fallbackError,
      });
      throw fallbackError;
    }
    // Grouping compares every usable list across its source platforms itself.
    // It must not inherit Platinum/rarity's single-list selection or ambiguity.
    if (options.selectionPurpose === "groups") return { candidates: results, catalogAccessError: fallbackError,
      incomplete: groupCandidateFailures > 0, ...(rateLimitError ? { rateLimitError } : {}) };
    const selected = options.selectionPurpose === "platinum"
      ? await require("./exophase-platinum-selection").selectPlatinumCatalogResult(results, { deadline, logger, imagePage: page, schemaAchievements,
        requestCooldown: options.requestCooldown })
      : selectCatalogResult(results);
    if (fallbackError) {
      htmlFallbacks.set(fallbackKey, { error: fallbackError, expires: Date.now() + HTML_FALLBACK_CACHE_MS,
        candidates: results.map(result => ({ ...result.candidate })) });
      while (htmlFallbacks.size > 128) htmlFallbacks.delete(htmlFallbacks.keys().next().value);
    }
    const baseUrl = selected.candidate.baseUrl;
    const baseItems = selected.items;
    const gameTitle = selected.gameTitle;
    logger?.info("exophase:catalog:selected", {
      title, platform, baseUrl, masterId: selected.candidate.masterId,
      fetchedCount: baseItems.length, ...selected.comparison,
    });

    const achievements = baseItems.map((it) => ({
      index: it.index,
      ...(strictAwardIdentity ? { awardId: it.awardId } : {}),
      titles: { english: it.title },
      descriptions: { english: it.description },
      icon_url: it.icon_url || "",
      trophyType: it.trophyType || "",
      rarityPct: normalizeExophaseRarityPercent(it.rarityPct),
      raritySource:
        normalizeExophaseRarityPercent(it.rarityPct) !== null
          ? EXOPHASE_RARITY_SOURCE
          : "",
    }));

    const normalizePair = (a, b) =>
      `${String(a || "")
        .trim()
        .toLowerCase()}|${String(b || "")
        .trim()
        .toLowerCase()}`;
    const englishSignature = baseItems
      .map((it) => normalizePair(it.title, it.description))
      .join("\n");

    let platinumLanguages;
    if (options.selectionPurpose === "platinum" || options.includePlatinumLanguages === true) {
      platinumLanguages = await require("./exophase-platinum-languages").loadPlatinumLanguages({
        html: selected.html, baseUrl, baseItems, achievements, langMap, requested: langKeys,
        loadPage: url => loadPage(url, Infinity), extract: extractAchievementsFromHtml, logger,
        selectedOnly: options.limitPlatinumLanguages === true });
    }
    for (const langKey of options.selectionPurpose === "platinum" ? [] : langKeys) {
      if (langKey === "english") continue;
      const exoCode = langMap[langKey];
      if (!exoCode) continue;
      const langUrl = ensureLangUrl(baseUrl, exoCode);
      if (logger) {
        logger.info("exophase:lang:load", { lang: langKey, url: langUrl });
      }
      const cachedBaseline = localizedBaselines.get(baseUrl);
      const langHtml = langKey === referenceLanguage && cachedBaseline ? null : (await loadPage(langUrl, Infinity)).html;
      const items = langKey === referenceLanguage && cachedBaseline ? cachedBaseline : extractAchievementsFromHtml(langHtml, langUrl);
      if (!items.length) {
        if (logger) {
          logger.warn("exophase:lang:empty", { lang: langKey, url: langUrl });
        }
        continue;
      }
      const langSignature = items
        .map((it) => normalizePair(it.title, it.description))
        .join("\n");
      if (langSignature === englishSignature) {
        if (logger) {
          logger.warn("exophase:lang:default-english", {
            lang: langKey,
            url: langUrl,
          });
        }
        continue;
      }
      if (items.length !== achievements.length && logger) {
        logger.warn("exophase:lang:mismatch", {
          lang: langKey,
          got: items.length,
          expected: achievements.length,
        });
      }
      if (strictAwardIdentity) {
        // Localized pages can reorder rows. Bind translations by the external
        // award ID, never by row position or by the mod's numeric IDs.
        const byId = new Map(items.map(item => [item.awardId, item]));
        if (byId.has("") || byId.size !== items.length || items.length !== achievements.length ||
            achievements.some(row => !byId.has(row.awardId))) continue;
        for (const row of achievements) {
          const item = byId.get(row.awardId);
          row.titles[langKey] = item.title; row.descriptions[langKey] = item.description;
        }
        continue;
      }
      const min = Math.min(items.length, achievements.length);
      for (let i = 0; i < min; i += 1) {
        achievements[i].titles[langKey] = items[i].title;
        achievements[i].descriptions[langKey] = items[i].description;
        const rarityPct = normalizeExophaseRarityPercent(items[i].rarityPct);
        if (achievements[i].rarityPct === null && rarityPct !== null) {
          achievements[i].rarityPct = rarityPct;
          achievements[i].raritySource = EXOPHASE_RARITY_SOURCE;
        }
      }
    }

    return {
      source: "exophase",
      baseUrl,
      sourcePlatform: platform,
      gameTitle: String(gameTitle || "").trim(),
      masterId: selected.candidate.masterId,
      usedSlug: new URL(baseUrl).pathname.split("/")[2],
      items: achievements,
      ...(platinumLanguages ? { platinumLanguages } : {}),
      ...(presentationLookup && fallbackError ? { catalogAccessError: fallbackError } : {}),
    };
  } finally {
    if (ownsPage && page) {
      await page.close().catch(() => {});
    }
    if (ownsContext && context) {
      await context.close().catch(() => {});
    }
    if (ownsBrowser && browser) {
      await browser.close().catch(() => {});
    }
  }
}

module.exports = {
  EXOPHASE_LANG_KEYS,
  EXOPHASE_LANG_MAP,
  EXOPHASE_RARITY_SOURCE,
  mapExophasePlatform,
  fetchExophaseAchievementsMultiLang,
  downloadExophaseIcon,
};
