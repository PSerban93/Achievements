"use strict";
window.createSanSoundControls = function (options) {
  const model = window.SanSounds;
  const states = new Map();
  let catalog = [], saves = Promise.resolve();
  for (const profile of options.profiles.filter(p => p.sanPresetId)) {
    const preset = document.getElementById(profile.sanPresetId);
    if (!preset) continue;
    const id = `settings-${profile.key === "main" ? "sanSound" : `${profile.key}SanSound`}Select`;
    let select = document.getElementById(id);
    if (!select) {
      const row = document.createElement("div");
      row.className = "settings-control";
      const label = document.createElement("label");
      label.htmlFor = id;
      label.dataset.i18n = "label.settings-sanSoundSelect";
      label.textContent = options.translate("label.settings-sanSoundSelect", "SAN Sounds for Achievements:");
      select = document.createElement("select");
      select.id = id;
      row.append(label, select);
      preset.closest(".settings-control").after(row);
    }
    const state = { preset, select, presetValue: preset.value, hydrated: false, dirty: false, revision: 0 };
    states.set(profile.key, state);
    const save = patch => {
      const revision = ++state.revision;
      state.dirty = true;
      saves = saves.catch(() => {}).then(() => options.save(patch)).then(() => {
        if (state.revision === revision) state.dirty = false;
      }).catch(error => { options.error(error); throw error; });
      void saves.catch(() => {});
    };
    preset.addEventListener("change", () => {
      state.hydrated = true;
      state.presetValue = preset.value;
      fill(state, "");
      options.stopPlayback();
      save({ [model.presetKey(profile.key)]: preset.value, [model.soundKey(profile.key)]: "" });
    });
    select.addEventListener("change", () => {
      state.hydrated = true;
      state.presetValue = preset.value;
      const sounds = catalog.find(item => item.id === preset.value)?.sounds || [];
      select.value = model.select(select.value, preset.value, sounds);
      save({ [model.presetKey(profile.key)]: preset.value, [model.soundKey(profile.key)]: select.value });
      options.preview(select.value, `settings-${profile.key === "main" ? "sound" : `${profile.key}Sound`}Select`);
    });
  }
  function fill(state, requested) {
    const sounds = catalog.find(item => item.id === state.preset.value)?.sounds || [];
    state.select.replaceChildren();
    const none = new Option(options.translate("option.sanPreset.none", "None"), "");
    none.dataset.i18n = "option.sanPreset.none";
    state.select.appendChild(none);
    for (const sound of sounds) state.select.appendChild(new Option(sound.fileName, sound.value));
    state.select.value = model.select(requested, state.preset.value, sounds);
    state.select.disabled = !state.preset.value || !sounds.length;
  }
  function hydrate(prefs = {}, presets = catalog) {
    catalog = presets;
    for (const [profile, state] of states) {
      if (state.dirty) { state.preset.value = state.presetValue; continue; }
      fill(state, prefs[model.soundKey(profile)] || "");
      state.presetValue = state.preset.value;
      state.hydrated = true;
    }
  }
  function selected(profile) { return states.get(profile)?.select.value || ""; }
  function collect() {
    return Object.fromEntries([...states].filter(([, state]) => state.hydrated)
      .map(([profile]) => [model.soundKey(profile), selected(profile)]));
  }
  return { hydrate, selected, collect, flush: () => saves,
    previewSound: (value, selectId) => selected(window.NotificationSoundVolume.fromSelect(selectId)) || value };
};
