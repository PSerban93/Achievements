"use strict";

// Presentation only: move the original controls with their listeners intact.
// Capability visibility and preference hydration remain owned by their modules.
(() => {
  const menu = document.getElementById("settingsMenu");
  const content = menu?.querySelector(".settings-tabs-content");
  const sidebar = document.getElementById("settingsTabs");
  if (!menu || !content || !sidebar || window.SettingsExperience) return;
  const byId = id => document.getElementById(id);
  const text = (key, fallback) => window.i18nUi?.getString(key, fallback) || fallback;
  const clean = value => String(value || "").replace(/\s+/g, " ").trim();
  const normalize = value => clean(value).normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  const make = (tag, className = "", key, fallback) => {
    const node = document.createElement(tag);
    node.className = className;
    if (key) { node.dataset.i18n = key; node.textContent = text(key, fallback); }
    return node;
  };
  const storageKey = "settingsNavigation:v1";
  let state = {};
  try { state = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch {}
  if (!state || typeof state !== "object" || Array.isArray(state)) state = {};
  if (state.tab === "captures") state.tab = "general";
  state.scroll = state.scroll && typeof state.scroll === "object" ? state.scroll : {};
  state.sections = state.sections && typeof state.sections === "object" ? state.sections : {};
  let persistTimer, searchTimer, highlightTimer, savedTimer, restoring = false;
  const captureSections = () => {
    for (const node of content.querySelectorAll("details.settings-disclosure[id]")) state.sections[node.id] = node.open;
  };
  const persist = () => {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      if (!menu.classList.contains("hidden")) captureSections();
      try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch {}
    }, 100);
  };
  const layout = name => byId(`${name}Tab`)?.firstElementChild;
  const move = (id, target) => { const node = byId(id); if (node && target) target.append(node); return node; };
  const rowFor = id => byId(id)?.closest(".settings-control, .checkbox-control, .settings-slider");
  const section = (id, key, fallback, target) => {
    const node = make("details", "settings-section settings-disclosure settings-options-disclosure");
    node.id = id;
    node.append(make("summary", "", key, fallback));
    if (menu.dataset.compactMode === "false") node.open = true;
    target.append(node);
    return node;
  };

  move("settings-overlayShortcutControls", layout("overlay"));
  const overlayAppearance = section("settings-overlayAppearance", "settings.navigation.overlayAppearance", "Overlay appearance", layout("overlay"));
  for (const id of ["settings-overlayScaleSlider", "settings-overlayOpacitySlider", "settings-overlayBackgroundTransparencySlider"]) {
    const row = rowFor(id); if (row) overlayAppearance.append(row);
  }
  const controller = section("settings-overlayController", "settings.navigation.overlay", "Overlay & Controls", layout("overlay"));
  for (const id of ["settings-overlayControllerSupportCheckbox", "settings-overlayControllerBackendSelect", "settings-forceGlobalOverlayShortcutsCheckbox"]) {
    const row = rowFor(id); if (row) controller.append(row);
  }
  const screenshots = byId("settings-screenshotsControls");
  const records = byId("settings-recordsControls");
  for (const [id, target] of [["settings-enableHdrScreenshotsCheckbox", screenshots], ["settings-enableHdrRecordsCheckbox", records]]) {
    const row = rowFor(id); if (row) target?.append(row);
  }
  for (const id of ["settings-steamApiControls", "settings-steamOfficialAccountControls", "settings-epicOfficialAccountControls", "settings-xboxPcControls", "settings-retroAchievementsControls", "settings-blacklistControls"]) move(id, layout("folders"));
  move("settings-schemaLanguagesControls", byId("settings-appLanguageControls"));
  const generalBehaviour = byId("settings-startupControls");
  const behaviourTitle = byId("settings-startupTitle");
  behaviourTitle.dataset.i18n = "settings.navigation.behaviour";
  behaviourTitle.textContent = text("settings.navigation.behaviour", "Application behaviour");
  const hiddenAchievementsSection = byId("settings-hiddenAchievementsTitle")?.closest(".settings-section");
  for (const id of ["settings-compactModeCheckbox", "settings-showCreateManualConfigCheckbox", "settings-showHiddenDescription"]) {
    const row = rowFor(id); if (row) generalBehaviour.append(row);
  }
  if (hiddenAchievementsSection && !hiddenAchievementsSection.querySelector("input, select, button, textarea")) hiddenAchievementsSection.remove();
  // Notification design belongs with delivery profiles; themes stay in Appearance.
  move("notificationCustomisationSection", layout("notification"));

  // Keep the original preference controls; Advanced no longer needs a page.
  const advanced = byId("advancedTab");
  for (const node of advanced?.querySelectorAll("details.settings-disclosure") || []) {
    if (!node.parentElement?.closest("details.settings-disclosure")) layout("general").append(node);
  }
  const performance = byId("settings-advancedRenderingControls");
  if (performance) {
    for (const node of [...performance.children]) if (node.tagName !== "SUMMARY") generalBehaviour.append(node);
    performance.remove();
  }
  // Preserve an expanded section from the previous three-section layout.
  for (const id of ["settings-generalBehaviour", "settings-advancedRenderingControls"]) {
    if (state.sections[id] === true) state.sections[generalBehaviour.id] = true;
    delete state.sections[id];
  }
  byId("tab-advanced")?.remove(); advanced?.remove();
  if (state.tab === "advanced") state.tab = "general";

  const dashboardTabs = window.DashboardSettingsTabs.create({root:byId("dashboardAppearanceSection"),make,text,state,persist,rowFor});
  const rendering = byId("settings-renderingSection");
  if (rendering && !rendering.querySelector("input, select, button")) rendering.hidden = true;

  // Remove orphan separators, not sections or controls. Documentation is untouched.
  for (const name of ["general", "notification", "customisation", "folders"]) {
    for (const hr of byId(`${name}Tab`).querySelectorAll("hr")) {
      if (!hr.closest("#themeCustomisationEditor, #notificationCustomisationEditor")) hr.remove();
    }
  }
  const tabs = ["general", "customisation", "notification", "overlay", "folders"];
  const labels = {
    customisation: ["settings.navigation.appearance", "Customization"],
    folders: ["settings.navigation.platforms", "Folders & Platforms"],
    overlay: ["settings.navigation.overlay", "Overlay & Controls"],
  };
  const anchor = byId("tab-backupRestore");
  for (const name of tabs) sidebar.insertBefore(byId(`tab-${name}`), anchor);
  sidebar.insertBefore(byId("tab-stats"), anchor);
  const toolsMenu = make("details", "settings-tools-menu"); toolsMenu.id = "settingsToolsMenu";
  toolsMenu.open = state.toolsExpanded === true;
  const toolsSummary = make("summary", "", "settings.navigation.tools", "Tools & Support");
  const toolsItems = make("div", "settings-tools-items");
  toolsMenu.append(toolsSummary, toolsItems); sidebar.insertBefore(toolsMenu, anchor);
  for (const id of ["tab-backupRestore", "tab-platformGuide", "tab-logs", "settingsProjectLinks"]) {
    const node = byId(id); if (node) toolsItems.append(node);
  }
  toolsMenu.addEventListener("toggle", () => { state.toolsExpanded = toolsMenu.open; persist(); });
  menu.classList.add("settings-organised");
  for (const name of tabs) {
    const panel = byId(`${name}Tab`); panel.classList.add("settings-organised-panel");
    panel.tabIndex = -1;
    layout(name)?.classList.add("settings-organised-layout");
    const header = make("header", "settings-page-header");
    const heading = make("h3"); heading.dataset.settingsPageTitle = name; header.append(heading); layout(name)?.prepend(header);
  }

  const profiles = [...byId("notificationTab").querySelectorAll(":scope > div > details[id$='NotificationControls']")];
  const picker = make("div", "settings-profile-picker settings-control");
  const pickerLabel = make("label", "", "settings.navigation.profile", "Configure notification");
  const profileSelect = make("select"); profileSelect.id = "settings-notificationProfile"; pickerLabel.htmlFor = profileSelect.id;
  const profileInfo = make("p", "settings-description settings-profile-info"); profileInfo.setAttribute("aria-live", "polite");
  for (const profile of profiles) {
    const option = make("option"); option.value = profile.id; profileSelect.append(option);
    profile.classList.add("settings-notification-profile");
  }
  picker.append(pickerLabel, profileSelect, profileInfo);
  if (profiles[0]) profiles[0].before(picker);
  function available(node, { ignoreHidden = false } = {}) {
    if (!node || node.closest('[data-platform-hidden="true"], .linux-delivery-hidden')) return false;
    if (!ignoreHidden) {
      for (let at = node; at && at !== content; at = at.parentElement) {
        if (at.hidden && !at.classList.contains("tab-content") && !at.classList.contains("dashboard-settings-page")) return false;
      }
    }
    return true;
  }
  function sidebarTarget(node) {
    return node && toolsMenu.contains(node) && !toolsMenu.open ? toolsSummary : node;
  }
  function sidebarVisible(node) {
    return available(node) && (!toolsMenu.contains(node) || toolsMenu.open || node === toolsSummary) && node.getClientRects().length > 0;
  }
  function refreshProfileInfo() {
    const current = byId(profileSelect.value); if (!current) return;
    const preset = [...current.querySelectorAll("select")].find(select => /(?:Preset|preset|Method)Dropdown$/.test(select.id) && available(select));
    const duration = current.querySelector('input[id$="DurationSlider"], #settings-durationSlider');
    const durationLabel = duration?.closest(".settings-slider")?.querySelector(".value")?.textContent;
    const values = [preset?.selectedOptions[0]?.textContent, durationLabel].map(clean).filter(Boolean);
    profileInfo.textContent = values.join(" · ");
  }
  function selectProfile(id, { open = true } = {}) {
    if (id === "settings-mainNotificationControls" && byId("settings-enableTrophyModeCheckbox")?.checked) {
      id = "settings-rareNotificationControls";
    }
    const selected = profiles.find(profile => profile.id === id && available(profile));
    if (!selected) return;
    profileSelect.value = selected.id;
    for (const profile of profiles) profile.classList.toggle("settings-profile-hidden", profile !== selected);
    if (open) selected.open = true;
    state.profile = selected.id; persist(); refreshProfileInfo();
  }
  function refreshNotificationProfiles() {
    const trophyMode = byId("settings-enableTrophyModeCheckbox")?.checked === true;
    const mainOption = [...profileSelect.options].find(option => option.value === "settings-mainNotificationControls");
    if (mainOption) mainOption.disabled = trophyMode;
    if (trophyMode && profileSelect.value === "settings-mainNotificationControls") {
      selectProfile("settings-rareNotificationControls");
    }
  }
  profileSelect.addEventListener("change", () => selectProfile(profileSelect.value));
  selectProfile(profiles.some(profile => profile.id === state.profile) ? state.profile : profiles[0]?.id);
  refreshNotificationProfiles();
  byId("settings-enableTrophyModeCheckbox")?.addEventListener("change", refreshNotificationProfiles);
  byId("notificationTab").addEventListener("change", refreshProfileInfo);
  byId("notificationTab").addEventListener("input", refreshProfileInfo);

  const searchInput = byId("settingsSearchInput");
  const results = make("section", "settings-search-results"); results.hidden = true;
  results.dataset.i18nAriaLabel = "settings.navigation.results";
  results.setAttribute("aria-label", text("settings.navigation.results", "Settings search results"));
  const resultsHeading = make("h3", "", "settings.navigation.results", "Settings search results");
  const resultList = make("div", "settings-search-results-list");
  const noResults = make("p", "settings-description", "settings.search.noResults", "No settings found.");
  results.append(resultsHeading, resultList, noResults); content.append(results);
  let searchActive = false;
  function clearSearch() {
    clearTimeout(searchTimer); searchActive = false; results.hidden = true;
    content.classList.remove("settings-results-active"); resultList.replaceChildren();
    if (searchInput) searchInput.value = "";
  }
  function titleFor(panel) {
    return clean(byId(`tab-${panel.id.replace(/Tab$/, "")}`)?.textContent);
  }
  function routeTo(target) {
    if (!target?.isConnected || !available(target)) return;
    const panel = target.closest(".tab-content"); if (!panel) return;
    const profile = target.closest(".settings-notification-profile");
    const row = target;
    byId(`tab-${panel.id.replace(/Tab$/, "")}`)?.click();
    clearSearch();
    if (profile) selectProfile(profile.id);
    dashboardTabs?.reveal(target);
    for (let node = row; node && node !== panel; node = node.parentElement) if (node.tagName === "DETAILS") node.open = true;
    requestAnimationFrame(() => {
      const control = row.matches("summary,button,input,select,textarea,a") ? row : row.querySelector("input:not([type=hidden]),select,button,textarea,summary,a");
      (control || panel).focus({ preventScroll: true });
      row.scrollIntoView?.({ block: "center", behavior: "auto" });
      menu.querySelectorAll(".settings-search-target").forEach(node => node.classList.remove("settings-search-target"));
      row.classList.add("settings-search-target"); clearTimeout(highlightTimer);
      highlightTimer = setTimeout(() => row.classList.remove("settings-search-target"), 2200);
    });
  }
  const performanceHint = byId("settings-appThemePerformanceHint");
  let performanceLink;
  if (performanceHint) {
    // A direct, translated link stays accurate when the category is renamed.
    performanceHint.dataset.i18nDynamic = "";
    performanceLink = make("button", "settings-inline-link"); performanceLink.type = "button";
    performanceLink.addEventListener("click", () => routeTo(rowFor("settings-disableHardwareAccelerationCheckbox")));
    performanceHint.replaceChildren(performanceLink);
  }
  function searchableRows() {
    const rows = [];
    for (const panel of content.querySelectorAll(":scope > .tab-content")) {
      if (!available(panel)) continue;
      const candidates = panel.querySelectorAll(".settings-control, .checkbox-control, .settings-slider, .customisation-editor-control, .dashboard-appearance-number, .dashboard-setting-slider, .dashboard-presentation-choice, .settings-section > summary, .settings-section > h4, .settings-option-group > h5");
      for (const row of candidates) {
        if (!available(row) || row === picker) continue;
        // Nested rows own their labels; do not return their large parent too.
        if (row.querySelector(".settings-control, .checkbox-control, .settings-slider, .customisation-editor-control")) continue;
        const copy = row.cloneNode(true);
        copy.querySelectorAll('select, input, textarea, [data-platform-hidden="true"], .linux-delivery-hidden, [hidden]').forEach(node => node.remove());
        const label = clean(copy.textContent); if (!label) continue;
        const sectionTitle = clean(row.closest(".settings-section")?.querySelector(":scope > summary, :scope > h4")?.textContent);
        rows.push({ row, label, path: [titleFor(panel), sectionTitle, dashboardTabs?.title(row)].filter((part, index, all) => part && all.indexOf(part) === index).join(" → ") });
      }
    }
    return rows;
  }
  function renderSearch() {
    const query = normalize(searchInput?.value); if (!query) { clearSearch(); return; }
    const words = query.split(/\s+/);
    resultList.replaceChildren();
    const matches = searchableRows().filter(item => words.every(word => normalize(`${item.label} ${item.path}`).includes(word)));
    for (const item of matches) {
      const button = make("button", "settings-search-result"); button.type = "button";
      const label = make("span", "settings-search-result-title"); label.textContent = item.label;
      const path = make("span", "settings-search-result-path"); path.textContent = item.path;
      button.append(label, path); button.addEventListener("click", () => routeTo(item.row)); resultList.append(button);
    }
    noResults.hidden = matches.length > 0;
  }
  function search(value) {
    const query = clean(value);
    if (!query) { clearSearch(); return; }
    searchInput.value = value;
    searchActive = true; results.hidden = false; content.classList.add("settings-results-active");
    clearTimeout(searchTimer); searchTimer = setTimeout(renderSearch, 100);
  }
  searchInput?.addEventListener("keydown", event => {
    if (!searchActive) return;
    if (event.key === "ArrowDown" || event.key === "Enter") {
      event.preventDefault(); event.stopPropagation(); renderSearch(); resultList.querySelector("button")?.focus();
    } else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); clearSearch(); }
  });
  function searchAction(action) {
    if(!searchActive)return false;
    const buttons=[...resultList.querySelectorAll('button')],focused=document.activeElement,index=buttons.indexOf(focused);
    if(focused===searchInput&&['DOWN','CONFIRM'].includes(action)){renderSearch();resultList.querySelector('button')?.focus();return true;}
    if(index<0||!['UP','DOWN','HOME','END'].includes(action))return false;
    if(action==='UP'&&index===0){searchInput?.focus();return true;}
    buttons[action==='HOME'?0:action==='END'?buttons.length-1:Math.max(0,Math.min(buttons.length-1,index+(action==='UP'?-1:1)))]?.focus();return true;
  }
  resultList.addEventListener("focusin",event=>{window.__settingsMode="section";event.target.scrollIntoView({block:"nearest",inline:"nearest"});});
  resultList.addEventListener("keydown",event=>{
    const buttons=[...resultList.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);
    if(index<0||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
    event.preventDefault();event.stopPropagation();
    if(event.key==='ArrowUp'&&index===0){searchInput?.focus();return;}
    buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:Math.max(0,Math.min(buttons.length-1,index+(event.key==='ArrowUp'?-1:1)))]?.focus();
  });

  const saveStatus = make("span", "settings-save-status"); saveStatus.setAttribute("role", "status");
  const saveSlot = make("div", "settings-save-slot"); saveSlot.append(saveStatus); sidebar.insertBefore(saveSlot, byId("settingsVersion"));
  let restartRequired = false;
  function saved(event) {
    if (menu.classList.contains("hidden")) return;
    restartRequired ||= event?.detail?.restartRequired === true;
    saveStatus.dataset.i18n = restartRequired ? "settings.navigation.restart" : "settings.navigation.saved";
    saveStatus.textContent = text(saveStatus.dataset.i18n, restartRequired ? "Saved · restart required" : "Saved");
    saveStatus.classList.remove("is-error"); clearTimeout(savedTimer);
    if (!restartRequired) savedTimer = setTimeout(() => { saveStatus.textContent = ""; delete saveStatus.dataset.i18n; }, 3500);
    refreshProfileInfo();
  }
  window.addEventListener("settings:saved", saved);
  window.addEventListener("settings:save-error", () => {
    if (menu.classList.contains("hidden")) return;
    clearTimeout(savedTimer); saveStatus.dataset.i18n = "settings.navigation.saveFailed";
    saveStatus.textContent = text(saveStatus.dataset.i18n, "Could not save settings"); saveStatus.classList.add("is-error");
  });

  function localize() {
    for (const [name, [key, fallback]] of Object.entries(labels)) {
      const button = byId(`tab-${name}`); button.dataset.i18n = key; button.textContent = text(key, fallback);
    }
    for (const heading of menu.querySelectorAll("[data-settings-page-title]")) heading.textContent = titleFor(byId(`${heading.dataset.settingsPageTitle}Tab`));
    for (const profile of profiles) profileSelect.querySelector(`option[value="${profile.id}"]`).textContent = clean(profile.querySelector(":scope > summary")?.textContent);
    if (performanceLink) performanceLink.textContent = `${titleFor(byId("generalTab"))} → ${clean(menu.querySelector('label[for="settings-disableHardwareAccelerationCheckbox"]')?.textContent)}`;
    refreshProfileInfo();
    if (searchActive) renderSearch();
  }
  // The existing locale maps also address tab IDs directly. Reapply navigation
  // labels after those mappings, without rewriting text on existing controls.
  window.addEventListener("i18n:applied", localize); localize();

  function activePanel() { return content.querySelector(":scope > .tab-content.active"); }
  function rememberScroll() {
    const panel = activePanel(); if (restoring || searchActive || !panel || menu.classList.contains("hidden")) return;
    state.scroll[panel.id] = { panel: panel.scrollTop, content: content.scrollTop }; persist();
  }
  content.addEventListener("scroll", rememberScroll, true);
  function restoreScroll(panel) {
    restoring = true;
    requestAnimationFrame(() => {
      const saved = state.scroll[panel?.id];
      if (panel) panel.scrollTop = Math.max(0, Number(saved?.panel) || 0);
      content.scrollTop = Math.max(0, Number(saved?.content) || 0); restoring = false;
    });
  }
  sidebar.addEventListener("click", event => {
    const button = event.target.closest(".settings-tab"); if (!button) return;
    const panel = byId(`${button.dataset.tab}Tab`); if (!panel) return;
    if (toolsMenu.contains(button)) toolsMenu.open = true;
    sidebar.querySelectorAll(".settings-tab").forEach(tab => tab.setAttribute("aria-selected", String(tab === button)));
    content.querySelectorAll(":scope > .tab-content").forEach(node => { node.hidden = node !== panel; });
    state.tab = button.dataset.tab; persist(); restoreScroll(panel); refreshProfileInfo();
  });
  sidebar.querySelectorAll(".settings-tab").forEach(tab => {
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", `${tab.dataset.tab}Tab`);
    tab.setAttribute("aria-selected", String(tab.classList.contains("active")));
  });
  content.addEventListener("toggle", event => {
    if (event.target.matches?.("details.settings-disclosure[id]") && !restoring && !menu.classList.contains("hidden")) {
      state.sections[event.target.id] = event.target.open; persist();
    }
  }, true);
  menu.addEventListener("settings-compact-mode-changed", () => { state.sections = {}; selectProfile(profileSelect.value, { open: false }); persist(); });
  function restoreSections() {
    for (const [id, open] of Object.entries(state.sections)) {
      const node = byId(id); if (node?.matches("details.settings-disclosure") && typeof open === "boolean") node.open = open;
    }
  }
  let wasOpen = !menu.classList.contains("hidden");
  const visibility = new MutationObserver(() => {
    const isOpen = !menu.classList.contains("hidden");
    if (isOpen && !wasOpen) {
      restoreSections();
      const tab = byId(`tab-${state.tab}`);
      if (tab?.classList.contains("settings-tab")) {
        const expanded = toolsMenu.open;
        tab.click();
        if (toolsMenu.contains(tab) && !expanded) toolsMenu.open = false;
        window.settingsEnterTabsMode?.();
      } else restoreScroll(activePanel());
      refreshNotificationProfiles(); refreshProfileInfo();
    } else if (!isOpen && wasOpen) { captureSections(); clearSearch(); persist(); }
    wasOpen = isOpen;
  });
  visibility.observe(menu, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("pagehide", () => {
    if (!menu.classList.contains("hidden")) captureSections();
    clearTimeout(persistTimer); try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch {}
    visibility.disconnect(); clearTimeout(searchTimer); clearTimeout(highlightTimer); clearTimeout(savedTimer);
  }, { once: true });
  window.SettingsExperience = { search, clearSearch, selectProfile, refreshNotificationProfiles, sidebarTarget, sidebarVisible, searchPanel: () => searchActive ? results : null, refresh: localize,
    handleNavigationAction: action => searchAction(action) || !searchActive && dashboardTabs?.action(action), selectDashboardGroup: id => dashboardTabs?.select(id) };
})();
