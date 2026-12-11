"use strict";
(async () => {
  const host = await window.platformApi?.capabilities();
  if (!host || host.platform === "win32") return;
  const t = (key, fallback) => window.i18nUi?.getString(key, fallback) || fallback;
  const policy = window.PlatformSettingsPolicy;
  const hide = node => {
    if (!node) return;
    if (node.dataset.platformHidden !== "true") node.dataset.platformHidden = "true";
    if (!node.hidden) node.hidden = true;
  };
  const row = (id, selector = ".checkbox-control, .settings-control") => document.getElementById(id)?.closest(selector);
  if (host.platform === "linux") await window.LinuxNotificationControls?.attach();
  const linuxRecording = host.platform === "linux" && host.nativeRecorder ? await window.AchievementsLinuxRecording.attach() : null;
  const macRecording = host.platform === "darwin" && host.nativeRecorder ? await window.AchievementsMacRecording.attach() : null;
  function applyVisibility() {
    if (!policy.capability(host, "lumaPlayWatcher")) {
      hide(row("settings-enableLumaPlayWatcherCheckbox"));
      const luma = document.getElementById("settings-enableLumaPlayWatcherCheckbox");
      if (luma && !luma.disabled) luma.disabled = true;
      hide(document.getElementById("platformGuideLumaSummary")?.closest("details"));
    }
    if (host.platform === "darwin") {
      hide(row("settings-startWindowsCheckbox"));
      const startup = document.getElementById("settings-startWindowsCheckbox");
      if (startup && !startup.disabled) startup.disabled = true;
      const guide = document.getElementById("settings-macLoginItemsGuide");
      if (guide?.hidden) guide.hidden = false;
    }
    if(host.platform==="darwin")for(const id of ["settings-recordBackendSelect","settings-recordFpsSelect","settings-recordDurationSelect","settings-disableRecordCheckbox"])hide(row(id));
    if(host.platform==="linux")for(const id of ["settings-recordBackendSelect","settings-recordFpsSelect","settings-recordDurationSelect","settings-disableRecordCheckbox"])hide(row(id));
    for (const [capability, ids] of [
      ["hdrCapture", ["settings-enableHdrScreenshotsCheckbox", "settings-enableHdrRecordsCheckbox"]],
      ["processEventWatcher", ["settings-disableProcessNameWatcherCheckbox"]],
      ["hookOverlayShortcuts", ["settings-forceGlobalOverlayShortcutsCheckbox"]],
      ["controllerBackendSelection", ["settings-overlayControllerBackendSelect"]],
      ["nativeRecorder", ["settings-recordBackendSelect", "settings-recordFpsSelect", "settings-recordDurationSelect", "settings-disableRecordCheckbox"]],
    ]) if (!policy.capability(host, capability)) for (const id of ids) hide(row(id));
    if (!host.externalReplay) hide(document.getElementById("settings-replayControls"));
    if (!host.nativeRecorder) document.getElementById("settings-recordsControls")?.classList.add("platform-record-library");
    if (!host.achievementEnabler) hide(document.getElementById("settingsAchievementEnabler"));
    if (!host.gameBar) hide(document.getElementById("settingsGameBarStoreLink"));
    if (!host.nativeWindowsNotifications) {
      hide(document.querySelector('[data-i18n="settings.notificationClickNavigation.nativeWindowsAdminHint"]'));
      hide(document.getElementById("shortcutsOverlayControllerSupportNotesTitle")?.closest("li"));
    }
    if (!host.nativeRecorder) hide(document.getElementById("platformGuideCaptureInfo"));
    if (!host.externalReplay) document.querySelectorAll('#platformGuideTab [data-i18n="recordReplay.instructions"], #platformGuideTab [data-i18n="recordReplay.format"]').forEach(node => hide(node.closest("li")));
    for (const [id, key, fallback] of [
      ["platformGuideNotificationsInfo", "platform.notificationsGuide", "Animated notifications and Achievements/SAN presets depend on the window backend. Progress and Platinum use the existing notification profiles and mute settings."],
      ["platformGuideMonitorInfo", "platform.monitorGuide", "Choose the notification and screenshot monitor in Notification → Notification Toggles. If unavailable, the first connected monitor is used. System notification placement is controlled by the desktop."],
    ]) {
      const node = document.getElementById(id), text = t(key, fallback);
      if (node && node.textContent !== text) node.textContent = text;
    }
    for (const select of document.querySelectorAll('select[id$="PresetDropdown"], #presetDropdown, #settings-presetDropdown')) {
      for (const option of select.options) if (!policy.presetSupported(option.value, host)) { hide(option); if (!option.disabled) option.disabled = true; }
      if (!policy.presetSupported(select.value, host) || select.selectedIndex < 0 && select.options.length) {
        select.value = [...select.options].find(option => option.value.toLowerCase() === "default")?.value || [...select.options].find(option => !option.disabled)?.value || "";
      }
    }
    const methods = document.getElementById("settings-progressNotificationMethodDropdown");
    for (const option of methods?.options || []) if (policy.progressMethod(option.value, host) !== option.value) { hide(option); if (!option.disabled) option.disabled = true; }
    if (methods) methods.value = policy.progressMethod(methods.value, host) || "animated";
  }
  applyVisibility();
  let sessionNote;
  const lock = (id, available) => {
    const control = document.getElementById(id);
    if (control && !available) {
      if (!control.disabled) control.disabled = true;
      control.title = t("platform.unavailable", "Not available on this operating system yet.");
    }
  };
  const folders = document.querySelector("#foldersTab .settings-section");
  const section = document.createElement("div"); section.className = "settings-section platform-source-settings";
  const title = document.createElement("h4"); title.textContent = t("platform.prefixes", "Wine / Proton prefixes");
  const hint = document.createElement("p"); hint.className = "settings-description";
  hint.textContent = t("platform.prefixHint", "Steam, Lutris, Heroic and Bottles prefixes are discovered at startup and on Rescan. Add a prefix manually if it is not found. Only achievement folders are monitored.");
  const actions = document.createElement("div"); actions.className = "folders-management-actions";
  const add = document.createElement("button"), refresh = document.createElement("button"); add.type = refresh.type = "button";
  add.textContent = t("platform.addPrefix", "Add prefix…"); refresh.textContent = t("platform.refreshSources", "Refresh sources");
  const result = document.createElement("p"); result.setAttribute("role", "status");
  const list = document.createElement("div");
  const manualTitle = document.createElement("h5"), manualList = document.createElement("div");
  async function render() {
    const state = await window.platformApi.sources(); list.replaceChildren(); manualList.replaceChildren();
    const contexts = Array.isArray(state?.contexts) ? state.contexts : [];
    const prefixes = Array.isArray(state?.prefixes) ? state.prefixes : [];
    result.textContent = t("platform.detectedPrefixes", "Detected contexts: {count}").replace("{count}", contexts.length);
    const manualLabel = t("platform.manualPrefixes", "Manually added prefixes");
    const kinds = { wine: "Wine", proton: "Steam / Proton", lutris: "Lutris", heroic: "Heroic", bottles: "Bottles", manual: manualLabel };
    for (const context of contexts) {
      const row = document.createElement("div"); row.className = "platform-prefix-row";
      const label = document.createElement("span"); label.textContent = context.root;
      const meta = document.createElement("small"); meta.textContent = [kinds[context.kind] || context.kind, context.user].filter(Boolean).join(" · ");
      row.append(label, meta); list.append(row);
    }
    manualTitle.textContent = manualLabel;
    manualTitle.hidden = prefixes.length === 0;
    for (const root of prefixes) {
      const row = document.createElement("div"); row.className = "platform-prefix-row";
      const label = document.createElement("span"); label.textContent = root;
      const remove = document.createElement("button"); remove.type = "button"; remove.textContent = t("remove", "Remove");
      remove.addEventListener("click", () => run(() => window.platformApi.removePrefix(root)));
      row.append(label, remove); manualList.append(row);
    }
  }
  let busy = false;
  async function run(operation) {
    if (busy) return;
    busy = true;
    add.disabled = refresh.disabled = true;
    try { const response = await operation(); if (response?.cancelled) return;
      if (response?.ok === false) throw new Error(response.reason || "Source refresh failed");
      await render(); document.getElementById("foldersRescanBtn")?.click();
    } catch (error) { result.textContent = error.message; }
    finally { busy = false; add.disabled = refresh.disabled = false; }
  }
  add.addEventListener("click", () => run(() => window.platformApi.addPrefix()));
  refresh.addEventListener("click", () => run(() => window.platformApi.refreshSources()));
  actions.append(add, refresh); section.append(title, hint, actions, result, list, manualTitle, manualList); folders?.append(section);
  if (host.platform === "linux") {
    sessionNote = document.createElement("p"); sessionNote.className = "settings-description"; sessionNote.setAttribute("role", "status");
    (document.querySelector("#notificationTab > div") || section).prepend(sessionNote);
    if (window.platformApi.decky) {
      const control = document.createElement("div"); control.className = "checkbox-control";
      const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.id = "settings-deckyIntegrationEnabled";
      toggle.checked = (await window.platformApi.decky()).enabled === true;
      const label = document.createElement("label"); label.htmlFor = toggle.id; label.dataset.i18n = "platform.decky.enable";
      label.textContent = t("platform.decky.enable", "Enable optional Decky integration");
      toggle.addEventListener("change", async () => {
        toggle.disabled = true;
        try { toggle.checked = (await window.platformApi.decky(toggle.checked)).enabled === true; }
        catch (error) { toggle.checked = !toggle.checked; result.textContent = error.message; }
        finally { toggle.disabled = false; }
      });
      control.append(toggle, label); section.append(control);
      const deckyHint = document.createElement("p"); deckyHint.className = "settings-description"; deckyHint.dataset.i18n = "platform.decky.hint";
      deckyHint.textContent = t("platform.decky.hint", "Requires the separate Achievements plugin for Decky Loader. Shares local achievement data and pins; no extra watchers are created.");
      section.append(deckyHint);
    }
    const prepareCapture = document.createElement("button"); prepareCapture.type = "button";
    prepareCapture.dataset.i18n = "platform.prepareCapture";
    prepareCapture.textContent = t("platform.prepareCapture", "Set up screen capture…");
    prepareCapture.addEventListener("click", async () => {
      prepareCapture.disabled = true;
      try {
        const response = await window.platformApi.prepareCapture();
        result.textContent = response?.ok ? t("platform.captureReady", "Screen capture check completed.") : response?.error || t("platform.captureDenied", "Screen capture was not allowed.");
      } catch (error) { result.textContent = error.message; }
      finally { prepareCapture.disabled = false; }
    });
    section.append(prepareCapture);
    const shortcuts = document.createElement("p"); shortcuts.className = "settings-description";
    shortcuts.dataset.i18n = "platform.overlayCommand";
    shortcuts.textContent = t("platform.overlayCommand", "If the overlay shortcut is unavailable, assign ~/.local/bin/achievements --toggle-overlay in your desktop's keyboard shortcut settings. Use the full home path if required by your desktop.");
    document.getElementById("shortcutsTab")?.append(shortcuts);
  }
  const note = document.createElement("p"); note.className = "settings-description";
  note.textContent = t("platform.recordsLibrary", "View existing clips from this folder in Captures or Show Record. Recording new clips is not available on this operating system yet.");
  if(!host.nativeRecorder)document.getElementById("settings-recordsTitle")?.closest("details")?.prepend(note);
  function apply() {
    linuxRecording?.refresh();
    macRecording?.refresh();
    window.LinuxNotificationControls?.refresh();
    if (sessionNote) sessionNote.textContent = host.nativeNotificationFallback
      ? t("platform.waylandNotifications", "Custom notification positions and overlay require X11/XWayland. System notifications are used in this session, without custom presets or automatic notification screenshots. Restart with --ozone-platform=x11 when XWayland is available.")
      : t("platform.x11Notifications", "Notifications use X11/XWayland for positioning. Fullscreen behavior still depends on the compositor.");
    applyVisibility();
    if (host.platform === "darwin") {
      const guide = document.getElementById("settings-macLoginItemsGuide");
      const instructions = t("platform.startup.macLoginItems", "To start Achievements when you log in, open System Settings → General → Login Items & Extensions. Under Open at Login, click + and add /Applications/Achievements.app. Enable Start in tray below to keep the main window hidden at startup.");
      if (guide && guide.textContent !== instructions) guide.textContent = instructions;
    }
    const label = document.querySelector('label[for="settings-startWindowsCheckbox"]');
    const text = t("platform.startWithSystem", "Start with the system");
    if (label && label.textContent !== text) { label.removeAttribute("data-i18n"); label.textContent = text; }
    title.textContent = t("platform.prefixes", "Wine / Proton prefixes");
    hint.textContent = t("platform.prefixHint", "Steam, Lutris, Heroic and Bottles prefixes are discovered at startup and on Rescan. Add a prefix manually if it is not found. Only achievement folders are monitored.");
    add.textContent = t("platform.addPrefix", "Add prefix…");
    refresh.textContent = t("platform.refreshSources", "Refresh sources");
    note.textContent = t("platform.recordsLibrary", "View existing clips from this folder in Captures or Show Record. Recording new clips is not available on this operating system yet.");
    for (const id of ["settings-recordBackendSelect", "settings-disableRecordCheckbox", "settings-replayCheck", "settings-enableHdrRecordsCheckbox"]) lock(id, host.nativeRecorder);
    lock("settings-enableHdrScreenshotsCheckbox", host.hdrCapture);
    lock("settings-overlayControllerSupportCheckbox", host.backgroundController && host.overlay !== false);
    lock("settings-disableScreenshotCheckbox", host.screenshot);
  }
  window.PlatformSettings = { refresh: apply, localize: () => { apply(); void render(); } };
  apply(); await render();
  // Settings hydration/localisation can update existing controls after boot.
  const observer = new MutationObserver(() => {
    applyVisibility();
    for (const id of ["settings-recordBackendSelect", "settings-disableRecordCheckbox", "settings-replayCheck", "settings-enableHdrRecordsCheckbox"]) lock(id, host.nativeRecorder);
    lock("settings-enableHdrScreenshotsCheckbox", host.hdrCapture);
    lock("settings-overlayControllerSupportCheckbox", host.backgroundController && host.overlay !== false);
    lock("settings-disableScreenshotCheckbox", host.screenshot);
  });
  observer.observe(document.getElementById("settingsMenu"), { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"] });
  window.addEventListener("pagehide", () => observer.disconnect(), { once: true });
})().catch(error => console.warn("platform:settings:init-failed", error.message));
