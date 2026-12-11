/* Renderer navigation only: visual focus, never native activation or key injection. */
(() => {
  "use strict";
  window.createOverlayControllerNavigation = ({ api, list, top, actions, getConfig, t }) => {
    let active = false, visible = false, config = "", baseKey = "", column = 0, baseIndex = 0;
    let scopeKey = "base", scopeIndex = 0, highlighted = null, frame = null, opening = 0;
    const hint = document.createElement("div");
    hint.className = "overlay-controller-hint";
    hint.hidden = true;
    top.append(hint);
    const labels = { navigate: "D-pad", select: "A / ×", menu: "X / □", back: "B / ○", move: "LS", scroll: "RS" };
    const icons = { navigate: ["dpad"], select: ["xb-a", "ps-cross"], menu: ["xb-x", "ps-square"],
      back: ["xb-b", "ps-circle"], move: ["stick-left"], scroll: ["stick-right"] };
    function paintHint() {
      const text = String(t("overlay.controllerHint", "{navigate} Navigate · {select} Select · {menu} Menu · {back} Back · {move} Move · {scroll} Scroll"));
      hint.replaceChildren(...text.split(" · ").map(command => {
        const item = document.createElement("span"); item.className = "overlay-controller-hint-item";
        for (const part of command.split(/(\{(?:navigate|select|menu|back|move|scroll)\})/)) {
          const key = part.slice(1, -1);
          if (!Object.hasOwn(labels, key)) item.append(document.createTextNode(part));
          else if (window.ControllerButtonIcons) {
            const group = document.createElement("span"); group.className = "overlay-controller-buttons";
            icons[key].forEach((icon, index) => {
              if (index) group.append(document.createTextNode("/"));
              const badge = document.createElement("span"); badge.className = "btn";
              badge.dataset.controllerIcon = icon; badge.textContent = labels[key].split(" / ")[index];
              window.ControllerButtonIcons.applyBadge(badge); group.append(badge);
            });
            item.append(group);
          } else { const badge = document.createElement("kbd"); badge.textContent = labels[key]; item.append(badge); }
        }
        return item;
      }));
    }
    const shown = element => !!element && !element.hidden && element.getClientRects().length > 0;
    const buttons = element => [...(element?.querySelectorAll("button") || [])].filter(button => shown(button) && !button.disabled);
    function groups() {
      const result = [];
      const controls = buttons(document.getElementById("overlayFilters")).filter(button => button.classList.contains("overlay-filter-trigger"));
      if (controls.length) result.push({ key: "filters", items: controls });
      for (const row of list.children) {
        if (!shown(row)) continue;
        if (row.matches(".achievement-group-heading")) result.push({ key: `group:${row.dataset.groupKey}`, items: buttons(row) });
        else if (row.matches(".achievement-item[data-achievement-name]")) result.push({ key: `row:${row.dataset.achievementName}`, items: [row, ...buttons(row)] });
      }
      return result;
    }
    function scope() {
      for (const id of ["overlayAchievementDialog", "overlayAchievementMenu"]) {
        const element = document.getElementById(id);
        if (shown(element)) return { key: id, element, items: buttons(element) };
      }
      const element = [...document.querySelectorAll(".overlay-filter-menu")].find(shown);
      if (element) return { key: element.id, element, items: buttons(element) };
      return { key: "base" };
    }
    function reveal(element, currentScope) {
      if (!element) return;
      const container = currentScope.key === "base" ? list.closest(".overlay-container") :
        currentScope.element?.querySelector(".overlay-action-panel") || currentScope.element;
      if (!container || !container.contains(element)) return;
      const bounds = container.getBoundingClientRect(), target = element.getBoundingClientRect();
      if (target.top < bounds.top) container.scrollTop -= bounds.top - target.top;
      else if (target.bottom > bounds.bottom) container.scrollTop += target.bottom - bounds.bottom;
    }
    function paint(element, currentScope, scroll = false) {
      if (highlighted !== element) highlighted?.classList.remove("overlay-controller-focus");
      highlighted = element || null;
      highlighted?.classList.add("overlay-controller-focus");
      if (scroll) reveal(highlighted, currentScope);
    }
    function refresh(scroll = false) {
      const currentConfig = String(getConfig() || "");
      if (currentConfig !== config) {
        config = currentConfig; baseKey = ""; column = 0; baseIndex = 0; scopeKey = "base"; opening++; openingPending = false;
      }
      if (!active || !visible || !actions.isAvailable()) { paint(null, { key: "base" }); return; }
      actions.pruneSelection();
      const currentScope = scope();
      if (currentScope.key !== "base") {
        if (scopeKey !== currentScope.key) {
          scopeIndex = Math.max(0, currentScope.items.findIndex(item => item.getAttribute("aria-checked") === "true"));
        }
        scopeKey = currentScope.key;
        scopeIndex = Math.max(0, Math.min(scopeIndex, currentScope.items.length - 1));
        paint(currentScope.items[scopeIndex], currentScope, scroll);
        return;
      }
      scopeKey = "base";
      const rows = groups();
      let index = rows.findIndex(group => group.key === baseKey);
      if (index < 0) index = baseKey ? Math.min(baseIndex, rows.length - 1) : Math.max(0, rows.findIndex(group => group.key.startsWith("row:")));
      const group = rows[index];
      if (!group) { paint(null, currentScope); return; }
      baseIndex = index; baseKey = group.key; column = Math.min(column, group.items.length - 1);
      paint(group.items[column], currentScope, scroll);
    }
    function closeFilters() {
      for (const menu of document.querySelectorAll(".overlay-filter-menu")) {
        menu.hidden = true;
        document.querySelector(`[aria-controls="${menu.id}"]`)?.setAttribute("aria-expanded", "false");
      }
    }
    function handle({ action, direction } = {}) {
      if (!active || !visible || !actions.isAvailable()) return;
      refresh();
      const currentScope = scope();
      if (action === "back") {
        opening++;
        if (currentScope.key.startsWith("overlayAchievement") || openingPending) actions.cancel();
        else if (currentScope.key !== "base") closeFilters();
        else actions.clearSelection();
        openingPending = false; refresh(); return;
      }
      if (action === "page") {
        if (currentScope.key !== "base" || !["up", "down"].includes(direction)) return;
        const container = list.closest(".overlay-container");
        container?.scrollBy({ top: (direction === "up" ? -1 : 1) * Math.max(120, container.clientHeight * 0.85), behavior: "auto" });
        return;
      }
      if (action === "navigate" && ["up", "down", "left", "right"].includes(direction)) {
        if (openingPending) { opening++; openingPending = false; actions.cancel(); }
        if (currentScope.key !== "base") {
          if (!currentScope.items.length) return;
          const delta = ["up", "left"].includes(direction) ? -1 : 1;
          scopeIndex = (scopeIndex + delta + currentScope.items.length) % currentScope.items.length;
        } else {
          const rows = groups();
          if (["up", "down"].includes(direction)) {
            baseIndex = Math.max(0, Math.min(rows.length - 1, baseIndex + (direction === "up" ? -1 : 1)));
            baseKey = rows[baseIndex]?.key || ""; column = 0;
          } else column = Math.max(0, Math.min((rows[baseIndex]?.items.length || 1) - 1, column + (direction === "left" ? -1 : 1)));
        }
        refresh(true); return;
      }
      if (action === "activate") {
        if (openingPending) return;
        if (highlighted?.matches("button")) highlighted.click();
        else if (highlighted?.matches(".achievement-item")) actions.toggleSelection(highlighted);
        refresh(); return;
      }
      if (action === "context" && currentScope.key === "base") {
        const row = highlighted?.closest(".achievement-item[data-achievement-name]");
        if (!row || openingPending) return;
        const ticket = ++opening; openingPending = true;
        Promise.resolve(actions.openForController(row)).finally(() => {
          if (opening !== ticket) return;
          openingPending = false; refresh(true);
        }).catch(error => console.error("Overlay controller menu failed:", error));
      }
    }
    let openingPending = false;
    const observer = new MutationObserver(() => {
      if (!active || frame !== null) return;
      frame = requestAnimationFrame(() => { frame = null; refresh(true); });
    });
    for (const element of [list, document.getElementById("overlayFilters"), document.getElementById("overlayAchievementMenu"), document.getElementById("overlayAchievementDialog")]) {
      if (element) observer.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style", "data-pinned"] });
    }
    function setActive(value) {
      const next = value === true;
      if (next !== active) { opening++; openingPending = false; }
      active = next;
      actions.setControllerActive(active && visible);
      hint.hidden = !active || !visible;
      if (active) paintHint();
      if (!active) { closeFilters(); if (frame !== null) cancelAnimationFrame(frame); frame = null; }
      refresh(active);
    }
    api.on("overlay-controller-runtime-state", state => setActive(state?.controlModeActive === true));
    api.on("overlay:controller-navigation", handle);
    api.on("overlay:set-visible", payload => {
      visible = !!(payload && typeof payload === "object" ? payload.visible : payload);
      setActive(visible && active);
    });
    window.addEventListener("pagehide", () => { setActive(false); observer.disconnect(); });
    return { handle, refresh, setActive, refreshHint: paintHint };
  };
})();
