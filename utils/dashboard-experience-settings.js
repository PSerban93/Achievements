"use strict";
(function expose(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DashboardExperienceSettings = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const flags = [
    ["dashboardPreviewEnabled", "preview", "Game preview", false],
    ["dashboardPreviewAlwaysVisible", "previewAlwaysVisible", "Show Game Preview all the time", false],
    ["dashboardPreviewOnSelect", "previewOnSelect", "Open Game Preview on selection", false],
    ["dashboardPreviewOnHover", "previewOnHover", "Update Game Preview on hover", false],
    ["dashboardContextBackground", "background", "Contextual background", false],
    ["dashboardControllerHints", "hints", "Controller hints", false],
    ["dashboardCustomDensity", "density", "Custom card layout", false],
  ];
  const numbers = [
    ["dashboardPortraitCardWidth", "portraitWidth", "Portrait card width", 160, 140, 360, 10, "px"],
    ["dashboardLandscapeCardWidth", "landscapeWidth", "Landscape card width", 300, 220, 520, 10, "px"],
    ["dashboardPortraitCardHeight", "portraitHeight", "Portrait card height (0 = Auto)", 0, 0, 900, 10, "px"],
    ["dashboardLandscapeCardHeight", "landscapeHeight", "Landscape card height (0 = Auto)", 0, 0, 700, 10, "px"],
    ["dashboardCardScale", "cardScale", "Card size", 100, 50, 150, 5, "%"],
    ["dashboardMinCardsPerRow", "minCardsPerRow", "Minimum cards per row", 1, 1, 24, 1, ""],
    ["dashboardMaxCardsPerRow", "maxCardsPerRow", "Maximum cards per row (0 = Auto)", 0, 0, 24, 1, ""],
    ["dashboardCardSpacing", "spacing", "Column spacing", 16, 8, 40, 1, "px"],
    ["dashboardRowSpacing", "rowSpacing", "Row spacing", 16, 0, 60, 1, "px"],
    ["dashboardCardTitleLines", "titleLines", "Title lines", 1, 1, 2, 1, ""],
  ];
  const sectionNumbers = [
    ["dashboardRecentPlayedLimit", "lastPlayed", "Recently played", 5, 1, Number.MAX_SAFE_INTEGER, 1, ""],
    ["dashboardRecentUnlocksLimit", "recentUnlocks", "Recent unlocks", 5, 1, Number.MAX_SAFE_INTEGER, 1, ""],
    ["dashboardAlmostCompletedLimit", "almostComplete", "Almost completed", 5, 1, Number.MAX_SAFE_INTEGER, 1, ""],
  ];
  const presentationLayouts = ["classic", "ps5-home", "ps5-cinematic"];
  const presentationDefaults = Object.freeze({
    "ps5-home": Object.freeze({ cardWidth: 154, landscapeWidth: 0, cardHeight: 0, cardScale: 100, detailsScale: 100, spacing: 18, detailsTop: 5, detailsTopUnit: "percent", backgroundOpacity: 70, selectedScale: 106, animations: true }),
    "ps5-cinematic": Object.freeze({ cardWidth: 170, landscapeWidth: 0, cardHeight: 0, cardScale: 100, detailsScale: 100, spacing: 22, detailsTop: 8, detailsTopUnit: "percent", backgroundOpacity: 80, selectedScale: 106, animations: true }),
  });
  const defaults = Object.freeze({ ...Object.fromEntries([...flags, ...numbers, ...sectionNumbers].map(([key, , , value]) => [key, value])), dashboardGameLimit: 0, dashboardCollapsedSections: [], dashboardPreviewSize: {}, dashboardPS5CardLayout: "portrait", dashboardPS5Cards: true, dashboardSeparateLibraryCardLayout: false, dashboardLibraryCardLayout: null, dashboardPresentationLayout: "classic", dashboardPS5Position: "home", dashboardPresentationOptions: presentationDefaults });
  function normalizeCardLayouts(prefs = {}) {
    const normalizeLayout = value => value === "landscape" ? "landscape" : "portrait";
    return {
      dashboardCardLayout: normalizeLayout(prefs.dashboardCardLayout),
      dashboardPS5CardLayout: normalizeLayout(prefs.dashboardPS5CardLayout),
      dashboardSeparateLibraryCardLayout: prefs.dashboardSeparateLibraryCardLayout === true,
      dashboardLibraryCardLayout: normalizeLayout(["portrait", "landscape"].includes(prefs.dashboardLibraryCardLayout) ? prefs.dashboardLibraryCardLayout : prefs.dashboardCardLayout),
    };
  }
  function cardLayoutKey(prefs, { presentationLayout = prefs.dashboardPresentationLayout, library = false } = {}) {
    if (!String(presentationLayout || "").startsWith("ps5-")) return "dashboardCardLayout";
    return library && prefs.dashboardSeparateLibraryCardLayout === true ? "dashboardLibraryCardLayout" : "dashboardPS5CardLayout";
  }
  function normalizeGameLimit(value) { return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value))) : 0; }
  function normalizePresentationLayout(value) { return presentationLayouts.includes(value) ? value : "classic"; }
  function normalizePS5Position(value, layout) {
    if (layout === "ps5-cinematic") return "cinematic";
    if (layout === "ps5-home") return "home";
    return value === "cinematic" ? "cinematic" : "home";
  }
  function normalizePresentationOptions(value) {
    const result = {};
    for (const [layout, fallback] of Object.entries(presentationDefaults)) {
      const source = value?.[layout] || {};
      const number = (key, min, max) => typeof source[key] === "number" && Number.isFinite(source[key])
        ? Math.round(Math.max(min, Math.min(max, source[key]))) : fallback[key];
      // Older layouts stored a 0..600 px offset. Convert it once to the
      // percentage of a 600 px reference viewport; never reinterpret it later.
      const detailsTop = typeof source.detailsTop === "number" && Number.isFinite(source.detailsTop)
        ? source.detailsTopUnit === "percent" ? number("detailsTop", 0, 100) : Math.round(Math.max(0, Math.min(600, source.detailsTop)) / 6)
        : fallback.detailsTop;
      result[layout] = { cardWidth: number("cardWidth", 120, 520), landscapeWidth: number("landscapeWidth", 0, 800),
        cardHeight: number("cardHeight", 0, 700), cardScale: number("cardScale", 50, 150), detailsScale: number("detailsScale", 70, 140), spacing: number("spacing", 8, 40),
        detailsTop, detailsTopUnit: "percent", backgroundOpacity: number("backgroundOpacity", 20, 100),
        selectedScale: number("selectedScale", 100, 112),
        animations: typeof source.animations === "boolean" ? source.animations : fallback.animations };
    }
    return result;
  }
  function normalizePreviewSize(value) {
    const result = {};
    for (const mode of ["compact", "expanded"]) {
      const size = value?.[mode];
      if (size && [size.width, size.height].every(n => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 16384))
        result[mode] = { width: Math.round(size.width), height: Math.round(size.height) };
    }
    return result;
  }
  function normalize(prefs = {}) {
    const result = {};
    result.dashboardGameLimit = normalizeGameLimit(prefs.dashboardGameLimit);
    Object.assign(result, normalizeCardLayouts(prefs));
    result.dashboardPS5Cards = typeof prefs.dashboardPS5Cards === "boolean" ? prefs.dashboardPS5Cards : defaults.dashboardPS5Cards;
    for (const [key, , , value] of flags) result[key] = typeof prefs[key] === "boolean" ? prefs[key] : value;
    for (const [key, , , value, min, max, step] of [...numbers, ...sectionNumbers]) {
      const raw = prefs[key], n = typeof raw === "number" && Number.isFinite(raw) ? raw : value;
      result[key] = min + Math.round((Math.min(max, Math.max(min, n)) - min) / step) * step;
    }
    if (!Number.isFinite(prefs.dashboardRowSpacing)) result.dashboardRowSpacing = result.dashboardCardSpacing;
    if (result.dashboardMaxCardsPerRow > 0) result.dashboardMinCardsPerRow = Math.min(result.dashboardMinCardsPerRow, result.dashboardMaxCardsPerRow);
    result.dashboardCollapsedSections = Array.isArray(prefs.dashboardCollapsedSections)
      ? [...new Set(prefs.dashboardCollapsedSections.filter(key => ["lastPlayed", "almostComplete", "recentUnlocks"].includes(key)))] : [];
    result.dashboardPreviewSize = normalizePreviewSize(prefs.dashboardPreviewSize);
    result.dashboardPresentationLayout = normalizePresentationLayout(prefs.dashboardPresentationLayout);
    result.dashboardPS5Position = normalizePS5Position(prefs.dashboardPS5Position, result.dashboardPresentationLayout);
    result.dashboardPresentationOptions = normalizePresentationOptions(prefs.dashboardPresentationOptions);
    return result;
  }
  return { flags, numbers, sectionNumbers, defaults, normalize, normalizePreviewSize, normalizeCardLayouts, cardLayoutKey,
    presentationLayouts, presentationDefaults, normalizePresentationLayout, normalizePS5Position, normalizePresentationOptions, normalizeGameLimit };
});
