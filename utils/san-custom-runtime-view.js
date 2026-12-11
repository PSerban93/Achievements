(function () {
  "use strict";
  let controller = null;
  const adapterName = "xbox-series-x-v1";
  function isXbox(payload) {
    return payload?.sanTheme?.customRuntime?.adapter === adapterName &&
      payload?.sanTheme?.customisation?.preset === "xboxone";
  }
  function reset() {
    controller?.abort();
    controller = null;
    document.getElementById("san-xbox-tint-svg")?.remove();
    document.getElementById("laurel")?.remove();
    document.body.style.justifyContent = "";
    document.body.style.paddingInline = "";
    document.body.removeAttribute("data-san-custom-runtime");
    document.body.removeAttribute("data-san-preparing");
  }
  function percentage(payload, value) {
    return isXbox(payload) && payload.isRare ? ` - ${value.toFixed(1)}%` : ` (${value.toFixed(1)}%)`;
  }
  function textRows(payload, customisation, strings) {
    // These exports retain the legacy usegametitle flag alongside explicit
    // per-row settings. A named custom row takes priority in this adapter.
    if (!isXbox(payload) || !customisation.usecustomtext) return strings;
    const game = payload.gameName || payload.configName || "Example Game";
    for (const id of ["unlockmsg", "title", "desc"]) {
      if (customisation[`usegametitle${id}`]) strings[id] = game;
      else if (customisation[`customtext${id}`]) strings[id] = customisation[`customtext${id}`];
    }
    return strings;
  }
  async function apply(payload, customisation) {
    reset();
    const runtime = payload?.sanTheme?.customRuntime;
    if (!runtime) return;
    document.body.setAttribute("data-san-custom-runtime", runtime.adapter || "css");
    if (!isXbox(payload)) return;
    const current = new AbortController();
    controller = current;
    const { signal } = current;
    const timers = new Set();
    const later = (fn, delay) => {
      const timer = setTimeout(() => { timers.delete(timer); if (!signal.aborted) fn(); }, delay);
      timers.add(timer);
      return timer;
    };
    signal.addEventListener("abort", () => { for (const timer of timers) clearTimeout(timer); timers.clear(); }, { once: true });
    // Asset/font preparation is hidden and paused, so GIF/plate timing starts
    // with the rendered notification rather than while fonts are loading.
    document.body.setAttribute("data-san-preparing", "");
    await Promise.race([document.fonts?.ready || Promise.resolve(), new Promise(resolve => {
      later(resolve, 1000);
      signal.addEventListener("abort", resolve, { once: true });
    })]);
    if (signal.aborted) return;
    const scale = Math.max(0.1, Number(customisation.scale) / 100 || 1);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    const rows = ["unlockmsg", "title", "desc"].map(id => document.getElementById(id)).filter(Boolean);
    const measure = (element, text) => {
      if (!context || !element || !text) return 0;
      context.font = getComputedStyle(element).font;
      return context.measureText(text).width;
    };
    const measureRow = element => {
      let width = measure(element, element.textContent.trim());
      const hidden = element.querySelector("#hiddenicon");
      if (hidden) {
        const style = getComputedStyle(hidden);
        width += (parseFloat(style.width) || 0) + (parseFloat(style.marginRight) || 0);
      }
      const before = getComputedStyle(element, "::before");
      if (before.content && !["none", "normal", '""'].includes(before.content)) {
        // CSSOM may expose attr() as an expression instead of its rendered value.
        const text = element.hasAttribute("data-san-points")
          ? `${element.getAttribute("gs") || ""}${element.getAttribute("unit") || ""} - `
          : before.content.replace(/^["']|["']$/g, "");
        width += measure(element, text) + (parseFloat(before.paddingLeft) || 0);
      }
      return width;
    };
    const reference = rows[0];
    const minText = measure(reference, "Achievement unlocked");
    const maxText = measure(reference, payload.isPlatinum
      ? "Completed all 999 original achievements" : "Rare achievement unlocked - 10.0%");
    const currentText = Math.max(0, ...rows.map(measureRow));
    const target = Math.max(minText, Math.min(maxText, currentText));
    const padding = (Number(payload.sanTheme.presetDimensions?.offset) || 20) * scale;
    const available = Number(payload.sanTheme.layoutWidth) - padding * 2;
    const width = Math.max(50 * scale, Math.min(available > 0 ? available : Infinity, Math.round(target + 87 * scale)));
    document.documentElement.style.setProperty("--notifywidth", `${width}px`);
    // Keep the plate anchored within its reserved paint envelope at every
    // position, including right/left notification offsets and Live Preview.
    const position = String(payload.position || customisation.pos || "").toLowerCase();
    document.body.style.justifyContent = position.includes("right") ? "end" : position.includes("left") ? "start" : "center";
    document.body.style.paddingInline = `${padding}px`;

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.id = "san-xbox-tint-svg";
    svg.style.cssText = "position:absolute;width:0;height:0;pointer-events:none";
    svg.innerHTML = '<defs><filter id="san-xbox-tint" color-interpolation-filters="sRGB"><feComponentTransfer in="SourceGraphic" result="solidSource"><feFuncA type="gamma" exponent="0.55" amplitude="1" offset="0"/></feComponentTransfer><feFlood flood-color="var(--secondarycolor)" result="flood"/><feBlend in="flood" in2="solidSource" mode="screen" result="luminous"/><feComposite in="luminous" in2="flood" operator="arithmetic" k1="0" k2="0.65" k3="0.45" k4="0" result="crystal"/><feComposite in="crystal" in2="solidSource" operator="in"/></filter><filter id="san-xbox-tint-star" color-interpolation-filters="sRGB"><feFlood flood-color="var(--secondarycolor)" result="flood"/><feBlend in="flood" in2="SourceGraphic" mode="screen" result="luminousColor"/><feComposite in="luminousColor" in2="flood" operator="arithmetic" k1="0" k2="0.76" k3="0.26" k4="0" result="crystal"/><feComposite in="crystal" in2="SourceGraphic" operator="in"/></filter></defs>';
    document.body.appendChild(svg);
    const screenshot = customisation.ss === true || payload.screenshotMode === true;
    const laurel = payload.isPlatinum ? runtime.assets?.platinumLaurel : payload.isRare ? runtime.assets?.rareLaurel : "";
    if (!screenshot && laurel) {
      const wrapper = document.getElementById("achiconwrapper");
      const image = document.createElement("img");
      image.id = "laurel";
      image.draggable = false;
      const start = performance.now();
      const transition = getComputedStyle(document.documentElement).getPropertyValue("--transition").trim();
      const transitionMs = (parseFloat(transition) || 0) * (transition.endsWith("ms") ? 1 : 1000);
      const hold = getComputedStyle(document.documentElement).getPropertyValue("--holdtime").trim();
      const holdMs = (parseFloat(hold) || 0) * (hold.endsWith("ms") ? 1 : 1000);
      let started = false;
      const show = () => {
        if (started || signal.aborted) return;
        started = true;
        // A fresh URL restarts an animated image on every notification/replay.
        const url = new URL(laurel, document.baseURI);
        url.searchParams.set("replay", `${Date.now()}-${performance.now()}`);
        image.src = url.href;
        image.classList.add("show");
      };
      const onExpand = event => {
        if (event.animationName !== "expand") return;
        later(show, payload.isPlatinum ? Math.max(0, 2500 - (performance.now() - start)) : 0);
      };
      wrapper?.appendChild(image);
      document.getElementById("achcont")?.addEventListener("animationend", onExpand, { signal });
      later(show, Math.max(payload.isPlatinum ? 2500 : 0, transitionMs * 8 + holdMs + 30));
    }
    document.body.removeAttribute("data-san-preparing");
  }
  window.AchievementsSanCustomRuntime = { reset, apply, percentage, textRows };
})();
