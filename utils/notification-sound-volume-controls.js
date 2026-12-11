"use strict";

window.createNotificationSoundVolumeControls = function (options) {
  const volume = window.NotificationSoundVolume;
  const states = new Map();
  let saves = Promise.resolve();
  const template = document.getElementById("settings-soundVolumeSlider").closest(".settings-slider");

  function refresh() {
    for (const state of states.values()) {
      const percent = volume.normalize(state.slider.value);
      state.value.textContent = state.display.textContent = `${percent}%`;
      const position = percent / 2;
      state.slider.style.background = `linear-gradient(to right, var(--app-accent-2) 0%, var(--app-accent-2) ${position}%, var(--app-border-subtle) ${position}%, var(--app-border-subtle) 100%)`;
    }
  }
  function hydrate(prefs = {}) {
    for (const [profile, state] of states) {
      if (state.dirty) continue;
      state.slider.value = volume.read(profile, prefs);
      state.hydrated = true;
    }
    refresh();
  }
  function readPreferences() {
    return Object.fromEntries(Array.from(states, ([profile, state]) =>
      state.hydrated ? [volume.preferenceKey(profile), volume.normalize(state.slider.value)] : null,
    ).filter(Boolean));
  }
  function live(profile) {
    const state = states.get(profile);
    return state?.hydrated ? volume.normalize(state.slider.value) : null;
  }

  for (const profile of volume.profiles) {
    const selectId = `settings-${profile === "main" ? "sound" : `${profile}Sound`}Select`;
    const select = document.getElementById(selectId);
    if (!select) continue;
    const row = profile === "main" ? template : template.cloneNode(true);
    if (profile !== "main") {
      for (const node of row.querySelectorAll("[id]")) node.id = node.id.replace("settings-sound", `settings-${profile}Sound`);
      const label = row.querySelector("label");
      label.htmlFor = `settings-${profile}SoundVolumeSlider`;
      const caption = document.createElement("span");
      caption.dataset.i18n = "label.settings-soundVolumeSlider";
      caption.textContent = options.translate("label.settings-soundVolumeSlider", "Achievement Sound Volume:");
      label.firstChild.replaceWith(caption);
      const info = row.querySelector(".info-dot");
      info.dataset.i18nTitle = "title.settings-soundVolumeInfo";
      info.dataset.i18nAriaLabel = "aria.settings-soundVolumeInfo";
      info.title = options.translate("title.settings-soundVolumeInfo", ">100% may distort");
      info.setAttribute("aria-label", options.translate("aria.settings-soundVolumeInfo", ">100% may distort"));
    }
    row.dataset.notificationSoundVolumeProfile = profile;
    select.closest(".settings-control").after(row);
    const state = {
      slider: row.querySelector('input[type="range"]'),
      value: row.querySelector('label span[id$="VolumeValue"]'),
      display: row.querySelector(".value"), dirty: false, hydrated: false, revision: 0,
    };
    states.set(profile, state);
    state.slider.addEventListener("input", () => {
      state.hydrated = state.dirty = true;
      const revision = ++state.revision;
      const patch = { [volume.preferenceKey(profile)]: volume.normalize(state.slider.value) };
      refresh();
      options.stopPlayback();
      saves = saves.then(async () => {
        await options.save(patch);
        if (state.revision === revision) state.dirty = false;
      }).catch(error => console.error("Notification sound volume save failed:", error));
    });
    state.slider.addEventListener("change", () => options.preview(select.value, selectId));
  }
  refresh();
  return { hydrate, refresh, readPreferences, live };
};
