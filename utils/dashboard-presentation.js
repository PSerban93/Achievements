"use strict";

// Presentation only: cards, game details, launch handlers and filters stay owned
// by the existing Dashboard components.
window.DashboardPresentation = {
  create({ panel, body, settings, text, save, onLayout, onLibraryGame }) {
    const spec = window.DashboardExperienceSettings;
    const stage = document.createElement("section"); stage.className = "dashboard-console-stage"; stage.hidden = true;
    body.prepend(stage);
    const library = document.createElement("div"); library.className = "dashboard-console-library"; library.dataset.scrollContainer = "1";
    const libraryPositions = new Map();
    function arrangeLibrary(consoleLayout) {
      if (consoleLayout) {
        for (const [child, anchor] of libraryPositions) if (!child.isConnected) { anchor.remove(); libraryPositions.delete(child); }
        if (!library.isConnected) body.append(library);
        for (const child of [...body.children]) {
          if (child === stage || child === library) continue;
          const anchor = document.createComment("dashboard-library-position");
          child.before(anchor); libraryPositions.set(child, anchor); library.append(child);
        }
      } else {
        for (const [child, anchor] of libraryPositions) {
          if (child.parentElement === library) anchor.replaceWith(child); else anchor.remove();
        }
        libraryPositions.clear(); library.remove();
      }
    }
    const backdrop = document.createElement("div"), backdropImages = [document.createElement("img"), document.createElement("img")];
    backdrop.className = "dashboard-console-backdrop"; backdrop.hidden = true; backdrop.setAttribute("aria-hidden", "true");
    for (const image of backdropImages) image.alt = "";
    backdrop.append(...backdropImages); panel.prepend(backdrop);
    let artworkSource = "", artworkRevision = 0, artworkIndex = 1, selectedArtwork = null, libraryArtwork = null, animatedName = "", detailAnimation = null;
    let artworkDirection = 0, artworkAnimation = null;
    const cardStructures = new WeakMap();
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    function stopArtworkMotion() { artworkAnimation?.cancel(); artworkAnimation = null; }
    reducedMotion.addEventListener("change", () => { if (reducedMotion.matches) stopArtworkMotion(); });
    async function setArtwork(artwork) {
      if (!window.DashboardImageResidency.windowVisible || !window.__dashboardOpen) return;
      const source = artwork?.hero?.url || "";
      if (source === artworkSource) return;
      artworkSource = source; const ticket = ++artworkRevision;
      const direction = artworkDirection;
      const clearArtwork = () => { stopArtworkMotion(); backdrop.classList.remove("is-visible"); for (const image of backdropImages) { image.classList.remove("is-visible"); image.removeAttribute("src"); } };
      if (!source) { clearArtwork(); artworkIndex = 1; return; }
      const nextIndex = 1 - artworkIndex, backdropImage = backdropImages[nextIndex];
      backdropImage.src = source;
      try { await backdropImage.decode(); } catch {
        if (ticket === artworkRevision) { artworkSource = ""; clearArtwork(); }
        return;
      }
      if (ticket !== artworkRevision) return;
      // Separate layers keep the outgoing artwork visible while the next file decodes.
      stopArtworkMotion();
      artworkIndex = nextIndex;
      backdrop.classList.add("is-visible");
      backdropImages.forEach((image, index) => image.classList.toggle("is-visible", index === nextIndex));
      backdropImages.forEach(image => window.DashboardImageResidency?.retire(image, () => ticket === artworkRevision));
      if (direction && current !== "classic" && !libraryMode && preferences.dashboardPresentationOptions[current]?.animations && !reducedMotion.matches) {
        artworkAnimation = backdropImage.animate([{ translate: `${direction * 3}% 0` }, { translate: "0% 0" }],
          { duration: 420, easing: "cubic-bezier(.16,1,.3,1)" });
        artworkAnimation.id = "dashboard-artwork-enter";
      }
    }
    const group = document.createElement("div"); group.className = "dashboard-presentation-settings";
    const make = (tag, cls) => { const el = document.createElement(tag); if (cls) el.className = cls; return el; };
    const label = (key, fallback) => { const el = make("span"); el.dataset.i18n = "dashboard.layout." + key; el.textContent = text(el.dataset.i18n, fallback); return el; };
    const row = make("label", "dashboard-presentation-choice"); row.append(label("label", "Dashboard layout"));
    const select = make("select"); select.id = "settings-dashboardPresentationLayout";
    for (const [value, key, fallback] of [["classic", "classic", "Classic"], ["ps5", "ps5", "PS5"]]) {
      const option = make("option"); option.value = value; option.dataset.i18n = "dashboard.layout." + key; option.textContent = text(option.dataset.i18n, fallback); select.append(option);
    }
    row.append(select); group.append(row);
    const positionGroup = make("div", "dashboard-ps5-position"); positionGroup.hidden = true;
    const positionRow = make("div", "checkbox-control"), cinematic = make("input"); cinematic.type = "checkbox"; cinematic.id = "settings-dashboardPresentationCinematic";
    const positionLabel = make("label"); positionLabel.htmlFor = cinematic.id; positionLabel.append(label("cinematicPosition", "Cinematic positioning"));
    const positionHelp = make("p", "hint"); positionHelp.id = "settings-dashboardPresentationPositionHelp";
    positionHelp.append(label("positionHelp", "Cinematic places the game details above the game row. Home places the game row above the details."));
    cinematic.setAttribute("aria-describedby", positionHelp.id);
    positionRow.append(cinematic, positionLabel); positionGroup.append(positionRow, positionHelp); group.append(positionGroup);
    const ps5CardsRow = make("div", "checkbox-control"), ps5Cards = make("input"); ps5Cards.type = "checkbox"; ps5Cards.id = "settings-dashboardPS5Cards";
    const ps5CardsLabel = make("label"); ps5CardsLabel.htmlFor = ps5Cards.id; ps5CardsLabel.append(label("ps5Cards", "PS5 Cards"));
    const ps5CardsHelp = make("p", "hint"); ps5CardsHelp.id = ps5Cards.id + "Help";
    ps5CardsHelp.append(label("ps5CardsHelp", "Use square covers for portrait view in Home and Cinematic. Disable for full portrait covers."));
    ps5Cards.setAttribute("aria-describedby", ps5CardsHelp.id); ps5CardsRow.append(ps5Cards, ps5CardsLabel); positionGroup.append(ps5CardsRow, ps5CardsHelp);
    const separateRow = make("div", "checkbox-control"), separateLibrary = make("input"); separateLibrary.type = "checkbox"; separateLibrary.id = "settings-dashboardSeparateLibraryCardLayout";
    const separateLabel = make("label"); separateLabel.htmlFor = separateLibrary.id; separateLabel.append(label("separateLibraryCards", "Separate card layout in Game Library"));
    const separateHelp = make("p", "hint"); separateHelp.id = separateLibrary.id + "Help"; separateHelp.append(label("separateLibraryCardsHelp", "Game Library remembers its own portrait or landscape view. Use the card layout button inside the library to change it."));
    separateLibrary.setAttribute("aria-describedby", separateHelp.id); separateRow.append(separateLibrary, separateLabel); positionGroup.append(separateRow, separateHelp);
    const illustration = make("div", "dashboard-layout-illustration"); illustration.setAttribute("aria-hidden", "true");
    illustration.innerHTML = '<div class="layout-sketch-toolbar"></div><div class="layout-sketch-rail"><i></i><i></i><i></i><i></i><i></i></div><div class="layout-sketch-hero"><i></i><i></i></div>';
    const description = make("p", "hint dashboard-layout-description");
    const options = make("div", "dashboard-presentation-options"); options.hidden = true;
    const controls = new Map(), ranges = new Map(), drafts = new Set();
    for (const [key, title, min, max, step] of [["cardWidth", "Card width", 120, 520, 1], ["landscapeWidth", "Landscape card width (0 = Auto)", 0, 800, 1],
      ["cardHeight", "Card height (0 = Auto)", 0, 700, 1], ["cardScale", "Card size (%)", 50, 150, 1], ["detailsScale", "Details size (%)", 70, 140, 1], ["spacing", "Card spacing", 8, 40, 1],
      ["detailsTop", "Details vertical position", 0, 100, 1], ["backgroundOpacity", "Background intensity (%)", 20, 100, 1], ["selectedScale", "Selected card size (%)", 100, 112, 1]]) {
      const row = make("div", "dashboard-setting-slider"); const control = make("input"); control.type = "number";
      control.id = "settings-dashboardPresentation-" + key; control.min = min; control.max = max; control.step = step;
      const caption = make("label"); caption.id = control.id + "Label"; caption.htmlFor = control.id; caption.append(label(key, title));
      if (["cardWidth", "landscapeWidth", "cardHeight", "spacing"].includes(key)) caption.append(document.createTextNode(" (px)"));
      if (key === "detailsTop") caption.append(document.createTextNode(" (%)"));
      const range = make("input"); range.type = "range"; range.id = control.id + "Range"; range.min = min; range.max = max; range.step = step;
      if (key === "detailsTop") for (const target of [caption, control, range]) { target.dataset.i18nTitle = "dashboard.layout.detailsPositionHelp"; target.title = text("dashboard.layout.detailsPositionHelp", "Move the game details vertically. Lower values move them up; higher values move them down."); }
      range.setAttribute("aria-labelledby", caption.id); control.setAttribute("aria-labelledby", caption.id);
      row.append(caption, range, control); options.append(row); controls.set(key, control); ranges.set(key, range);
      range.addEventListener("input", () => { control.value = range.value; control.dispatchEvent(new Event("input", { bubbles: true })); });
      range.addEventListener("change", () => control.dispatchEvent(new Event("change", { bubbles: true })));
      control.addEventListener("input", () => {
        drafts.add(key); range.value = control.value;
        if (key === "detailsTop" && control.value !== "" && Number.isFinite(control.valueAsNumber)) {
          panel.style.setProperty("--console-details-position", String(Math.max(0, Math.min(100, control.valueAsNumber)))); onLayout();
        }
      });
      control.addEventListener("change", () => { drafts.delete(key); patchOptions({ [key]: Number(control.value) }); });
    }
    const animationRow = make("div", "checkbox-control"), animation = make("input"); animation.type = "checkbox"; animation.id = "settings-dashboardPresentation-animations";
    const animationLabel = make("label"); animationLabel.htmlFor = animation.id; animationLabel.append(label("animations", "Layout transitions"));
    animationRow.append(animation, animationLabel); options.append(animationRow); controls.set("animations", animation);
    animation.addEventListener("change", () => patchOptions({ animations: animation.checked }));
    function resetButton(id, title, fallback, keys) {
      const reset = make("button"); reset.type = "button"; reset.id = id; reset.append(label(title, fallback));
      reset.addEventListener("click", () => { if (current === "classic") return; for (const key of keys) drafts.delete(key); patchOptions(Object.fromEntries(keys.map(key => [key, spec.presentationDefaults[current][key]]))); });
      return reset;
    }
    options.append(resetButton("settings-dashboardPresentationReset", "resetCards", "Reset PS5 cards", ["cardWidth", "landscapeWidth", "cardHeight", "cardScale", "spacing", "selectedScale"]),
      resetButton("settings-dashboardPresentationDetailsReset", "resetDetails", "Reset details and background", ["detailsTop", "detailsScale", "backgroundOpacity"]),
      resetButton("settings-dashboardPresentationEffectsReset", "resetEffects", "Reset layout transitions", ["animations"]));
    group.append(illustration, description, options); settings.append(group);
    let current = "classic", preferences = spec.normalize(), signature = "", restoreFrame = 0, selectedName = "", libraryMode = false, libraryActive = false, railScrollLeft = 0, railScrollTop = 0;
    const grid = document.getElementById("dashboardGrid"), libraryCard = document.createElement("button");
    libraryCard.id = "dashboardGameLibraryCard"; libraryCard.className = "dashboard-library-card"; libraryCard.type = "button";
    const libraryIcon = document.createElement("i"), libraryLabel = document.createElement("span"); libraryIcon.setAttribute("aria-hidden", "true");
    const libraryImage = document.createElement("img"); libraryImage.className = "dashboard-library-icon";
    libraryImage.src = "assets/icons/game-library.webp"; libraryImage.alt = ""; libraryImage.setAttribute("aria-hidden", "true");
    libraryCard.append(libraryImage, libraryIcon, libraryLabel);
    function libraryCaption() {
      const caption = libraryMode ? text("backButton", "Back") : text("dashboard.ui.gameLibrary", "Game Library");
      const icon = "fa-solid fa-arrow-left";
      if (libraryLabel.textContent !== caption) libraryLabel.textContent = caption;
      libraryLabel.dataset.i18n = libraryMode ? "backButton" : "dashboard.ui.gameLibrary";
      if (libraryIcon.className !== icon) libraryIcon.className = icon;
      if (libraryImage.hidden !== libraryMode) libraryImage.hidden = libraryMode;
      if (libraryIcon.hidden !== !libraryMode) libraryIcon.hidden = !libraryMode;
      if (libraryCard.getAttribute("aria-label") !== caption) libraryCard.setAttribute("aria-label", caption);
      if (libraryCard.getAttribute("aria-pressed") !== String(libraryMode)) libraryCard.setAttribute("aria-pressed", String(libraryMode));
      if (libraryCard.title !== caption) libraryCard.title = caption;
    }
    function setLibrary(open, gameName = "") {
      if (current === "classic" || libraryMode === open) return false;
      if (open) { railScrollLeft = grid.scrollLeft; railScrollTop = body.scrollTop; }
      libraryMode = open; panel.classList.toggle("dashboard-library-grid", open);
      stage.inert = open;
      libraryArtwork = open ? selectedArtwork : null;
      void setArtwork(open ? libraryArtwork : selectedArtwork);
      const filterOptions = { preserveScroll: false, preserveFocus: true, deferWhileScrolling: false };
      if (open) {
        window.DashboardViews?.library(true);
        window.DashboardViews?.refresh(filterOptions);
      }
      else {
        window.DashboardViews?.library(false);
        // Choosing a game is an explicit new selection. Back alone restores
        // the saved category without changing it or its collection membership.
        if (gameName && window.DashboardViews?.get()[0] !== "configs") document.querySelector('#dashboardViewOptions [data-view="all"]')?.click();
        window.DashboardViews?.reveal(gameName, filterOptions);
      }
      refresh(); onLayout();
      if (open) { body.scrollTop = 0; grid.scrollLeft = 0; window.DashboardNavigation?.focus(libraryCard, { scroll: false }); }
      else {
        body.scrollTop = railScrollTop;
        grid.scrollLeft = railScrollLeft;
        const target = gameName ? [...grid.querySelectorAll(".dash-card")].find(card => card.dataset.name === gameName) : libraryCard;
        window.DashboardNavigation?.focus(target || libraryCard);
      }
      return true;
    }
    libraryCard.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); setLibrary(!libraryMode); });
    libraryCard.addEventListener("contextmenu", event => event.preventDefault());
    function syncLibrarySelection(event) {
      if (event.type === "focusin" && window.__dashboardRestoringFocus) return;
      if (event.type === "pointermove" && window.DashboardNavigation?.getInputMode() !== "mouse") return;
      const target = event.target.closest(".dashboard-library-card,.dash-card");
      if (!target || !grid.contains(target)) return;
      if (event.type === "pointermove") window.DashboardNavigation?.rememberPointerCard(target);
      const next = target === libraryCard;
      if (next === libraryActive) return;
      libraryActive = next;
      if (next) window.setActiveCard?.("");
      refresh();
    }
    body.addEventListener("pointermove", syncLibrarySelection, true);
    body.addEventListener("focusin", syncLibrarySelection, true);
    window.addEventListener("i18n:applied", libraryCaption);
    body.addEventListener("click", event => {
      if (!libraryMode || event.ctrlKey || event.metaKey || event.shiftKey || event.target.closest("button,input,select,a")) return;
      const card = event.target.closest(".dash-card"); if (!card || !grid.contains(card)) return;
      event.preventDefault(); event.stopImmediatePropagation(); setLibrary(false, card.dataset.name); onLibraryGame?.(card.dataset.name);
    }, true);
    const positions = new Map();
    const rails = () => [...body.querySelectorAll("#dashboardGrid,.dashboard-shelf-row,.dashboard-collection-cards")];
    const railKey = rail => rail.id || rail.closest("[data-section]")?.dataset.section || rail.className;
    function patchOptions(patch) {
      if (current === "classic") return;
      void save({ dashboardPresentationOptions: { ...preferences.dashboardPresentationOptions,
        [current]: { ...preferences.dashboardPresentationOptions[current], ...patch } } });
    }
    select.addEventListener("change", () => void save({ dashboardPresentationLayout: select.value === "ps5" ? "ps5-" + preferences.dashboardPS5Position : "classic" }));
    cinematic.addEventListener("change", () => void save({ dashboardPS5Position: cinematic.checked ? "cinematic" : "home", dashboardPresentationLayout: cinematic.checked ? "ps5-cinematic" : "ps5-home" }));
    ps5Cards.addEventListener("change", () => void save({ dashboardPS5Cards: ps5Cards.checked }));
    separateLibrary.addEventListener("change", () => void save({ dashboardSeparateLibraryCardLayout: separateLibrary.checked, dashboardLibraryCardLayout: preferences.dashboardLibraryCardLayout }));
    function remember() { positions.set(current, { top: body.scrollTop, libraryTop: library.scrollTop, rails: new Map(rails().map(rail => [railKey(rail), rail.scrollLeft])) }); }
    function refresh() {
      const consoleLayout = current !== "classic";
      arrangeLibrary(consoleLayout && !libraryMode);
      if (consoleLayout) { if (grid.firstElementChild !== libraryCard) grid.prepend(libraryCard); }
      else libraryCard.remove();
      libraryCaption();
      const collectionsHome = panel.classList.contains("dashboard-collections-only-home");
      const visibleCards = !collectionsHome && [...body.querySelectorAll(".dash-card")].some(card => !card.hidden && card.style.display !== "none" && card.getClientRects().length);
      const hideStage = !consoleLayout || !visibleCards || libraryMode || panel.classList.contains("has-game-page");
      const hideBackdrop = !consoleLayout || !visibleCards;
      if (stage.hidden !== hideStage) stage.hidden = hideStage;
      if (backdrop.hidden !== hideBackdrop) backdrop.hidden = hideBackdrop;
      panel.classList.toggle("dashboard-console-basic", consoleLayout && !preferences.dashboardPreviewEnabled);
      const consoleCards = consoleLayout && !libraryMode;
      const activeCard = [...grid.querySelectorAll(".dash-card.active")].find(card => !card.hidden && card.style.display !== "none");
      const highlightedName = activeCard?.dataset.name || selectedName;
      panel.classList.toggle("dashboard-library-card-active", consoleCards && libraryActive);
      libraryCard.classList.toggle("dashboard-presented", consoleCards && libraryActive);
      for (const card of body.querySelectorAll(".dash-card.dashboard-presented")) {
        if (!consoleCards || libraryActive || card.dataset.name !== highlightedName) card.classList.remove("dashboard-presented");
      }
      if (consoleCards && !libraryActive && highlightedName) {
        for (const card of grid.querySelectorAll(`.dash-card[data-name="${CSS.escape(highlightedName)}"]`)) {
          if (!card.classList.contains("dashboard-presented")) card.classList.add("dashboard-presented");
        }
      }
      const structure = `${consoleLayout}:${consoleCards}`;
      for (const card of body.querySelectorAll(".dash-card")) {
        if (cardStructures.get(card) === structure) continue;
        const indicator = card.querySelector(".dash-select-indicator"), indicatorHost = consoleCards ? card : card.querySelector(".dash-title");
        if (indicator && indicatorHost && indicator.parentElement !== indicatorHost) indicatorHost.append(indicator);
        if (consoleLayout && !card.hasAttribute("aria-label")) {
          card.setAttribute("aria-label", card.querySelector(".dash-title-text")?.textContent || card.dataset.name || ""); card.dataset.presentationLabel = "true";
        } else if (!consoleLayout && card.dataset.presentationLabel) { card.removeAttribute("aria-label"); delete card.dataset.presentationLabel; }
        cardStructures.set(card, structure);
      }
    }
    new MutationObserver(() => { if (current !== "classic") arrangeLibrary(!libraryMode); }).observe(body, { childList: true });
    function apply(next) {
      const changed = current !== next.dashboardPresentationLayout;
      const focus = document.activeElement?.closest(".dash-card")?.dataset.name;
      if (changed) {
        remember(); drafts.clear(); const wasLibrary = libraryMode;
        libraryMode = false; libraryActive = false; stage.inert = false; panel.classList.remove("dashboard-library-grid");
        if (wasLibrary) window.DashboardViews?.library(false);
      }
      preferences = next; current = next.dashboardPresentationLayout; select.value = current === "classic" ? "classic" : "ps5";
      positionGroup.hidden = current === "classic"; cinematic.checked = next.dashboardPS5Position === "cinematic";
      ps5Cards.checked = next.dashboardPS5Cards;
      separateLibrary.checked = next.dashboardSeparateLibraryCardLayout;
      if (current === "classic" || !next.dashboardPresentationOptions[current]?.animations) { detailAnimation?.cancel(); stopArtworkMotion(); }
      void setArtwork(current === "classic" ? null : libraryMode ? libraryArtwork : selectedArtwork);
      panel.dataset.presentationLayout = current; illustration.dataset.layout = current; options.hidden = current === "classic";
      panel.dataset.ps5Cards = String(next.dashboardPS5Cards);
      window.DashboardViews?.syncCardLayout(next);
      const descriptions = {
        classic: ["classicDescription", "Game grid with optional side preview."],
        "ps5-home": ["homeDescription", "A horizontal game row above the selected game's background, information and actions."],
        "ps5-cinematic": ["cinematicDescription", "A large game background and actions above a horizontal cover row."],
      };
      const [key, fallback] = descriptions[current]; description.dataset.i18n = "dashboard.layout." + key; description.textContent = text(description.dataset.i18n, fallback);
      description.hidden = current !== "classic";
      const values = next.dashboardPresentationOptions[current];
      if (values) {
        for (const [key, control] of controls) {
          if (control.type === "checkbox") control.checked = values[key];
          else if (!drafts.has(key)) { control.value = String(values[key]); if (ranges.has(key)) ranges.get(key).value = String(values[key]); }
        }
        panel.style.setProperty("--console-card-width", values.cardWidth + "px"); panel.style.setProperty("--console-card-gap", values.spacing + "px");
        panel.style.setProperty("--console-landscape-width", String(values.landscapeWidth));
        panel.style.setProperty("--console-card-scale", String(values.cardScale / 100));
        panel.style.setProperty("--console-card-height", String(values.cardHeight));
        panel.style.setProperty("--console-details-scale", String(values.detailsScale / 100));
        if (!drafts.has("detailsTop")) panel.style.setProperty("--console-details-position", String(values.detailsTop));
        panel.style.setProperty("--console-background-opacity", String(values.backgroundOpacity / 100));
        panel.style.setProperty("--console-selected-scale", String(values.selectedScale / 100));
        panel.dataset.layoutAnimations = String(values.animations);
      }
      const nextSignature = JSON.stringify([current, values, next.dashboardPS5Cards]);
      refresh();
      if (signature !== nextSignature) { signature = nextSignature; onLayout(); }
      if (changed) {
        cancelAnimationFrame(restoreFrame);
        restoreFrame = requestAnimationFrame(() => {
          const previous = positions.get(current); body.scrollTop = previous?.top || 0;
          library.scrollTop = previous?.libraryTop || 0;
          for (const rail of rails()) rail.scrollLeft = previous?.rails.get(railKey(rail)) || 0;
          const card = [...body.querySelectorAll(".dash-card")].find(card => card.dataset.name === focus && card.getClientRects().length);
          card?.focus({ preventScroll: true });
          window.DashboardNavigation?.revealCard(card || document.activeElement?.closest('.dashboard-library-card'));
        });
      }
    }
    body.addEventListener("wheel", event => {
      if (current === "classic" || event.ctrlKey || event.metaKey || event.shiftKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      if (event.deltaX) return;
      const rail = event.target.closest("#dashboardGrid,.dashboard-shelf-row,.dashboard-collection-cards");
      if (!rail || getComputedStyle(rail).display !== "flex") return;
      const amount = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rail.clientWidth : 1);
      const next = Math.max(0, Math.min(rail.scrollWidth - rail.clientWidth, rail.scrollLeft + amount));
      if (Math.abs(next - rail.scrollLeft) < 1) return;
      event.preventDefault(); rail.scrollLeft = next;
    }, { passive: false });
    return { apply, refresh, stage, isConsole: () => current !== "classic", isLibrary: () => libraryMode,
      suspendArtwork() {
        artworkRevision++; artworkSource = ""; stopArtworkMotion();
        backdrop.classList.remove("is-visible");
        for (const image of backdropImages) { image.classList.remove("is-visible"); image.removeAttribute("src"); }
      },
      resumeArtwork() { if (current !== "classic") void setArtwork(libraryMode ? libraryArtwork : selectedArtwork); },
      closeLibrary: gameName => setLibrary(false, gameName),
      background(artwork) { if (libraryMode) { libraryArtwork = artwork; void setArtwork(artwork); } },
      select(name, artwork, ready = true) {
        if (name !== selectedName) {
          const cards = [...grid.querySelectorAll(".dash-card")];
          const previous = cards.findIndex(card => card.dataset.name === selectedName), next = cards.findIndex(card => card.dataset.name === name);
          artworkDirection = previous >= 0 && next >= 0 ? Math.sign(next - previous) : 0;
        }
        selectedName = name; if (!name || ready) selectedArtwork = artwork;
        if (!name) { detailAnimation?.cancel(); animatedName = ""; }
        if (current !== "classic") {
          if (!libraryMode && (!name || ready)) void setArtwork(artwork);
          const content = stage.querySelector(".dashboard-details-content");
          if (name && content && name !== animatedName) {
            detailAnimation?.cancel(); animatedName = name;
            if (preferences.dashboardPresentationOptions[current].animations && !matchMedia("(prefers-reduced-motion: reduce)").matches)
              detailAnimation = stage.animate([{ opacity: 0, translate: "0 6px" }, { opacity: 1, translate: "0 0" }], { duration: 220, easing: "ease-out" });
          }
        }
        refresh();
      },
      localize() { libraryCaption(); for (const el of group.querySelectorAll("[data-i18n]")) el.textContent = text(el.dataset.i18n, el.textContent); } };
  },
};
