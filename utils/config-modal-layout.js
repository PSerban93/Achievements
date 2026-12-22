"use strict";

(() => {
  let modal, content, layout, size, preferences;
  let revision = 0, saving = Promise.resolve();
  const isVisible = () => modal && !modal.classList.contains("hidden") && !modal.inert;
  function initialize() {
    if (layout) return;
    modal = document.getElementById("configModal");
    content = modal.querySelector(".modal-content");
    const handles = ["nw", "ne", "sw", "se"].map(direction => {
      const handle = document.createElement("div");
      handle.className = `settings-resize-handle settings-resize-handle--${direction}`;
      handle.dataset.modalResize = direction;
      handle.setAttribute("aria-hidden", "true"); content.appendChild(handle);
      return handle;
    });
    layout = window.AchievementsModalLayout.create({ overlay: modal, content, handles,
      defaultWidth: 742, defaultHeight: 640, minWidth: 360, minHeight: 300, isVisible,
      onSave: value => {
        size = { ...value };
        saving = saving.then(() => window.api.savePreferences({ configModalSize: value }))
          .catch(error => console.warn("config-modal:size-save-failed", error));
      } });
  }
  function open() {
    initialize();
    const ticket = ++revision, rect = content.getBoundingClientRect();
    layout.apply(size || { width: rect.width, height: rect.height });
    preferences ||= Promise.resolve().then(() => window.__preferencesLoadPromise || window.__preferencesCache || window.api.loadPreferences())
      .then(prefs => prefs?.configModalSize).catch(() => null);
    preferences.then(saved => {
      if (ticket !== revision || !isVisible() || size || content.classList.contains("modal-resizing")) return;
      if (Number.isFinite(saved?.width) && Number.isFinite(saved?.height)) {
        size = { ...saved }; layout.apply(size);
      }
    });
  }
  function close() { ++revision; layout?.finish(); }
  window.ConfigModalLayout = { open, close };
})();
