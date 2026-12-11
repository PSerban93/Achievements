"use strict";

(() => {
  const files = {
    "xb-a": "xbox-a.svg", "xb-b": "xbox-b.svg",
    "xb-x": "xbox-x.svg", "xb-y": "xbox-y.svg",
    "ps-cross": "playstation-cross.svg", "ps-circle": "playstation-circle.svg",
    "ps-square": "playstation-square.svg", "ps-triangle": "playstation-triangle.svg",
    "xb-view": "xbox-view.svg", "xb-menu": "xbox-menu.svg", "xb-share": "xbox-share.svg",
    "xb-back": "xbox-back.svg", "xb-start": "xbox-start.svg", "xb-guide": "xbox-guide.svg",
    "xb-lb": "xbox-lb.svg", "xb-rb": "xbox-rb.svg", "xb-lt": "xbox-lt.svg", "xb-rt": "xbox-rt.svg",
    "xb-ls": "xbox-ls.svg", "xb-rs": "xbox-rs.svg",
    "ps-share": "playstation-share.svg", "ps-options": "playstation-options.svg",
    "ps-touchpad": "playstation-touchpad.svg", "ps-ps": "playstation-home.svg",
    "ps-l1": "playstation-l1.svg", "ps-r1": "playstation-r1.svg",
    "ps-l2": "playstation-l2.svg", "ps-r2": "playstation-r2.svg",
    "ps-l3": "playstation-l3.svg", "ps-r3": "playstation-r3.svg",
    "ps-select": "playstation-select.svg", "ps-start": "playstation-start.svg",
    dpad: "dpad.svg", "stick-left": "stick-left.svg", "stick-right": "stick-right.svg",
  };
  const colored = new Set(["xb-a", "xb-b", "xb-x", "xb-y", "ps-cross", "ps-circle", "ps-square", "ps-triangle"]);
  const root = document.currentScript?.src
    ? new URL("../assets/icons/controllers/", document.currentScript.src)
    : new URL("assets/icons/controllers/", document.baseURI);

  function tokenKey(value, ps) {
    const token = String(value).trim().toUpperCase();
    const keys = { LS: "stick-left", RS: "stick-right", "D-PAD": "dpad",
      L3: ps ? "ps-l3" : "xb-ls", R3: ps ? "ps-r3" : "xb-rs",
      LB: "xb-lb", RB: "xb-rb", LT: "xb-lt", RT: "xb-rt",
      L1: "ps-l1", R1: "ps-r1", L2: "ps-l2", R2: "ps-r2",
      MENU: "xb-menu", OPTIONS: "ps-options" };
    return keys[token];
  }

  function imageFor(key) {
    const image = document.createElement("img");
    image.src = new URL(files[key], root).href;
    image.alt = "";
    image.draggable = false;
    image.setAttribute("aria-hidden", "true");
    if (!colored.has(key)) image.className = "controller-icon-monochrome";
    return image;
  }

  function applyBadge(badge, options = {}) {
    const ps = options.playstation ?? !!badge.closest(".ctl-ps");
    const explicit = badge.dataset.controllerIcon;
    const classKey = Object.keys(files).find(name => badge.classList.contains(name));
    const cached = badge.dataset.controllerIcons?.split(" ");
    const alias = badge.classList.contains("xb-Xboxbtn") ? "xb-guide" : null;
    const label = badge.getAttribute("aria-label") || badge.textContent.trim();
    const keys = explicit ? [explicit] : classKey ? [classKey] : cached || (alias ? [alias] :
      badge.dataset.i18n === "shortcutsCommonDpad" ? ["dpad"] : label.split(/\s*\/\s*/).map(value => tokenKey(value, ps)));
    if (!keys.length || keys.some(key => !Object.hasOwn(files, key))) return false;
    const translation = badge.dataset.i18n;
    if (translation) {
      badge.dataset.i18nAriaLabel = translation;
      badge.dataset.i18nTitle = translation;
      delete badge.dataset.i18n;
    }
    badge.classList.toggle("controller-button-icon", keys.length === 1);
    badge.classList.toggle("controller-input-combination", keys.length > 1);
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", label);
    badge.title = label;
    if (badge.dataset.controllerIcons === keys.join(" ") && badge.querySelectorAll("img").length === keys.length) return true;
    badge.dataset.controllerIcons = keys.join(" ");
    badge.replaceChildren(...keys.flatMap((key, index) => index ? [document.createTextNode("/"), imageFor(key)] : [imageFor(key)]));
    return true;
  }

  function apply(target = document) {
    // Move the translation onto the badge, leaving the row container intact.
    for (const node of target.querySelectorAll('.documentation-shortcuts-content [data-i18n="shortcutsCommonDpad"]')) {
      if (node.classList.contains("btn")) continue;
      if (node.tagName === "SPAN") node.classList.add("btn");
      else {
        const badge = document.createElement("span");
        badge.className = "btn";
        badge.dataset.i18n = node.dataset.i18n;
        badge.textContent = node.textContent;
        delete node.dataset.i18n;
        node.replaceChildren(badge);
      }
    }
    for (const badge of target.querySelectorAll(".documentation-shortcuts-content .btn, .dashboard-controller-hints .btn, .osk-hint .btn")) applyBadge(badge);
  }

  function renderBinding(target, binding, { prefix = "" } = {}) {
    if (!target || !Array.isArray(binding) || !binding.length) return false;
    const mapped = {
      A: ["xb-a", "ps-cross"], B: ["xb-b", "ps-circle"], X: ["xb-x", "ps-square"], Y: ["xb-y", "ps-triangle"],
      BACK: ["xb-back", "ps-select"], START: ["xb-start", "ps-start"], GUIDE: ["xb-guide", "ps-ps"],
      LEFT_SHOULDER: ["xb-lb", "ps-l1"], RIGHT_SHOULDER: ["xb-rb", "ps-r1"],
      LEFT_THUMB: ["xb-ls", "ps-l3"], RIGHT_THUMB: ["xb-rs", "ps-r3"],
    };
    if (binding.some(key => !Object.hasOwn(mapped, key))) return false;
    const parts = prefix ? [document.createTextNode(prefix)] : [];
    for (const [family, index] of [["Xbox", 0], ["PlayStation", 1]]) {
      const group = document.createElement("span");
      group.className = "ctl " + (index ? "ctl-ps" : "ctl-xb");
      const brand = document.createElement("span");
      brand.dataset.i18n = "shortcutsBrand" + family;
      brand.textContent = window.i18nUi?.getString(brand.dataset.i18n, family + ":") || family + ":";
      group.append(brand);
      binding.forEach((key, position) => {
        if (position) group.append(document.createTextNode("+"));
        const badge = document.createElement("span");
        badge.className = "btn";
        badge.dataset.controllerIcon = mapped[key][index];
        const labels = {
          A: ["A", "✕"], B: ["B", "◯"], X: ["X", "☐"], Y: ["Y", "△"],
          BACK: ["Select", "Select"], START: ["Start", "Start"], GUIDE: ["Guide", "PS"],
          LEFT_SHOULDER: ["LB", "L1"], RIGHT_SHOULDER: ["RB", "R1"],
          LEFT_THUMB: ["LS", "L3"], RIGHT_THUMB: ["RS", "R3"],
        };
        badge.textContent = labels[key][index];
        applyBadge(badge);
        group.append(badge);
      });
      parts.push(group);
    }
    target.classList.add("controller-binding-options");
    target.replaceChildren(...parts);
    return true;
  }

  window.ControllerButtonIcons = { applyBadge, apply, renderBinding };
  window.addEventListener("i18n:applied", () => apply());
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => apply(), { once: true });
  else apply();
})();
