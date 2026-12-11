(() => {
  const DEFAULT_LANG = "english";
  const LOCALE_BASE = "assets/locales";
  let cachedLang = "";
  let cachedStrings = null;
  let languageRequest = 0;
  const dynamicText = new WeakMap();

  function renderDynamicText(element, binding, strings = cachedStrings || {}) {
    const template = typeof strings[binding.key] === "string" ? strings[binding.key] : binding.fallback;
    let text = template;
    for (const [key, value] of Object.entries(binding.params)) text = text.replaceAll(`{${key}}`, () => String(value));
    element.textContent = text;
    binding.rendered = text;
  }

  function setDynamicText(element, key, params = {}, fallback = "") {
    if (!element) return;
    element.setAttribute("data-i18n-dynamic", "");
    const binding = { key, params: { ...params }, fallback: String(fallback || key) };
    dynamicText.set(element, binding);
    renderDynamicText(element, binding);
  }

  const cssEscape = (value) => {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(value);
    }
    return String(value || "").replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  };

  const normalizeLang = (value) => {
    const raw = String(value || "").trim().toLowerCase();
    if (!raw) return DEFAULT_LANG;
    return raw === "latam" || raw === "es-419" ? "latam" : raw;
  };

  async function fetchLocaleFile(lang) {
    const normalized = normalizeLang(lang);
    const url = `${LOCALE_BASE}/${encodeURIComponent(normalized)}.json`;
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) return await res.json();
    } catch {}
    return {};
  }

  async function fetchLocale(lang) {
    const normalized = normalizeLang(lang);
    const englishStrings = await fetchLocaleFile(DEFAULT_LANG);
    if (normalized === DEFAULT_LANG) return englishStrings;
    const localizedStrings = await fetchLocaleFile(normalized);
    return {
      ...(englishStrings && typeof englishStrings === "object"
        ? englishStrings
        : {}),
      ...(localizedStrings && typeof localizedStrings === "object"
        ? localizedStrings
        : {}),
    };
  }

  function applyLocaleStrings(strings, root = document) {
    if (!strings || typeof strings !== "object") return;
    const byId = id => root === document ? document.getElementById(id) : root.querySelector(`#${cssEscape(id)}`);
    for (const [key, value] of Object.entries(strings)) {
      if (typeof value !== "string") continue;
      if (key.startsWith("label.")) {
        const id = key.slice("label.".length);
        const el = root.querySelector(`label[for="${cssEscape(id)}"]`);
        if (el) {
          const hasElementChild = Array.from(el.childNodes).some(
            (node) => node.nodeType === 1,
          );
          let textNode = null;
          for (const node of el.childNodes) {
            if (node.nodeType === 3 && node.textContent.trim() !== "") {
              textNode = node;
              break;
            }
          }
          if (!textNode) {
            textNode = document.createTextNode("");
            el.insertBefore(textNode, el.firstChild);
          }
          const suffix = hasElementChild && !/\\s$/.test(value) ? " " : "";
          textNode.textContent = value + suffix;
        }
        continue;
      }
      if (key.startsWith("placeholder.")) {
        const id = key.slice("placeholder.".length);
        const el = byId(id);
        if (el) el.setAttribute("placeholder", value);
        continue;
      }
      if (key.startsWith("title.")) {
        const id = key.slice("title.".length);
        const el = byId(id);
        if (el) el.setAttribute("title", value);
        continue;
      }
      if (key.startsWith("aria.")) {
        const id = key.slice("aria.".length);
        const el = byId(id);
        if (el) el.setAttribute("aria-label", value);
        continue;
      }
      if (key.startsWith("option.")) {
        const rest = key.slice("option.".length);
        const [selectId, optionValue] = rest.split(".");
        if (!selectId || optionValue === undefined) continue;
        const select = byId(selectId);
        if (!select) continue;
        const opt = select.querySelector(
          `option[value="${cssEscape(optionValue)}"]`,
        );
        if (opt) opt.textContent = value;
        continue;
      }
      const el = byId(key);
      if (el && !el.hasAttribute("data-i18n-dynamic")) el.textContent = value;
    }

    root.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (!key) return;
      const value = strings[key];
      if (typeof value === "string" && !el.hasAttribute("data-i18n-dynamic")) {
        el.textContent = value;
      }
    });

    root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.getAttribute("data-i18n-placeholder");
      const value = key ? strings[key] : null;
      if (typeof value === "string") el.setAttribute("placeholder", value);
    });

    root.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
      const key = el.getAttribute("data-i18n-aria-label");
      const value = key ? strings[key] : null;
      if (typeof value === "string") el.setAttribute("aria-label", value);
    });

    root.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const key = el.getAttribute("data-i18n-title");
      const value = key ? strings[key] : null;
      if (typeof value === "string") el.setAttribute("title", value);
    });
    root.querySelectorAll("[data-i18n-label]").forEach((el) => {
      const value = strings[el.getAttribute("data-i18n-label")];
      if (typeof value === "string") el.label = value;
    });
    root.querySelectorAll("[data-i18n-dynamic]").forEach(element => {
      const binding = dynamicText.get(element);
      if (!binding) return;
      // A later unbound writer owns the text; do not restore an older state.
      if (element.textContent !== binding.rendered) { dynamicText.delete(element); return; }
      renderDynamicText(element, binding, strings);
    });
    window.dispatchEvent(new CustomEvent("i18n:applied"));
  }

  async function setUiLanguage(lang) {
    const request = ++languageRequest;
    const normalized = normalizeLang(lang);
    if (cachedLang === normalized && cachedStrings) {
      applyLocaleStrings(cachedStrings);
      window.PlatformSettings?.localize();
      window.PlatformOnboarding?.localize();
      return cachedStrings;
    }
    const strings = await fetchLocale(normalized);
    if (request !== languageRequest) return cachedStrings || strings;
    cachedLang = normalized;
    cachedStrings = strings;
    applyLocaleStrings(strings);
    window.PlatformSettings?.localize();
    window.PlatformOnboarding?.localize();
    return strings;
  }

  function getString(key, fallback = "") {
    if (!key) return fallback;
    const strings = cachedStrings || {};
    const value = strings[key];
    if (typeof value === "string") return value;
    return fallback || String(key);
  }

  async function autoApplyFromPrefs() {
    if (!window.api || typeof window.api.loadPreferences !== "function") return;
    if (languageRequest) return;
    const request = languageRequest;
    try {
      const prefs = await window.api.loadPreferences();
      if (request !== languageRequest) return;
      const lang = prefs?.uiLanguage || prefs?.language || DEFAULT_LANG;
      await setUiLanguage(lang);
    } catch {}
  }

  window.i18nUi = {
    setUiLanguage,
    applyLocaleStrings,
    setDynamicText,
    getString,
    getStrings: () => cachedStrings,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", autoApplyFromPrefs);
  } else {
    autoApplyFromPrefs();
  }
})();
