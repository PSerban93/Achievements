/* Presentation only. Progress, schemas and achievement identities stay intact. */
(() => {
  "use strict";
  window.createAchievementGroupsView = ({ container, getConfig, refilter, t, table = false, refreshButton = null, modeControl = null, onModeChange = () => {}, getLanguage = () => "english", notify = () => {} }) => {
    let configName = "", data = null, binding = 0, selection = 0, titleState = "";
    let mode = "grouped", modeRevision = 0;
    const refreshing = new Set();
    const collapsed = new Map();
    const tr = (key, fallback) => t(`achievementGroups.${key}`, fallback);
    const normalizeMode = value => value === "flat" ? "flat" : "grouped";
    function updateModeControl() {
      if (modeControl) {
        modeControl.value = mode;
        modeControl.closest(".ach-toolbar-select")?.classList.toggle("active", mode === "flat");
      }
    }
    function applyMode(value) {
      mode = normalizeMode(value);
      updateModeControl();
      onModeChange(mode);
      // Reapply normal sorting and visibility before grouping. Merely removing
      // headings would leave collapsed rows hidden and the old grouped order.
      refilter();
    }
    async function chooseMode(value) {
      const revision = ++modeRevision;
      try {
        const prefs = await window.api.updatePreferences({ achievementGroupView: normalizeMode(value) });
        if (revision === modeRevision) applyMode(prefs?.achievementGroupView);
      } catch (error) {
        updateModeControl(); onModeChange(mode);
        notify({ key: "achievementGroups.viewSaveFailed", fallback: "Could not save the achievement view." }, "#f44336");
        console.warn("achievement-groups:view-save-failed", error);
      }
    }
    modeControl?.addEventListener("change", () => { void chooseMode(modeControl.value); });
    window.api.on("overlay-preferences-updated", payload => {
      if (!Object.prototype.hasOwnProperty.call(payload || {}, "achievementGroupView")) return;
      modeRevision++;
      // Keep the main window's settings cache aligned with overlay changes.
      if (window.__preferencesCache) window.__preferencesCache.achievementGroupView = normalizeMode(payload.achievementGroupView);
      applyMode(payload.achievementGroupView);
    });
    if (window.api.loadPreferences) {
      const revision = modeRevision;
      Promise.resolve().then(() => window.api.loadPreferences()).then(prefs => {
        if (revision === modeRevision) applyMode(prefs?.achievementGroupView);
      }).catch(error => console.warn("achievement-groups:view-load-failed", error));
    }
    const messages = {
      ready: "DLC groups refreshed",
      empty: "No DLC groups are available for this game.",
      failed: "Could not refresh DLC groups. Previous data was kept.",
      rateLimited: "Exophase is temporarily limiting requests. Available group data was kept. Try again later.",
      accessDenied: "Exophase blocked access to its pages (HTTP 403). Previous data was kept. Try again later.",
    };
    const messageKey = state => state === "accessDenied" ? "exophase.accessDenied" : `achievementGroups.${state}`;
    function notifyResult() {
      try {
        notify({ key: messageKey(titleState), fallback: messages[titleState] },
          ["failed", "accessDenied"].includes(titleState) ? "#f44336" : ["empty", "rateLimited"].includes(titleState) ? "#ff9800" : "#4CAF50");
      } catch {}
    }
    function groupTitle(group) {
      const localized = (values, fallback) => values && typeof values === "object"
        ? values[getLanguage()] || values.english || fallback : fallback;
      const name = localized(group.titles, group.title);
      const set = group.showSetTitle && localized(group.setTitles, group.setTitle);
      return set && set !== name ? `${set} — ${name}` : name;
    }
    function labelButton() {
      if (!refreshButton) return;
      const busy = refreshing.has(configName);
      const failed = ["failed", "rateLimited", "accessDenied"].includes(titleState);
      const key = busy ? "loading" : failed ? "failedShort" : "refresh";
      const fallback = busy ? "Loading DLC groups…" : failed ? "DLC refresh failed — retry" : "Refresh DLC groups";
      const label = refreshButton.querySelector("[data-achievement-groups-label]") || refreshButton;
      label.textContent = tr(key, fallback);
      label.setAttribute("data-i18n", `achievementGroups.${key}`);
      if (label !== refreshButton) refreshButton.removeAttribute("data-i18n");
      refreshButton.setAttribute("data-i18n-aria-label", `achievementGroups.${key}`);
      refreshButton.setAttribute("aria-label", label.textContent);
      refreshButton.setAttribute("aria-busy", String(busy));
      refreshButton.disabled = busy;
      refreshButton.title = messages[titleState] ? t(messageKey(titleState), messages[titleState]) : "";
      if (messages[titleState]) refreshButton.setAttribute("data-i18n-title", messageKey(titleState));
      else refreshButton.removeAttribute("data-i18n-title");
    }
    function setData(name, metadata, supported = false) {
      if (configName !== name) { titleState = ""; selection++; }
      configName = name; data = metadata; binding++;
      if (refreshButton) refreshButton.hidden = !supported;
      labelButton();
    }
    function apply() {
      if (!container) return;
      const focus = document.activeElement;
      const positions = [];
      for (let element = container.parentElement; element; element = element.parentElement) {
        positions.push([element, element.scrollTop, element.scrollLeft]);
      }
      const focusedGroup = focus?.closest?.(".achievement-group-heading")?.dataset.groupKey;
      container.querySelectorAll(".achievement-group-heading").forEach(element => element.remove());
      const displayGroups = data?.groups || [];
      if (mode === "flat" || configName !== getConfig() || !displayGroups.length) return;
      const rows = [...container.querySelectorAll("[data-achievement-name]")];
      if (!rows.length) return;
      const rowsByName = new Map(rows.map(row => [row.dataset.achievementName, row]));
      const memberships = new Map();
      for (const group of displayGroups) for (const name of group.achievementIds) memberships.set(name, group.key);
      const groups = [
        { key: "pinned", title: tr("pinned", "Pinned"), type: "pinned" },
        { key: "ungrouped", type: "ungrouped" },
        ...displayGroups,
      ];
      const buckets = new Map(groups.map(group => [group.key, []]));
      for (const row of rows) {
        const key = row.dataset.pinned === "1" ? "pinned" : memberships.get(row.dataset.achievementName) || "ungrouped";
        buckets.get(key)?.push(row);
      }
      const fragment = document.createDocumentFragment();
      for (const group of groups) {
        const members = buckets.get(group.key) || [];
        if (!members.length) continue;
        if (group.type === "ungrouped") {
          fragment.append(...members);
          continue;
        }
        const visible = members.filter(row => row.style.display !== "none");
        // A navigation target (from a notification) must remain reachable.
        const target = members.some(row => row.matches(".achievement-row-navigation-target, .notification-navigation-target"));
        const key = `${configName}\0${group.key}`;
        if (target) collapsed.delete(key);
        const closed = collapsed.get(key) === true;
        const heading = document.createElement(table ? "tr" : "li");
        heading.className = "achievement-group-heading"; heading.dataset.groupKey = group.key;
        heading.hidden = !visible.length;
        const button = document.createElement("button");
        button.type = "button"; button.className = "achievement-group-toggle";
        button.setAttribute("aria-expanded", String(!closed));
        const arrow = document.createElement("span"); arrow.className = "achievement-group-arrow";
        arrow.setAttribute("aria-hidden", "true"); arrow.textContent = closed ? "▸" : "▾";
        const title = document.createElement("span"); title.className = "achievement-group-title";
        title.textContent = groupTitle(group);
        const count = document.createElement("span"); count.className = "achievement-group-count";
        // A pinned or filtered-out achievement is still required by its set.
        // Missing rows count as locked rather than implying a completed group.
        const counted = (group.type === "pinned" ? members : [...new Set(group.achievementIds)].map(name => rowsByName.get(name)))
          .filter(row => row?.dataset.syntheticPlatinum !== "1");
        const unlocked = counted.filter(row => row?.dataset.sortUnlocked === "1").length;
        count.textContent = `${unlocked}/${counted.length}`;
        button.append(arrow, title);
        const status = table ? document.createElement("span") : button;
        let badgeSlot;
        if (table) {
          status.className = "achievement-group-status";
          badgeSlot = document.createElement("span");
          badgeSlot.className = "achievement-group-badge-slot";
          badgeSlot.setAttribute("aria-hidden", "true");
          status.append(badgeSlot);
        }
        if (table && group.type !== "pinned" && counted.length > 0 && unlocked === counted.length) {
          const badge = document.createElement("img");
          badge.className = "achievement-group-completion-badge";
          badge.src = new URL("./assets/Steam_DLC_Set.gif", document.baseURI).href;
          badge.alt = "";
          badge.setAttribute("aria-hidden", "true");
          badge.draggable = false;
          badgeSlot.append(badge);
        }
        status.append(count);
        if (table) button.append(status);
        button.addEventListener("click", () => {
          if (collapsed.size > 1000) collapsed.clear();
          collapsed.set(key, !closed); refilter();
          [...container.querySelectorAll(".achievement-group-heading")]
            .find(element => element.dataset.groupKey === group.key)?.querySelector("button")?.focus({ preventScroll: true });
        });
        if (table) { const cell = document.createElement("td"); cell.colSpan = 4; cell.append(button); heading.append(cell); }
        else heading.append(button);
        fragment.append(heading);
        for (const row of members) { if (closed) row.style.display = "none"; fragment.append(row); }
      }
      container.append(fragment);
      const restore = focusedGroup
        ? [...container.querySelectorAll(".achievement-group-heading")].find(element => element.dataset.groupKey === focusedGroup)?.querySelector("button")
        : container.contains(focus) ? focus : null;
      if (restore?.getClientRects().length) restore.focus({ preventScroll: true });
      for (const [element, top, left] of positions) { element.scrollTop = top; element.scrollLeft = left; }
    }
    async function update() {
      const name = configName, version = binding;
      try {
        const result = await window.api.readAchievementGroups(name);
        if (name !== getConfig() || version !== binding) return;
        setData(name, result.data, result.supported); refilter();
      } catch {}
    }
    function reveal(name) {
      const row = [...container.querySelectorAll("[data-achievement-name]")].find(element => element.dataset.achievementName === name);
      if (!row) return;
      const key = row.dataset.pinned === "1" ? "pinned"
        : data?.groups?.find(group => group.achievementIds.includes(name))?.key || "ungrouped";
      if (collapsed.delete(`${configName}\0${key}`)) refilter();
    }
    window.api.on("achievement-groups:updated", payload => {
      if (payload?.configName === configName && configName === getConfig()) void update();
    });
    window.api.on("achievement-enrichment:status", payload => {
      if (payload?.kind !== "groups" || typeof payload.configName !== "string") return;
      if (payload.state === "loading") refreshing.add(payload.configName);
      else refreshing.delete(payload.configName);
      if (payload.configName !== configName || configName !== getConfig()) return;
      if (payload.state === "loading") titleState = "";
      else {
        const result = payload.result;
        titleState = result?.code === "access-denied" ? "accessDenied" : result?.code === "rate-limited" ? "rateLimited"
          : result?.success ? result.groups ? "ready" : "empty" : "failed";
      }
      labelButton();
    });
    window.addEventListener("i18n:applied", () => { labelButton(); updateModeControl(); refilter(); });
    refreshButton?.addEventListener("click", async () => {
      if (refreshing.has(configName) || !configName || configName !== getConfig()) return;
      const name = configName, selected = selection;
      const stillSelected = () => name === configName && name === getConfig() && selected === selection;
      refreshing.add(name); titleState = ""; labelButton();
      try {
        const result = await window.api.refreshAchievementGroups(name);
        if (!stillSelected()) return;
        if (result?.success && result.data) { setData(name, result.data, true); refilter(); }
        else await update();
        if (!stillSelected()) return;
        titleState = result?.code === "access-denied" ? "accessDenied" : result?.code === "rate-limited" ? "rateLimited" : result?.success
          ? data?.groups?.some(group => group.achievementIds?.length) ? "ready" : "empty"
          : "failed";
        notifyResult();
      } catch {
        if (stillSelected()) { titleState = "failed"; notifyResult(); }
      }
      finally { refreshing.delete(name); labelButton(); }
    });
    return { setData, apply, reveal, getMode: () => mode, chooseMode };
  };
})();
