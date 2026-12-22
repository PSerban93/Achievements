"use strict";

(() => {
  const FAVORITES_KEY = "presetSelectorFavorites";
  const methods = new Set(["native windows", "game bar notifications", "linux automatic", "steam decky", "system notifications"]);
  const t = (key, fallback) => window.i18nUi?.getString(key, fallback) || fallback;
  const normalize = value => String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  const element = (tag, className, text) => {
    const node = document.createElement(tag); node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
    const shape = document.createElementNS(svg.namespaceURI, "path");
    shape.setAttribute("d", {
      star: "m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3L12 17.4l-5.6 3 1.1-6.3L3 9.6l6.2-.9Z",
      search: "M21 21l-5-5m2-6a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z",
      check: "m5 12 4 4L19 6",
      trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
    }[name]);
    svg.append(shape); return svg;
  }
  const handles = node => node instanceof HTMLSelectElement && (node.id === "appThemeSelect" || node.id === "presetDropdown" || /PresetDropdown$/i.test(node.id));
  const isTheme = select => select?.id === "appThemeSelect";
  let deletable = new Set(), deleting = false, catalogueRevision = 0;
  let owner = null, panel = null, search = null, tabs = null, list = null, status = null, heading = null, hint = null;
  let selectedTab = "all", tabChoices = [];
  let rows = [], active = -1, observer = null, layoutObserver = null, favoriteReady = false, loading = null;
  let favorites = new Set(), persisted = new Set(), saveQueue = Promise.resolve(), revision = 0, lastError = false;
  const cleanFavorites = value => new Set((Array.isArray(value) ? value : []).filter(key => typeof key === "string" && /^(native|san):.+/s.test(key) && key.length <= 2048).slice(0, 1000));
  const cacheFavorites = () => {
    window.__preferencesCache = { ...(window.__preferencesCache || {}), [FAVORITES_KEY]: [...favorites] };
  };
  async function loadFavorites() {
    if (favoriteReady) return true;
    if (!loading) loading = (async () => {
      try {
        const prefs = await window.api.loadPreferences();
        favorites = cleanFavorites(prefs?.[FAVORITES_KEY]); persisted = new Set(favorites);
        favoriteReady = true; lastError = false; cacheFavorites(); return true;
      } catch {
        lastError = true;
        return false;
      } finally {
        loading = null; render();
        // Loading favorites can move the selected row to the start of All.
        // Reveal it again instead of retaining the pre-hydration scroll offset.
        rows[active]?.node.scrollIntoView({ block: "nearest" });
      }
    })();
    return loading;
  }
  function entries(select) {
    if (isTheme(select)) {
      const themes = window.__appThemeRegistryPayload?.themes || [];
      return [...select.options].filter(option => !option.disabled && !option.hidden).map(option => ({
        value: option.value, id: option.value, kind: "theme", key: "", label: option.label || option.textContent,
        category: themes.find(theme => theme.id === option.value)?.canDelete ? "custom" : "included",
      }));
    }
    const sanSelect = /sanPresetDropdown$/i.test(select.id);
    const progress = select.id === "settings-progressPresetDropdown";
    const catalogue = document.getElementById("presetDropdown");
    const result = [], seen = new Set(), platform = window.platformApi?.platform;
    for (const option of select.options) {
      const group = option.closest("optgroup");
      if (option.disabled || option.hidden || option.dataset.platformHidden === "true" || group?.disabled || group?.hidden) continue;
      const san = sanSelect || progress && option.value.startsWith("san:");
      const raw = progress && /^(native|san):/.test(option.value) ? option.value.slice(option.value.indexOf(":") + 1) : option.value;
      const method = !san && methods.has(raw.trim().toLowerCase());
      if (method && platform && ((["native windows", "game bar notifications"].includes(raw.toLowerCase()) && platform !== "win32") ||
          (!["native windows", "game bar notifications"].includes(raw.toLowerCase()) && platform !== "linux"))) continue;
      const key = raw ? `${san ? "san" : "native"}:${raw}` : "";
      if (seen.has(key)) continue; seen.add(key);
      const sourceGroup = san ? null : [...catalogue?.options || []].find(item => item.value === raw)?.closest("optgroup");
      const custom = [group, sourceGroup].some(node => node?.dataset?.i18nLabel === "userPresetsGroupLabel" || node?.label === t("userPresetsGroupLabel", "Users Presets"));
      result.push({ value: option.value, id: raw, kind: san ? "san" : "native", key, label: option.label || option.textContent || raw,
        category: !raw ? "default" : san ? "san" : method ? "methods" : custom ? "custom" : "included" });
    }
    return result;
  }
  const editingSearch = () => !!panel && window.OnScreenKeyboard?.isEditing(search) === true;
  function position() {
    if (!panel || !owner) return;
    const rect = owner.getBoundingClientRect();
    // Active Settings tabs can retain [hidden] while CSS displays them. Use
    // actual layout visibility rather than treating the attribute as decisive.
    const visibility = getComputedStyle(owner).visibility;
    if (!owner.isConnected || !rect.width || !rect.height || visibility === "hidden" || visibility === "collapse") { close(false); return; }
    const width = Math.min(Math.max(rect.width, 430), window.innerWidth - 24);
    const below = window.innerHeight - rect.bottom - 16, above = rect.top - 16;
    const upwards = below < 250 && above > below;
    const height = Math.min(520, Math.max(100, upwards ? above : below));
    panel.style.fontSize = getComputedStyle(owner).fontSize;
    panel.style.fontFamily = getComputedStyle(owner).fontFamily;
    panel.style.width = `${width}px`; panel.style.maxHeight = `${height}px`;
    panel.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
    panel.style.top = `${upwards ? Math.max(12, rect.top - panel.getBoundingClientRect().height - 7) : rect.bottom + 7}px`;
  }
  function highlight(index, focus = false, favorite = false) {
    active = rows.length ? Math.max(0, Math.min(rows.length - 1, index)) : -1;
    rows.forEach((row, i) => row.node.classList.toggle("is-active", i === active));
    const row = rows[active];
    if (focus && row) {
      (favorite && row.star && !row.star.disabled ? row.star : row.choose).focus({ preventScroll: true });
      row.node.scrollIntoView({ block: "nearest" });
    }
  }
  function renderHint() {
    if (!hint) return;
    hint.replaceChildren();
    for (const [label, key, buttons] of [
      [t("presetSelector.favorites", "Favorites"), "F", [["ps-triangle", "Triangle"], ["xb-y", "Y"]]],
      [t("presetSelector.find", "Find"), "Ctrl + F", [["ps-square", "Square"], ["xb-x", "X"]]],
      [t("shortcutsCommonSelect", "Select"), "Enter", [["ps-cross", "Cross"], ["xb-a", "A"]]],
    ]) {
      const action = element("span", "preset-picker-hint-action");
      const caption = label.replace(/^./u, first => first.toLocaleUpperCase());
      action.append(element("span", "preset-picker-hint-label", `${caption}:`), element("kbd", "", key));
      for (const [name, button] of buttons) {
        const badge = element("span", `btn ${name}`, button);
        window.ControllerButtonIcons?.applyBadge(badge); action.append(badge);
      }
      hint.append(action);
    }
  }
  function chooseTab(id, focus = false) {
    selectedTab = id; search.value = ""; active = -1; list.scrollTop = 0;
    render();
    if (focus) [...tabs.children].find(button => button.dataset.presetTab === selectedTab)?.focus({ preventScroll: true });
  }
  function selectedTabButton() { return [...tabs?.children || []].find(button => button.dataset.presetTab === selectedTab); }
  function render() {
    if (!panel || !owner) return;
    if (owner.disabled) { close(false); return; }
    const previous = rows[active]?.entry.value ?? owner.value;
    const focused = list.contains(document.activeElement), onStar = document.activeElement?.classList.contains("preset-picker-star");
    const onDelete = document.activeElement?.classList.contains("preset-picker-delete");
    const focusedTab = tabs.contains(document.activeElement);
    heading.textContent = owner.labels?.[0]?.textContent.trim().replace(/:\s*$/, "") || t("label.settings-presetDropdown", "Achievement Presets");
    search.placeholder = isTheme(owner) ? t("customisationAssets.searchThemes", "Search themes…") : t("presetSelector.search", "Search presets…"); search.setAttribute("aria-label", search.placeholder);
    const terms = normalize(search.value).split(/\s+/).filter(Boolean);
    const inventory = entries(owner);
    tabChoices = [
      ["all", t("achievements.statusFilterAll", "All")], ["favorites", t("presetSelector.favorites", "Favorites")],
      ["included", t("presetSelector.tabIncluded", "Included")], ["custom", t("presetSelector.tabCustom", "Custom")],
      ["san", "SAN"], ["methods", t("presetSelector.tabMethods", "Methods")],
    ].filter(([id]) => !(isTheme(owner) && id === "favorites") && (["all", "favorites"].includes(id) || inventory.some(entry => entry.category === id) &&
      (id !== "san" || inventory.some(entry => entry.category !== "san" && entry.category !== "default"))));
    if (terms.length || !tabChoices.some(([id]) => id === selectedTab)) selectedTab = "all";
    const tabFragment = document.createDocumentFragment();
    for (const [id, label] of tabChoices) {
      const button = element("button", "preset-picker-tab", label); button.type = "button"; button.dataset.presetTab = id;
      button.id = `presetPickerTab-${id}`; button.setAttribute("role", "tab"); button.setAttribute("aria-controls", list.id);
      button.setAttribute("aria-selected", String(id === selectedTab)); button.tabIndex = id === selectedTab ? 0 : -1;
      button.addEventListener("click", () => chooseTab(id, true)); tabFragment.append(button);
    }
    tabs.replaceChildren(tabFragment); list.setAttribute("aria-labelledby", `presetPickerTab-${selectedTab}`);
    const available = inventory.filter(entry => {
      const matchesSearch = terms.every(term => normalize(`${entry.label} ${entry.value}`).includes(term));
      const matchesTab = selectedTab === "all" || (selectedTab === "favorites" ? favorites.has(entry.key) : entry.category === selectedTab);
      return matchesSearch && matchesTab;
    });
    if (selectedTab === "all") available.sort((a, b) => Number(favorites.has(b.key)) - Number(favorites.has(a.key)));
    const fragment = document.createDocumentFragment(), items = element("div", "preset-picker-items"); items.setAttribute("role", "list"); rows = [];
    for (const entry of available) {
      const node = element("div", "preset-picker-row"), choose = element("button", "preset-picker-choice");
      node.setAttribute("role", "listitem"); choose.type = "button"; choose.title = entry.label;
      const selected = entry.value === owner.value;
      choose.setAttribute("aria-pressed", String(selected)); node.classList.toggle("is-selected", selected);
      choose.append(element("span", "preset-picker-name", entry.label), icon("check"));
      const index = rows.length;
      choose.addEventListener("click", () => commit(entry.value));
      choose.addEventListener("focus", () => highlight(index));
      node.append(choose);
      let star = null, remove = null;
      if (entry.key) {
        const saved = favorites.has(entry.key); star = element("button", "preset-picker-star"); star.type = "button";
        star.disabled = !favoriteReady; star.setAttribute("aria-pressed", String(saved)); star.classList.toggle("is-favorite", saved);
        const label = t(saved ? "presetSelector.removeFavorite" : "presetSelector.addFavorite", saved ? "Remove from favorites" : "Add to favorites");
        star.title = label; star.setAttribute("aria-label", `${label}: ${entry.label}`); star.append(icon("star"));
        star.addEventListener("click", event => { event.stopPropagation(); void toggleFavorite(entry.key); });
        star.addEventListener("focus", () => highlight(index)); node.append(star);
      }
      if (deletable.has(`${entry.kind}:${entry.id}`)) {
        remove = element("button", "preset-picker-delete"); remove.type = "button";
        const label = t("customisationAssets.delete", "Delete");
        remove.title = label; remove.setAttribute("aria-label", `${label}: ${entry.label}`); remove.append(icon("trash"));
        remove.addEventListener("focus", () => highlight(index));
        remove.addEventListener("click", event => { event.stopPropagation(); void deleteEntry(entry); }); node.append(remove);
      }
      node.addEventListener("pointerenter", () => {
        if (!list.contains(document.activeElement)) highlight(index);
      });
      rows.push({ entry, node, choose, star, remove }); items.append(node);
    }
    fragment.append(items);
    list.replaceChildren(fragment);
    status.textContent = lastError ? t("presetSelector.saveFailed", "Favorites could not be saved. Please try again.") : (!rows.length ? isTheme(owner) ? t("customisationAssets.noThemes", "No matching themes.") : t("presetSelector.noResults", "No matching presets.") : "");
    status.hidden = !status.textContent;
    highlight(Math.max(0, rows.findIndex(row => row.entry.value === previous)), focused, onStar);
    if (focused && onDelete && rows[active]?.remove) rows[active].remove.focus({ preventScroll: true });
    if (focusedTab || focused && !rows.length) selectedTabButton()?.focus({ preventScroll: true });
    renderHint();
    if (isTheme(owner)) hint.firstElementChild?.remove();
    hint.classList.toggle("is-theme", isTheme(owner)); position();
  }
  async function deleteEntry(entry = rows[active]?.entry) {
    if (!entry || deleting || !deletable.has(`${entry.kind}:${entry.id}`)) return;
    const select = owner, query = search.value;
    deleting = true; close();
    try {
      if (!await window.CustomisationAssetsUI?.confirm(entry.label)) return;
      await saveQueue;
      const result = await window.api.deleteCustomisationAsset({ kind: entry.kind, id: entry.id });
      if (!result?.ok) {
        const busy = result?.code === "IN_USE";
        window.showNotification?.(t(busy ? "customisationAssets.inUse" : "customisationAssets.deleteFailed",
          busy ? "Close the preview or wait for the notification to finish, then try again." : "Could not delete the item. Please try again."), "#ff5555");
        return;
      }
      if (entry.key) { favorites.delete(entry.key); persisted.delete(entry.key); ++revision; cacheFavorites(); }
      await window.CustomisationAssetsUI?.refresh(entry.kind);
    } catch {
      window.showNotification?.(t("customisationAssets.deleteFailed", "Could not delete the item. Please try again."), "#ff5555");
    } finally {
      deleting = false;
      if (select?.isConnected && !select.closest(".hidden")) open(select, query);
    }
  }
  async function toggleFavorite(key = rows[active]?.entry.key) {
    if (!key || !await loadFavorites()) return;
    if (favorites.has(key)) favorites.delete(key); else favorites.add(key);
    const next = [...favorites], current = ++revision; cacheFavorites(); lastError = false; render();
    saveQueue = saveQueue.then(async () => {
      try {
        await window.api.savePreferences({ [FAVORITES_KEY]: next });
        persisted = new Set(next);
      } catch {
        if (current === revision) {
          favorites = new Set(persisted); cacheFavorites();
          lastError = true;
          window.showNotification?.(t("presetSelector.saveFailed", "Favorites could not be saved. Please try again."), "#ff5555"); render();
        }
      }
    });
    await saveQueue;
  }
  function close(restoreFocus = true) {
    if (!panel) return;
    const select = owner, focusedInside = panel.contains(document.activeElement);
    observer?.disconnect(); observer = null;
    layoutObserver?.disconnect(); layoutObserver = null;
    panel.remove(); owner = panel = search = tabs = list = status = heading = hint = null; rows = []; active = -1; tabChoices = [];
    select.setAttribute("aria-expanded", "false"); select.removeAttribute("aria-controls");
    window.removeEventListener("resize", position); document.removeEventListener("scroll", position, true);
    window.visualViewport?.removeEventListener("resize", position);
    if (restoreFocus && focusedInside && select.isConnected) select.focus({ preventScroll: true });
  }
  function commit(value = rows[active]?.entry.value) {
    if (!panel || value === undefined) return;
    if (!entries(owner).some(entry => entry.value === value)) { render(); return; }
    const select = owner, previous = select.value; close(); select.value = value;
    if (select.value !== previous) select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function open(select, query = "") {
    if (!handles(select) || select.disabled) return false;
    if (owner === select) return true;
    close(false); window.ConfigListSearch?.close(false); owner = select; selectedTab = "all"; deletable = new Set();
    const requestRevision = ++catalogueRevision;
    panel = element("div", "preset-picker"); panel.id = "presetPickerPopup";
    panel.setAttribute("role", "dialog"); panel.setAttribute("aria-labelledby", "presetPickerTitle");
    const header = element("div", "preset-picker-header"); heading = element("div", "preset-picker-title"); heading.id = "presetPickerTitle";
    header.append(heading);
    const field = element("div", "preset-picker-search"); search = element("input", ""); search.type = "search";
    search.id = "presetPickerSearch"; search.autocomplete = "off"; search.spellcheck = false; search.value = query;
    field.append(icon("search"), search); search.addEventListener("input", event => { if (!event.isComposing) render(); }); search.addEventListener("compositionend", render);
    tabs = element("div", "preset-picker-tabs"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-labelledby", heading.id);
    list = element("div", "preset-picker-list"); status = element("div", "preset-picker-status"); status.setAttribute("role", "status");
    list.id = "presetPickerResults"; list.setAttribute("role", "tabpanel");
    hint = element("div", "preset-picker-hint"); panel.append(header, field, tabs, list, status, hint); document.body.append(panel);
    select.setAttribute("aria-haspopup", "dialog"); select.setAttribute("aria-expanded", "true"); select.setAttribute("aria-controls", panel.id);
    render();
    if (!panel) return false;
    search.focus({ preventScroll: true }); highlight(active, false);
    rows[active]?.node.scrollIntoView({ block: "nearest" });
    observer = new MutationObserver(render); observer.observe(select, { childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ["value", "label", "disabled", "hidden", "selected", "data-platform-hidden"] });
    if (typeof ResizeObserver === "function") {
      layoutObserver = new ResizeObserver(position);
      layoutObserver.observe(document.documentElement); layoutObserver.observe(select);
    }
    window.addEventListener("resize", position); document.addEventListener("scroll", position, true);
    window.visualViewport?.addEventListener("resize", position);
    void loadFavorites();
    if (isTheme(select)) void window.CustomisationAssetsUI?.refresh("theme").catch(() => {});
    void window.api?.listDeletableCustomisationAssets?.().then(assets => {
      if (owner !== select || requestRevision !== catalogueRevision) return;
      deletable = new Set((Array.isArray(assets) ? assets : []).map(asset => `${asset.kind}:${asset.id}`)); render();
    }).catch(() => {});
    return true;
  }
  function action(name) {
    if (!panel) return false;
    const onTab = tabs.contains(document.activeElement), onSearch = document.activeElement === search;
    if (onTab && ["LEFT", "RIGHT", "HOME", "END"].includes(name)) {
      let index = tabChoices.findIndex(([id]) => id === selectedTab);
      index = name === "HOME" ? 0 : name === "END" ? tabChoices.length - 1 : (index + (name === "RIGHT" ? 1 : -1) + tabChoices.length) % tabChoices.length;
      chooseTab(tabChoices[index][0], true);
    } else if (onTab && name === "UP") search.focus();
    else if (onTab && ["DOWN", "CONFIRM"].includes(name)) highlight(0, true);
    else if ((onSearch && name === "DOWN") || (name === "UP" && active === 0 && list.contains(document.activeElement))) selectedTabButton()?.focus({ preventScroll: true });
    else if (name === "UP" || name === "DOWN") highlight(active + (name === "DOWN" ? 1 : -1), true);
    else if (name === "HOME" || name === "END") highlight(name === "HOME" ? 0 : rows.length - 1, true);
    else if (name === "LEFT" || name === "RIGHT") {
      const row = rows[active];
      if (row) {
        const controls = [row.choose, row.star, row.remove].filter(button => button && !button.disabled);
        const index = Math.max(0, controls.indexOf(document.activeElement));
        controls[Math.max(0, Math.min(controls.length - 1, index + (name === "RIGHT" ? 1 : -1)))]?.focus({ preventScroll: true });
      }
    }
    else if (name === "CONFIRM") {
      if (onSearch && window.OnScreenKeyboard?.open(search)) return true;
      if (document.activeElement === rows[active]?.remove) void deleteEntry();
      else if (document.activeElement === rows[active]?.star) void toggleFavorite(); else commit();
    } else if (name === "BACK") close();
    else if (name === "OPTIONS" && !onTab && !isTheme(owner)) void toggleFavorite();
    else if (name === "SEARCH") { search.focus(); search.select(); }
    return true;
  }
  window.addEventListener("keydown", event => {
    if (event.isComposing || event.ctrlKey && event.key.toLowerCase() !== "f" || event.metaKey || event.altKey && event.key !== "ArrowDown") return;
    if (panel) {
      if (window.OnScreenKeyboard?.isOpen()) return;
      const typing = event.target === search;
      const mapping = { ArrowUp: "UP", ArrowDown: "DOWN", Enter: "CONFIRM", Escape: "BACK" };
      let name = mapping[event.key];
      if (!typing) {
        name ||= { ArrowLeft: "LEFT", ArrowRight: "RIGHT", Home: "HOME", End: "END", Backspace: "BACK", " ": "CONFIRM" }[event.key];
        if (event.key.toLowerCase() === "f") name = "OPTIONS";
      }
      if (event.ctrlKey && event.key.toLowerCase() === "f") { event.preventDefault(); event.stopImmediatePropagation(); action("SEARCH"); return; }
      if (name) { event.preventDefault(); event.stopImmediatePropagation(); action(name); }
      else if (!typing && event.key.length === 1 && !event.ctrlKey && !event.altKey) {
        event.preventDefault(); event.stopImmediatePropagation(); search.focus(); search.value += event.key; render();
      } else event.stopImmediatePropagation();
    } else if (handles(event.target) && (["Enter", " ", "F4"].includes(event.key) || event.altKey && event.key === "ArrowDown")) {
      event.preventDefault(); event.stopImmediatePropagation(); open(event.target);
    }
  }, true);
  document.addEventListener("pointerdown", event => {
    if (event.button !== 0 || editingSearch()) return;
    if (handles(event.target) && !event.target.disabled) {
      event.preventDefault(); event.stopPropagation();
      if (owner === event.target) close(); else open(event.target);
    } else if (panel && !panel.contains(event.target)) close(false);
  }, true);
  document.addEventListener("change", event => { if (event.target === owner) close(false); });
  document.addEventListener("focusin", event => { if (!editingSearch() && panel && event.target !== owner && !panel.contains(event.target)) close(false); });
  window.addEventListener("blur", () => { if (!editingSearch()) close(false); });
  window.addEventListener("i18n:applied", render);
  window.addEventListener("notification-customisation:settings-closed", () => close(false));
  window.api?.on?.("zoom-factor-changed", () => {
    if (panel) requestAnimationFrame(() => requestAnimationFrame(position));
  });
  window.addEventListener("pagehide", () => close(false));
  window.PresetSelector = { open, close, handles, action, isOpen: () => !!panel,
    preferences: () => favoriteReady ? { [FAVORITES_KEY]: [...favorites] } : {},
    scroll(delta) { if (!panel) return false; list.scrollTop += delta; return true; } };
})();
