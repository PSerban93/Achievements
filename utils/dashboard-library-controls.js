"use strict";
(() => {
  const header = document.getElementById("dashboardHeader"), original = document.getElementById("dashboardViewMode");
  if (!header || !original) return;
  // Inline desktop categories and the compact menu share the same controls.
  // Native closed <details> would suppress the desktop choices.
  const views = document.createElement("div"); views.id = original.id; views.className = original.className;
  views.append(...original.childNodes); original.replaceWith(views);
  const trigger = views.querySelector("summary"); trigger.tabIndex = 0; trigger.setAttribute("role", "button");
  trigger.setAttribute("aria-expanded", "false");
  Object.defineProperty(views, "open", { get: () => views.hasAttribute("open"), set(value) {
    if (!!value === views.hasAttribute("open")) return;
    views.toggleAttribute("open", !!value); trigger.setAttribute("aria-expanded", String(!!value)); views.dispatchEvent(new Event("toggle"));
  } });
  trigger.addEventListener("click", () => { views.open = !views.open; });
  trigger.addEventListener("keydown", event => {
    if (event.defaultPrevented) return;
    if (["Enter", " "].includes(event.key)) {
      event.preventDefault(); event.stopPropagation(); views.open = !views.open;
      if (views.open) window.DashboardNavigation?.focus(views.querySelector('[data-view]'),{scroll:false});
    }
  });
  window.matchMedia("(max-width:900px)").addEventListener("change", event => { if (!event.matches) views.open = false; });
  const bar = document.createElement("div"); bar.className = "dashboard-library-bar";
  bar.append(views); header.append(bar);
})();
