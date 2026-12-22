"use strict";

(() => {
  const panel = document.getElementById("dashboardPanel"), body = document.getElementById("dashboardBody"), grid = document.getElementById("dashboardGrid");
  if (!panel || !body || !grid) return;
  const spec = window.DashboardExperienceSettings, root = document.documentElement;
  let preferences = spec.normalize(), revision = 0, saves = Promise.resolve(), frame = 0, timer = 0, gamepadId = "", backgroundSource = "";
  let detailState = { open: false }, backgroundSequence = 0, backgroundTimer = 0, backdropIndex = 0;
  let followTimer = 0;
  const previewHoverDelay = 400, previewHoverTolerance = 6;
  let hoverCard = null, pointerPosition = null, hoverAnchor = null;
  let lastPreviewName = "", appliedPersistent = false, pointerFocusCard = null;
  let appliedPreviewSize = "";
  let presentation = null;
  const isPreviewEnabled = () => presentation?.isConsole() || preferences.dashboardPreviewEnabled;
  const cancelFollow = () => { clearTimeout(followTimer); followTimer = 0; hoverAnchor = null; };
  const artworkCache = new Map();
  const memory = window.DashboardImageResidency;
  const settingsControls = new Map(), pending = new Set(), drafts = new Set();
  const text = (key, fallback) => window.i18nUi?.getString(key, fallback) || fallback;
  const element = (tag, className, value) => { const e = document.createElement(tag); if (className) e.className = className; if (value != null) e.textContent = value; return e; };
  const button = (value, action, cls = "") => { const e = element("button", cls, value); e.type = "button"; e.addEventListener("click", action); return e; };
  const cardFor = name => [...grid.querySelectorAll(".dash-card")].find(card => card.dataset.name === name);
  function openConfig(name) {
    const select = document.getElementById("configList");
    if (!select || ![...select.options].some(option => option.value === name && !option.disabled)) return;
    window.closeDashboard?.(); select.value = name; select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function play(name) {
    const cardButton = (window.DashboardGameGrid?.ensure(name) || cardFor(name))?.querySelector(".dash-play:not(.is-disabled)");
    // Preserve the existing Dashboard launch pipeline and disabled rules.
    if (cardButton) { details.close(); cardButton.click(); }
  }
  const details = window.DashboardDetailView.create({ panel, getCard: cardFor, text, openConfig, play,
    isPersistent: () => presentation?.isConsole() || preferences.dashboardPreviewEnabled && preferences.dashboardPreviewAlwaysVisible,
    getEmbeddedHost: () => presentation?.isConsole() ? presentation.stage : null,
    getSize: () => preferences.dashboardPreviewSize,
    onSizeSave: size => void save({ dashboardPreviewSize: size }),
    onChange(state) {
      detailState = state;
      presentation?.select(state.open ? state.name : "", state.open ? state.artwork : null, state.ready);
      if (state.open) {
        lastPreviewName = state.name;
        if (state.artwork) artworkCache.set(state.name, state.artwork);
        if (!presentation?.isLibrary()) {
          clearTimeout(backgroundTimer); backgroundSequence++;
          void updateBackground(state.artwork?.hero || null);
        }
        if (state.artwork && state.name === mainBackgroundName && (state.artwork.hero?.url || "") !== mainBackgroundSource)
          void updateMainBackground(mainBackgroundName, true);
      } else { cancelFollow(); previewTarget(cardFor(document.activeElement?.closest?.(".dash-card")?.dataset.name || state.name)); }
      refreshHints();
    },
  });
  const backdrops = [0, 1].map(() => { const el = element("div", "dashboard-context-backdrop"); el.setAttribute("aria-hidden", "true"); panel.prepend(el); return el; });
  const mainScroll = document.getElementById("mainScroll");
  const mainBackdrops = [0, 1].map(() => { const el = element("div", "main-config-backdrop"); el.setAttribute("aria-hidden", "true"); mainScroll?.prepend(el); return el; });
  let mainBackgroundSequence = 0, mainBackgroundName = "", mainBackgroundSource = "", mainBackdropIndex = 0, mainBackgroundPendingName = "";
  function clearMainBackground() {
    mainBackgroundSequence++; mainBackgroundSource = ""; mainBackgroundPendingName = "";
    mainBackdrops.forEach(el => { el.classList.remove("is-visible"); el.style.removeProperty("background-image"); });
  }
  async function updateMainBackground(name = mainBackgroundName, refresh = false) {
    const selectionChanged = name !== mainBackgroundName;
    if (selectionChanged) clearMainBackground();
    mainBackgroundName = name;
    if (!memory.windowVisible) { clearMainBackground(); return; }
    if (!preferences.dashboardContextBackground || !name) { clearMainBackground(); return; }
    // Localisation can redraw the same selection. Keep its visible image and
    // reuse an in-flight load; artwork events explicitly request revalidation.
    if (!refresh && (mainBackgroundSource || mainBackgroundPendingName === name)) return;
    const ticket = ++mainBackgroundSequence;
    mainBackgroundPendingName = name;
    try {
      const artwork = await window.DashboardLibraryModel.artwork(name);
      if (ticket !== mainBackgroundSequence || !preferences.dashboardContextBackground || document.getElementById("configList")?.value !== name) return;
      const src = artwork?.hero?.url || "";
      if (!src) { clearMainBackground(); return; }
      if (src === mainBackgroundSource) return;
      const image = new Image(); image.src = src; await image.decode();
      if (ticket !== mainBackgroundSequence || !preferences.dashboardContextBackground || document.getElementById("configList")?.value !== name) return;
      mainBackgroundSource = src; mainBackdropIndex = 1 - mainBackdropIndex;
      mainBackdrops[mainBackdropIndex].style.backgroundImage = `url(${JSON.stringify(src)})`;
      mainBackdrops[mainBackdropIndex].dataset.configName = name;
      mainBackdrops.forEach((el, i) => el.classList.toggle("is-visible", i === mainBackdropIndex));
      mainBackdrops.forEach(el => memory?.retire(el, () => ticket === mainBackgroundSequence));
    } catch (error) { if (ticket === mainBackgroundSequence) clearMainBackground(); console.warn("dashboard:main-background-failed", error); }
    finally { if (ticket === mainBackgroundSequence) mainBackgroundPendingName = ""; }
  }
  window.addEventListener("main:config-visual", event => void updateMainBackground(event.detail || ""));
  document.getElementById("configList")?.addEventListener("change", () => {
    const selected = document.getElementById("configList")?.value || "";
    if (selected === mainBackgroundName) return;
    mainBackgroundName = selected; clearMainBackground();
    if (selected) void updateMainBackground(selected);
  });
  const hints = element("footer", "dashboard-controller-hints"); hints.hidden = true; panel.append(hints);
  function updateHintInset() {
    const value = `${preferences.dashboardControllerHints ? hints.offsetHeight + 10 : 10}px`;
    if (panel.style.getPropertyValue("--dashboard-details-bottom") !== value) {
      panel.style.setProperty("--dashboard-details-bottom", value); details.updateLayout();
    }
  }
  new ResizeObserver(updateHintInset).observe(hints);
  const settings = element("details", "settings-section settings-disclosure dashboard-appearance-settings");
  settings.id = "dashboardAppearanceSection";
  const summary = element("summary", "", "Dashboard Customisation"); summary.dataset.i18n = "dashboard.ui.appearance"; settings.append(summary);
  presentation = window.DashboardPresentation.create({ panel, body, settings, text, save,
    onLayout: () => { details.updateLayout(); }, onLibraryGame: name => void preview(name, false, false, { keepFocus: true }) });
  const separator = element("hr"); separator.style.margin = "18px 0 14px";
  document.getElementById("settings-renderingSection")?.after(separator, settings);
  const density = element("div", "dashboard-appearance-density");
  const sectionLimits = element("div", "dashboard-section-limits");
  const sectionLimitsTitle = element("h5", "", text("dashboard.ui.sectionLimits", "Games per Dashboard section")); sectionLimitsTitle.dataset.i18n = "dashboard.ui.sectionLimits";
  const sectionLimitsControls = element("div", "dashboard-appearance-density");
  sectionLimits.append(sectionLimitsTitle, sectionLimitsControls); document.getElementById("settings-renderingSection")?.append(sectionLimits);
  const layout = window.DashboardGridLayout.create(panel);
  let densityToggle;
  const gameLimitRow = element("div", "settings-control dashboard-game-limit-row"), gameLimitLabel = element("label"), gameLimitMode = element("select"), gameLimitInput = element("input");
  gameLimitMode.id = "settings-dashboardGameLimitMode"; gameLimitLabel.htmlFor = gameLimitMode.id; gameLimitLabel.id = "settings-dashboardGameLimitLabel";
  gameLimitLabel.dataset.i18n = "dashboard.ui.gameLimit"; gameLimitLabel.textContent = text("dashboard.ui.gameLimit", "Games displayed");
  for (const [value, key, fallback] of [["all", "achievements.statusFilterAll", "All"], ["limited", "presetSelector.tabCustom", "Custom"]]) {
    const option = element("option", "", text(key, fallback)); option.value = value; option.dataset.i18n = key; gameLimitMode.append(option);
  }
  gameLimitInput.id = "settings-dashboardGameLimit"; gameLimitInput.type = "number"; gameLimitInput.min = "1"; gameLimitInput.max = String(Number.MAX_SAFE_INTEGER); gameLimitInput.step = "1"; gameLimitInput.value = "24";
  gameLimitInput.setAttribute("aria-labelledby", gameLimitLabel.id); gameLimitRow.append(gameLimitLabel, gameLimitMode, gameLimitInput);
  settings.querySelector(".dashboard-presentation-options").insertBefore(gameLimitRow, document.getElementById("settings-dashboardPresentationReset"));
  gameLimitMode.addEventListener("change", () => { drafts.delete("dashboardGameLimit"); void save({ dashboardGameLimit: gameLimitMode.value === "all" ? 0 : spec.normalizeGameLimit(Number(gameLimitInput.value)) || 1 }); });
  gameLimitInput.addEventListener("input", () => drafts.add("dashboardGameLimit"));
  gameLimitInput.addEventListener("change", () => { drafts.delete("dashboardGameLimit"); void save({ dashboardGameLimit: spec.normalizeGameLimit(Number(gameLimitInput.value)) || 1 }); });
  for (const [key, label, fallback] of spec.flags) {
    const row = element("div", "checkbox-control"), input = element("input"), caption = element("label", "", fallback);
    if (["dashboardPreviewAlwaysVisible", "dashboardPreviewOnSelect", "dashboardPreviewOnHover"].includes(key)) row.classList.add("dashboard-preview-selection-setting");
    input.type = "checkbox"; input.id = `settings-${key}`; caption.htmlFor = input.id; caption.dataset.i18n = `dashboard.ui.${label}`;
    row.append(input, caption); if (key === "dashboardCustomDensity") densityToggle = row; else settings.append(row); settingsControls.set(key, input);
    input.addEventListener("change", () => void save({ [key]: input.checked }));
  }
  const sectionRanges = new Map();
  for (const [key, label, fallback, value, min, max, step, unit] of [...spec.numbers, ...spec.sectionNumbers]) {
    const sectionLimit = spec.sectionNumbers.some(field => field[0] === key);
    const dimensions = ["dashboardPortraitCardWidth", "dashboardLandscapeCardWidth", "dashboardPortraitCardHeight", "dashboardLandscapeCardHeight", "dashboardCardScale"].includes(key);
    const row = element("div", sectionLimit || dimensions ? "dashboard-setting-slider" : "dashboard-appearance-number"), caption = element("label");
    const name = element("span", "", fallback); name.dataset.i18n = `dashboard.ui.${label}`;
    const input = element("input"); input.type = "number"; input.id = `settings-${key}`; input.value = value;
    input.min = min; input.max = max; input.step = step; caption.htmlFor = input.id; caption.id = input.id + "Label";
    caption.append(name, document.createTextNode(unit ? ` (${unit})` : "")); row.append(caption, input);
    if (sectionLimit || dimensions) {
      const range = element("input"); range.type = "range"; range.id = input.id + "Range"; range.min = min; range.max = dimensions ? max : Math.max(50, value); range.step = step; range.value = value;
      range.setAttribute("aria-labelledby", caption.id); input.setAttribute("aria-labelledby", caption.id); row.insertBefore(range, input); sectionRanges.set(key, range);
      range.addEventListener("input", () => { input.value = range.value; input.dispatchEvent(new Event("input", { bubbles: true })); });
      range.addEventListener("change", () => input.dispatchEvent(new Event("change", { bubbles: true })));
    }
    (sectionLimit ? sectionLimitsControls : density).append(row); settingsControls.set(key, input);
    input.addEventListener("input", () => {
      drafts.add(key);
      const range = sectionRanges.get(key);
      if (range) { const value = spec.normalize({ [key]: Number(input.value) })[key]; range.max = Math.max(50, value, Number(range.max)); range.value = value; }
    });
    input.addEventListener("change", () => {
      drafts.delete(key); const patch = { [key]: Number(input.value) };
      if (key === "dashboardCardSpacing") patch.dashboardRowSpacing = preferences.dashboardRowSpacing;
      if (key === "dashboardMinCardsPerRow" && preferences.dashboardMaxCardsPerRow > 0 && patch[key] > preferences.dashboardMaxCardsPerRow) patch.dashboardMaxCardsPerRow = patch[key];
      if (key === "dashboardMaxCardsPerRow" && patch[key] > 0 && patch[key] < preferences.dashboardMinCardsPerRow) patch.dashboardMinCardsPerRow = patch[key];
      void save(patch);
    });
  }
  window.OnScreenKeyboard?.mountSettings(settings);
  const effects = element("div", "dashboard-3d-settings"), effectToggle = element("div", "checkbox-control");
  const effectInput = element("input"); effectInput.type = "checkbox"; effectInput.id = "settings-dashboard3dEffectsCheckbox";
  const effectLabel = element("label", "", text("settings.dashboard3dEffects", "Enable 3D effects on Dashboard"));
  effectLabel.htmlFor = effectInput.id; effectLabel.dataset.i18n = "settings.dashboard3dEffects";
  const effectControls = element("div", "dashboard-3d-controls"); effectControls.id = "settings-dashboard3dControls"; effectControls.hidden = true;
  effectToggle.append(effectInput, effectLabel); effects.append(effectToggle, effectControls);
  const densityGroup = element("div", "dashboard-custom-layout"); densityGroup.append(densityToggle, density);
  const limitsHelp = element("p", "hint", text("dashboard.ui.rowLimitsHelp", "0 means automatic. The minimum adapts to the available space to keep cards readable."));
  limitsHelp.dataset.i18n = "dashboard.ui.rowLimitsHelp";
  const resetLayout = button(text("dashboard.ui.resetLayout", "Reset card layout"), () => {
    const defaults = Object.fromEntries(spec.numbers.map(([key]) => [key, spec.defaults[key]]));
    for (const key of Object.keys(defaults)) drafts.delete(key); void save(defaults);
  });
  resetLayout.id = "settings-dashboardLayoutReset"; resetLayout.dataset.i18n = "dashboard.ui.resetLayout";
  const densityExtras = element("div", "dashboard-appearance-layout-footer"); densityExtras.append(limitsHelp, resetLayout);
  densityGroup.append(densityExtras); settings.append(effects, densityGroup);
  async function save(patch) {
    const ticket = ++revision;
    for (const key of Object.keys(patch)) pending.add(key);
    preferences = spec.normalize({ ...preferences, ...patch });
    apply();
    saves = saves.then(async () => {
      await window.api.savePreferences(patch);
      const latest = await window.api.loadPreferences();
      window.__preferencesCache = { ...(window.__preferencesCache || {}), ...latest };
      if (ticket === revision) {
        pending.clear(); hydrate(latest);
      }
    }).catch(error => {
      if (ticket === revision) { pending.clear(); void window.api.loadPreferences().then(hydrate).catch(console.warn); }
      console.warn("dashboard:appearance-save-failed", error);
    });
    return saves;
  }
  let trophyThresholdSignature = "";
  function hydrate(prefs = {}) {
    const signature = JSON.stringify(window.TrophyMode.normalizeTrophyModeThresholds(prefs));
    const trophyThresholdsChanged = signature !== trophyThresholdSignature; trophyThresholdSignature = signature;
    const next = spec.normalize(prefs);
    for (const key of pending) next[key] = preferences[key];
    preferences = next; apply();
    if (trophyThresholdsChanged) details.refreshAppearance();
  }
  function apply() {
    presentation.apply(preferences);
    gameLimitRow.hidden = preferences.dashboardPresentationLayout === "classic";
    gameLimitMode.value = preferences.dashboardGameLimit > 0 ? "limited" : "all";
    gameLimitInput.hidden = preferences.dashboardGameLimit === 0;
    if (!drafts.has("dashboardGameLimit") && preferences.dashboardGameLimit > 0) gameLimitInput.value = String(preferences.dashboardGameLimit);
    for (const [key, input] of settingsControls) {
      if (input.type === "checkbox") input.checked = preferences[key];
      else if (!drafts.has(key)) {
        input.value = String(preferences[key]);
        const range = sectionRanges.get(key);
        if (range) { range.max = spec.numbers.some(field => field[0] === key) ? input.max : Math.max(50, preferences[key]); range.value = preferences[key]; }
      }
    }
    for (const key of ["dashboardPreviewAlwaysVisible", "dashboardPreviewOnSelect", "dashboardPreviewOnHover"])
      settingsControls.get(key).parentElement.hidden = !isPreviewEnabled() || key === "dashboardPreviewAlwaysVisible" && presentation.isConsole();
    for (const key of ["dashboardPreviewEnabled", "dashboardContextBackground"])
      settingsControls.get(key).parentElement.hidden = presentation.isConsole();
    const persistent = presentation.isConsole() || preferences.dashboardPreviewEnabled && preferences.dashboardPreviewAlwaysVisible;
    const sizeSignature = JSON.stringify(preferences.dashboardPreviewSize);
    if (persistent !== appliedPersistent || sizeSignature !== appliedPreviewSize) {
      appliedPersistent = persistent; appliedPreviewSize = sizeSignature; details.refreshAppearance();
    }
    if (!preferences.dashboardPreviewOnHover) { cancelFollow(); hoverCard = null; }
    density.hidden = !preferences.dashboardCustomDensity;
    densityExtras.hidden = !preferences.dashboardCustomDensity;
    densityToggle.hidden = false;
    root.setAttribute("data-dashboard-density", String(preferences.dashboardCustomDensity));
    root.removeAttribute("data-dashboard-metadata");
    root.setAttribute("data-dashboard-context-background", String(preferences.dashboardContextBackground));
    for (const [property, value] of Object.entries({
      "--dashboard-portrait-width": `${preferences.dashboardPortraitCardWidth * preferences.dashboardCardScale / 100}px`,
      "--dashboard-landscape-width": `${preferences.dashboardLandscapeCardWidth * preferences.dashboardCardScale / 100}px`,
      "--dashboard-portrait-height": preferences.dashboardPortraitCardHeight ? `${preferences.dashboardPortraitCardHeight * preferences.dashboardCardScale / 100}px` : "auto",
      "--dashboard-landscape-height": preferences.dashboardLandscapeCardHeight ? `${preferences.dashboardLandscapeCardHeight * preferences.dashboardCardScale / 100}px` : "auto",
      "--dashboard-card-spacing": `${preferences.dashboardCardSpacing}px`,
      "--dashboard-row-spacing": `${preferences.dashboardRowSpacing}px`,
      "--dashboard-card-title-lines": String(preferences.dashboardCardTitleLines),
    })) if (root.style.getPropertyValue(property) !== value) root.style.setProperty(property, value);
    panel.dataset.customCardHeight = String(preferences.dashboardCustomDensity &&
      (panel.dataset.cardLayout === "landscape" ? preferences.dashboardLandscapeCardHeight : preferences.dashboardPortraitCardHeight) > 0);
    layout.apply(preferences);
    hints.hidden = !preferences.dashboardControllerHints;
    updateHintInset();
    if (!preferences.dashboardPreviewEnabled && !presentation.isConsole() && panel.classList.contains("has-game-preview")) details.close();
    if (!preferences.dashboardPreviewEnabled) grid.querySelectorAll(".dash-preview").forEach(control => { control.hidden = true; });
    if (!preferences.dashboardContextBackground) { backgroundSequence++; backdrops.forEach(el => { el.classList.remove("is-visible"); el.style.removeProperty("background-image"); }); backgroundSource = ""; clearMainBackground(); }
    else if (!mainBackgroundSource) void updateMainBackground(document.getElementById("configList")?.value || "");
    schedule(); refreshHints(); window.DashboardViews?.refresh();
  }
  let hintSignature = "";
  function refreshHints() {
    if (!preferences.dashboardControllerHints) return;
    const ps = /dualshock|dualsense|playstation|sony/i.test(gamepadId);
    const controller = !!gamepadId;
    const pad = (xbox, playstation, xboxClass = "", psClass = "") => [[ps ? playstation : xbox, "btn " + (ps ? psClass : xboxClass)]];
    const keys = (...values) => values.map(value => [value, "kbd"]);
    const rows = [
      [controller ? pad("D-pad / LS", "D-pad / LS", "stick", "stick") : keys("↑", "↓", "←", "→"), text("shortcutsCommonMove", "Move")],
      [controller ? pad("A", "✕", "xb-a", "ps-cross") : keys("Enter"), text(detailState.open ? "dashboard.ui.activate" : preferences.dashboardPreviewEnabled && preferences.dashboardPreviewOnSelect ? "dashboard.ui.preview" : "dashboard.ui.open", detailState.open ? "Select" : preferences.dashboardPreviewEnabled && preferences.dashboardPreviewOnSelect ? "Game preview" : "Open")],
      ...(isPreviewEnabled() ? [[controller ? pad("R3", "R3", "stick", "stick") : keys("V", "Space"), text("dashboard.ui.preview", "Game preview"), "/"]] : []),
      ...(controller && !panel.classList.contains("has-game-page") && !panel.classList.contains("dashboard-narrow-details") && window.AchievementsDashboard3D?.isEnabled() ? [[
        [...pad("RT", "R2"), ...pad("LS / D-pad", "LS / D-pad", "stick", "stick")], text("dashboard.ui.rotateCard", "Rotate card"),
      ]] : []),
      [controller ? pad(text("shortcutsButtonMenu", "Menu"), text("shortcutsButtonOptions", "Options"), "xb-menu", "ps-options") : keys("P"), text("dashboard.play", "Play")],
      ...(!detailState.open || presentation.isConsole() ? [
        [controller ? pad("Y", "△", "xb-y", "ps-triangle") : keys("Shift", "F10"), text("dashboard.ui.actions", "Actions")],
      ] : []),
      [controller ? pad("X", "☐", "xb-x", "ps-square") : keys("Ctrl", "F"), text("presetSelector.find", "Find")],
      ...(window.OnScreenKeyboard?.isEnabled?.() ? [[
        controller ? pad("A", "✕", "xb-a", "ps-cross") : keys("Ctrl", "Shift", "K"),
        (controller ? text("shortcutsDashboardSearchIn", "In search:") + " " : "") + text("osk.title", "On-screen keyboard"),
      ]] : []),
      [controller ? pad("RS", "RS", "stick", "stick") : keys("PageUp", "PageDown"), text("shortcutsGlobalPageScroll", "Page scroll"), "/"],
      ...(controller ? [[pad("B", "◯", "xb-b", "ps-circle"), text("backButton", "Back")]] : []),
    ];
    const signature = JSON.stringify(rows);
    if (hintSignature === signature) return;
    hintSignature = signature;
    hints.replaceChildren(...rows.map(([tokens, label, separator = "+"]) => {
      const group = element("span", "dashboard-control-hint"), badges = element("span", controller ? "ctl " + (ps ? "ctl-ps" : "ctl-xb") : "ctl-line sub");
      tokens.forEach(([value, cls], index) => {
        if (index && (tokens.length === 2 || tokens.every(([, cls]) => cls === "kbd"))) badges.append(document.createTextNode(separator));
        const badge = element(cls === "kbd" ? "kbd" : "span", cls === "kbd" ? "" : cls, value);
        window.ControllerButtonIcons?.applyBadge(badge, { playstation: ps });
        badges.append(badge);
      });
      group.append(badges, element("span", "", label)); return group;
    }));
    updateHintInset();
  }
  document.addEventListener("dashboard-3d:changed", () => { refreshHints(); if (presentation.isConsole()) details.updateLayout(); });
  document.addEventListener("osk:enabled-changed", refreshHints);
  async function updateBackground(hero) {
    if (!memory.windowVisible || !window.__dashboardOpen) return;
    const ticket = ++backgroundSequence, src = hero?.url || "";
    if (!preferences.dashboardContextBackground || src === backgroundSource) return;
    if (!src) { backdrops.forEach(el => el.classList.remove("is-visible")); backgroundSource = ""; return; }
    const preload = new Image(); preload.src = src;
    try { await preload.decode(); } catch { return; }
    if (ticket !== backgroundSequence || !preferences.dashboardContextBackground) return;
    backgroundSource = src; backdropIndex = 1 - backdropIndex;
    backdrops[backdropIndex].style.backgroundImage = `url(${JSON.stringify(src)})`;
    backdrops.forEach((el, index) => el.classList.toggle("is-visible", index === backdropIndex));
    backdrops.forEach(el => memory?.retire(el, () => ticket === backgroundSequence));
  }
  function releaseDashboardBackgrounds() {
    backgroundSequence++; backgroundSource = "";
    backdrops.forEach(el => { el.classList.remove("is-visible"); el.style.removeProperty("background-image"); });
    presentation?.suspendArtwork();
  }
  window.addEventListener("dashboard:window-visibility", event => {
    if (!event.detail) { clearMainBackground(); releaseDashboardBackgrounds(); return; }
    void updateMainBackground(mainBackgroundName, true);
    if (window.__dashboardOpen) { presentation?.resumeArtwork(); schedule(); }
  });
  window.addEventListener("dashboard:visibility", event => {
    if (!event.detail) releaseDashboardBackgrounds();
    else { presentation?.resumeArtwork(); if (lastPreviewName) void updateBackground(artworkCache.get(lastPreviewName)?.hero); }
  });
  function canFollow(allowLibrary = false) {
    if (!memory.windowVisible) return false;
    return window.__dashboardOpen && (allowLibrary || !presentation?.isLibrary()) && !panel.classList.contains("dashboard-collections-only-home") && !panel.closest("[inert]") &&
      !document.documentElement.classList.contains("settings-open") && !window.__dashboardContextMenuOpen &&
      !window.__dashboardContextMenuIgnoreClick && !window.GameArtworkControls?.isOpen() && !window.AchievementMediaViewer?.isOpen() &&
      !panel.querySelector("#dashboardViewMode[open],#dashboardSortMenu[open],select[data-sel-open='1']");
  }
  function previewTarget(card, hover = false) {
    if (!card || !canFollow(true)) return;
    cancelFollow();
    const library = presentation.isLibrary();
    if (!library && details.isOpen()) {
      if (hover && !preferences.dashboardPreviewOnHover) return;
      if (card.dataset.name === details.current()) return;
      const follow = () => {
        followTimer = 0; hoverAnchor = null;
        if (hover && (hoverCard !== card || !preferences.dashboardPreviewOnHover)) return;
        if (card.isConnected && canFollow() && details.isOpen() && card.dataset.name !== details.current()) void details.follow(card.dataset.name, card);
      };
      if (hover) {
        hoverAnchor = pointerPosition && { ...pointerPosition };
        followTimer = setTimeout(follow, previewHoverDelay);
      } else follow();
      return;
    }
    if (!library && !preferences.dashboardContextBackground) return;
    const name = card.dataset.name, ticket = ++backgroundSequence;
    clearTimeout(backgroundTimer);
    const show = artwork => {
      if (ticket !== backgroundSequence || !canFollow(true) || presentation.isLibrary() !== library) return;
      if (library) presentation.background(artwork);
      else if (!detailState.open) void updateBackground(artwork?.hero);
    };
    if (artworkCache.has(name)) { show(artworkCache.get(name)); return; }
    const load = async () => {
      try {
        let artwork = artworkCache.get(name);
        if (!artwork) { artwork = await window.DashboardLibraryModel.artwork(name); if (artworkCache.size >= 32) artworkCache.delete(artworkCache.keys().next().value); artworkCache.set(name, artwork || {}); }
        show(artwork);
      } catch (error) { console.warn("dashboard:background-failed", error); }
    };
    // Keep deliberate hover stability; keyboard/controller selection is immediate.
    if (hover) backgroundTimer = setTimeout(load, 140);
    else void load();
  }
  async function preview(name, page = false, captures = false, options = {}) {
    cancelFollow();
    if (presentation?.isLibrary()) presentation.closeLibrary(name);
    await details.open(name, page, captures, false, options);
  }
  function ensurePersistentPreview() {
    if (presentation.isLibrary()) return;
    const consoleLayout = presentation.isConsole();
    if ((!consoleLayout && (!preferences.dashboardPreviewEnabled || !preferences.dashboardPreviewAlwaysVisible)) || !canFollow()) return;
    const available = [...(consoleLayout ? body : grid).querySelectorAll(".dash-card")].filter(card => !card.hidden && card.style.display !== "none" && (!consoleLayout || card.getClientRects().length));
    if (details.isOpen() && !panel.classList.contains("has-game-page")) {
      if (available.some(card => card.dataset.name === details.current()) || window.DashboardGameGrid?.items.some(row => row.dataset.name === details.current())) return;
      if (!available.length) { details.close({ force: true }); return; }
    }
    if (details.isOpen() && panel.classList.contains("has-game-page")) return;
    const focused = document.activeElement?.closest(".dash-card");
    const candidates = [focused, cardFor(lastPreviewName), cardFor(document.getElementById("configList")?.value),
      ...body.querySelectorAll(".dash-card.active"), ...available];
    const card = candidates.find(card => card?.isConnected && available.some(source => source.dataset.name === card.dataset.name));
    if (card) void preview(card.dataset.name, false, false, { keepFocus: true });
  }
  function previewFromShortcut() {
    if (!isPreviewEnabled() || !window.__dashboardOpen || panel.classList.contains("dashboard-collections-only-home") || panel.closest("[inert]") || document.documentElement.classList.contains("settings-open") || window.__dashboardContextMenuOpen || panel.querySelector("#dashboardViewMode[open],#dashboardSortMenu[open],select[data-sel-open='1']")) return;
    const card = window.DashboardNavigation?.focusedCard();
    if (presentation.isLibrary()) {
      presentation.closeLibrary(card?.dataset.name || "");
      if (card?.matches(".dash-card")) void preview(card.dataset.name, false, false, { keepFocus: true });
      details.focus(); return;
    }
    if (presentation.isConsole() || preferences.dashboardPreviewAlwaysVisible) {
      cancelFollow();
      const focused = document.activeElement?.closest(".dash-card");
      const target = details.isOpen() ? focused : card;
      if (target?.matches(".dash-card") && target.dataset.name !== details.current())
        void preview(target.dataset.name, false, false, { keepFocus: true, origin: target });
      details.focus();
      return;
    }
    if (detailState.open && (!card || card.dataset.name === details.current())) { details.close(); return; }
    if (card?.matches(".dash-card")) void preview(card.dataset.name);
  }
  window.addEventListener("dashboard:view-changed", () => {
    if (panel.classList.contains("dashboard-collections-only-home")) {
      cancelFollow(); presentation.closeLibrary(); details.close({ force: true });
    }
    schedule();
  });
  function schedule() {
    if (!window.__dashboardOpen) return;
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; decorate(); });
  }
  function decorate() {
    presentation.refresh();
    window.DashboardViews?.syncEmpty();
    const cards = [...grid.querySelectorAll(".dash-card")];
    for (const card of cards) {
      let control = card.querySelector(".dash-preview");
      if (isPreviewEnabled() && !control) {
        control = button("ⓘ", () => {}, "dash-preview");
        card.append(control);
      }
      if (control) {
        const hidden = !isPreviewEnabled(), label = text("dashboard.ui.preview", "Game preview");
        if (control.hidden !== hidden) control.hidden = hidden;
        if (control.title !== label) control.title = label;
        if (control.ariaLabel !== label) control.ariaLabel = label;
      }
    }
    if (presentation.isConsole()) details.syncCardControls();
    ensurePersistentPreview();
  }
  body.addEventListener("pointerdown", event => {
    const card = event.target.closest(".dash-card"); pointerFocusCard = card;
    setTimeout(() => { if (pointerFocusCard === card) pointerFocusCard = null; }, 0);
  }, true);
  body.addEventListener("focusin", event => {
    if (window.__dashboardRestoringFocus) return;
    const card = event.target.closest(".dash-card");
    if (card) window.setActiveCard?.(card.dataset.name, card);
  });
  body.addEventListener("click", event => {
    cancelFollow();
    const control = event.target.closest(".dash-preview");
    if (control) {
      event.preventDefault(); event.stopImmediatePropagation();
      void preview(control.closest(".dash-card").dataset.name);
      return;
    }
    const card = event.target.closest(".dash-card");
    if (!card || event.target.closest("button,input,select,a") || event.ctrlKey || event.metaKey || event.shiftKey ||
      !isPreviewEnabled() || !(preferences.dashboardPreviewOnSelect || preferences.dashboardPreviewAlwaysVisible) || !canFollow()) return;
    const current = details.isOpen() && details.current() === card.dataset.name;
    if (current && details.isReady()) return;
    event.preventDefault(); event.stopImmediatePropagation();
    // A repeated click while the current request is pending is not a second
    // activation of loaded details and must not select the config or restart I/O.
    if (current) return;
    card.focus({ preventScroll: true });
    void preview(card.dataset.name, false, false, { keepFocus: true, origin: card });
  }, true);
  body.addEventListener("pointerover", event => {
    const card = event.target.closest(".dash-card");
    // Opening/resizing Preview can put a different card under a stationary
    // pointer. Follow only real pointer movement, not that layout change.
    if ((!details.isOpen() || presentation.isLibrary()) && card && body.contains(card) && !card.contains(event.relatedTarget)) previewTarget(card, true);
  }, { passive: true });
  body.addEventListener("pointermove", event => {
    const moved = !pointerPosition || event.clientX !== pointerPosition.x || event.clientY !== pointerPosition.y || event.movementX || event.movementY;
    pointerPosition = { x: event.clientX, y: event.clientY };
    const card = event.target.closest(".dash-card");
    if (moved && card !== hoverCard) {
      hoverCard = card;
      if (card && (details.isOpen() || presentation.isLibrary())) previewTarget(card, true);
    } else if (moved && card && followTimer && hoverAnchor &&
      Math.hypot(event.clientX - hoverAnchor.x, event.clientY - hoverAnchor.y) > previewHoverTolerance) {
      // Crossing a card on the way to Preview is not a deliberate hover.
      // Measure from the timer's anchor so slow movement also postpones it.
      previewTarget(card, true);
    }
  }, { passive: true });
  body.addEventListener("pointerout", event => {
    const card = event.target.closest(".dash-card");
    if (card && !card.contains(event.relatedTarget)) {
      hoverCard = null; cancelFollow();
      if (presentation.isLibrary()) { clearTimeout(backgroundTimer); backgroundSequence++; }
    }
  }, { passive: true });
  body.addEventListener("focusin", event => {
    if (window.__dashboardRestoringFocus) return;
    const card = event.target.closest(".dash-card");
    if (card && card !== pointerFocusCard && body.contains(card)) previewTarget(card);
  });
  const observer = new MutationObserver(records => {
    if (records.some(record => ["data-pct", "data-unlocked", "data-total", "data-updated", "data-platform"].includes(record.attributeName) && record.oldValue !== record.target.getAttribute(record.attributeName))) window.DashboardViews?.refresh();
    // 3D tilt updates CSS variables each frame. Only display changes from
    // filtering affect the visible library; they must not trigger per-frame grid work.
    if (!records.some(record => {
      if (record.target.closest?.(".dash-preview")) return false;
      if (record.type === "attributes" && record.attributeName === "style") {
        const previousDisplay = /(?:^|;)\s*display\s*:\s*([^;]+)/i.exec(record.oldValue || "")?.[1]?.trim() || "";
        return previousDisplay !== record.target.style.display;
      }
      return true;
    })) return;
    schedule();
  });
  observer.observe(grid, { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["data-platform", "data-pct", "data-unlocked", "data-total", "data-updated", "style", "src", "class", "aria-disabled", "disabled"] });
  new MutationObserver(() => { if (window.__dashboardOpen) { schedule(); } })
    .observe(panel.parentElement, { attributes: true, attributeFilter: ["class", "aria-hidden"] });
  new MutationObserver(records => {
    if (presentation.isConsole() && records.some(record => record.attributeName === "data-card-layout")) details.updateLayout();
    schedule();
  }).observe(panel, { attributes: true, attributeFilter: ["class", "data-card-layout"] });
  document.getElementById("dashboardPlatformFilter")?.addEventListener("change", () => { schedule(); });
  document.getElementById("dashboardSearchInput")?.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { schedule(); }, 200); });
  for (const channel of ["configs:changed", "playtime:update", "playtime:last-played-updated", "achievements:file-updated"]) window.api.on(channel, payload => {
    const names = window.DashboardLibraryModel?.namesFrom(payload) || [];
    const targeted = names.length > 0;
    if (channel === "configs:changed") { if (targeted) for (const name of names) artworkCache.delete(name); else artworkCache.clear(); }
    if (channel === "configs:changed" && mainBackgroundName && (!targeted || names.includes(mainBackgroundName))) void updateMainBackground(mainBackgroundName, true);
    if (channel === "playtime:update") details.updatePlaytime(payload);
    else if (channel === "playtime:last-played-updated") details.updateLastPlayed(payload);
    else if ((channel === "configs:changed" && details.isOpen() && (!targeted || names.includes(details.current()))) || payload?.configName === details.current()) details.refresh();
    schedule();
  });
  function invalidateArtwork(payload) {
    const affected = cardName => window.DashboardLibraryModel.matchesArtwork(cardName, payload);
    for (const key of artworkCache.keys()) if (affected(key)) artworkCache.delete(key);
    return affected;
  }
  window.api.on("update-image", payload => {
    const affected = invalidateArtwork(payload);
    if (details.isOpen() && affected(details.current())) void details.refreshArtwork(payload);
    if (mainBackgroundName && affected(mainBackgroundName)) void updateMainBackground(mainBackgroundName, true);
    if (presentation.isLibrary()) previewTarget(window.DashboardNavigation?.focusedCard());
  });
  window.api.on("config:schema-ready", payload => { invalidateArtwork(payload); if (details.isOpen() && payload?.name === details.current()) details.refresh(); });
  function localize() {
    for (const [key, input] of settingsControls) {
      const label = input.parentElement.querySelector("label"), field = [...spec.flags, ...spec.numbers, ...spec.sectionNumbers].find(row => row[0] === key);
      if (label && field) (label.querySelector("span") || label).textContent = text(`dashboard.ui.${field[1]}`, field[2]);
    }
    summary.textContent = text("dashboard.ui.appearance", "Dashboard Customisation");
    presentation.localize();
    refreshHints(); details.localize(); schedule();
  }
  document.addEventListener("keydown", event => {
    if (preferences.dashboardControllerHints) { gamepadId = ""; refreshHints(); }
    const menu = document.getElementById("dashboardViewMode");
    if (window.__dashboardOpen && menu?.open && !menu.closest("[inert]") && !document.documentElement.classList.contains("settings-open") && menu.contains(event.target) && ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation();
      viewAction({ ArrowUp: "UP", ArrowDown: "DOWN", Home: "HOME", End: "END" }[event.key]); return;
    }
  }, true);
  function viewAction(action) {
    if (!window.__dashboardOpen || panel.closest("[inert]") || window.__dashboardContextMenuOpen) return false;
    return window.DashboardNavigation?.menuAction(action) || false;
  }
  window.DashboardExperience = {
    beforeConfigDeletion(names) { if (names.includes(details.current())) details.close(); },
    hydrate, localize, readPreferences: () => ({ ...preferences, ...window.DashboardViews?.cardLayouts() }), isPreviewEnabled, preview, refreshLayout: layout.refresh,
    cardLayoutsChanged(patch) { preferences = spec.normalize({ ...preferences, ...patch }); apply(); },
    handleControllerAction: action => document.activeElement?.matches('select[data-sel-open="1"]') ? false : viewAction(action) || window.DashboardNavigation?.searchAction(action) ||
      (action === "BACK" && !window.__dashboardContextMenuOpen && presentation.closeLibrary()) ||
      (action === "PREVIEW" ? (previewFromShortcut(), true) : !presentation.isLibrary() && details.action(action)),
    noteGamepad(pad) { window.DashboardNavigation?.noteInput("navigation"); const id = pad?.id || ""; if (id !== gamepadId) { gamepadId = id; refreshHints(); } },
  };
  void window.api.loadPreferences().then(hydrate).catch(console.warn);
})();
