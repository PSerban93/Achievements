"use strict";
(() => {
  async function render(image, root, reference, options = {}) {
    if (!image) return;
    const request = {}; image.__achievementIconRequest = request;
    const attempted = [], fallback = options.fallbackUrl || window.getAppIconUrl?.() || new URL("assets/icon.png", document.baseURI).toString();
    const next = async () => {
      try {
        const url = await window.api.resolveIconUrl(root, reference, { ...options, exclude: attempted });
        if (image.__achievementIconRequest !== request) return;
        if (!url || attempted.includes(url) || attempted.length >= 16) throw new Error("No readable achievement icon");
        attempted.push(url); image.onerror = next; image.src = url;
      } catch {
        if (image.__achievementIconRequest !== request) return;
        image.onerror = null; image.src = fallback;
      }
    };
    await next();
  }
  window.AchievementIconView = { render };
})();
