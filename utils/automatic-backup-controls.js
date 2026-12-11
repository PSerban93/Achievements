"use strict";
(() => {
  async function attach() {
    const host = document.querySelector("#backupRestoreTab .settings-data-tab-inner");
    if (!host || !window.api?.getAutomaticBackupStatus || document.getElementById("settings-automaticBackup")) return;
    const model = window.AutomaticBackupSettings;
    const prefs = await window.api.loadPreferences();
    const t = (key, fallback = key) => window.i18nUi?.getString(`automaticBackup.${key}`, fallback) || fallback;
    const fields = {}, days = [], controls = [], rows = {};
    let saved = model.normalize(prefs.automaticBackup), queue = Promise.resolve(), edit = 0, request = false;
    let state = {}, message = null, checking = false, timer = null, closed = false;
    const section = document.createElement("section"); section.id = "settings-automaticBackup";
    section.className = "settings-section automatic-backup-controls";
    function label(node, key, fallback) { node.dataset.i18n = `automaticBackup.${key}`; node.textContent = t(key, fallback); }
    const heading = document.createElement("h4"); label(heading, "title", "Automatic backups");
    const hint = document.createElement("p"); hint.className = "hint";
    label(hint, "description", "Backs up the same profile data as Export Backup while Achievements is running, including in the tray. Game saves and captures are not included. Missed runs are performed once after the app is available again.");
    const header = document.createElement("div"); header.className = "automatic-backup-header"; header.append(heading);
    section.append(header, hint);
    function field(key, type, title, options = []) {
      const row = document.createElement("div"), text = document.createElement("label"), input = document.createElement(type === "select" ? "select" : "input");
      row.className = type === "checkbox" ? "checkbox-control" : "settings-control";
      input.id = `settings-autoBackup-${key}`; text.htmlFor = input.id; label(text, title);
      if (type !== "select") input.type = type;
      for (const value of options) { const option = document.createElement("option"); option.value = value; label(option, value); input.append(option); }
      if (type === "number") { input.min = "1"; input.max = key === "keep" ? "365" : "720"; input.step = "1"; }
      if (type === "checkbox") row.append(input, text); else row.append(text, input);
      if (type === "date" || type === "time") {
        const picker = document.createElement("div"), icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        picker.className = "automatic-backup-picker";
        icon.setAttribute("viewBox", "0 0 24 24"); icon.setAttribute("aria-hidden", "true"); icon.setAttribute("focusable", "false");
        icon.innerHTML = type === "date"
          ? '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M8 15h2m4 0h2m-8 3h2"/>'
          : '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>';
        input.replaceWith(picker); picker.append(input, icon);
      }
      fields[key] = input; controls.push(input); rows[key] = row; section.append(row);
      input.addEventListener("change", persist);
      return input;
    }
    field("enabled", "checkbox", "enabled");
    const directory = field("directory", "text", "location"); directory.readOnly = true;
    directory.dataset.i18nPlaceholder = "automaticBackup.choose"; directory.placeholder = t("choose");
    const browse = document.createElement("button"); browse.type = "button"; browse.id = "settings-autoBackup-choose"; label(browse, "choose");
    const pathRow = document.createElement("div"); pathRow.className = "automatic-backup-directory";
    directory.replaceWith(pathRow); pathRow.append(directory, browse);
    field("frequency", "select", "frequency", ["daily", "weekly", "interval"]);
    field("intervalHours", "number", "hours");
    field("startDate", "date", "startDate"); field("time", "time", "time");
    const week = document.createElement("fieldset"); week.className = "automatic-backup-days";
    const legend = document.createElement("legend"); label(legend, "days"); week.append(legend);
    const dayOptions = document.createElement("div"); dayOptions.className = "automatic-backup-day-options"; week.append(dayOptions);
    for (const day of [1, 2, 3, 4, 5, 6, 0]) {
      const text = document.createElement("label"), input = document.createElement("input"), caption = document.createElement("span");
      text.className = "automatic-backup-day";
      input.type = "checkbox"; input.id = `settings-autoBackup-day-${day}`; input.value = String(day); input.addEventListener("change", persist);
      text.append(input, caption); dayOptions.append(text); days.push({ day, input, caption, label: text }); controls.push(input);
    }
    section.append(week);
    field("keep", "number", "keep"); field("postponeWhilePlaying", "checkbox", "postpone");
    header.append(rows.enabled);
    function group(className, nodes) {
      const container = document.createElement("div"); container.className = `automatic-backup-group ${className}`;
      container.append(...nodes); section.append(container); return container;
    }
    group("automatic-backup-destination", [rows.directory]);
    const schedule = group("automatic-backup-schedule", [rows.frequency, rows.intervalHours]);
    const start = document.createElement("div"); start.className = "automatic-backup-start";
    start.append(rows.startDate, rows.time); schedule.append(start, week);
    group("automatic-backup-retention", [rows.keep, rows.postponeWhilePlaying]);
    const nowButton = document.createElement("button"); nowButton.type = "button"; nowButton.id = "settings-autoBackup-now"; label(nowButton, "now");
    const status = document.createElement("p"); status.className = "settings-data-status automatic-backup-status"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const footer = document.createElement("div"); footer.className = "automatic-backup-footer"; footer.append(nowButton, status);
    section.append(footer); host.insertBefore(section, host.querySelector("section"));
    const localeCodes = { english: "en", romanian: "ro", russian: "ru", french: "fr", german: "de", italian: "it", spanish: "es", latam: "es-419", portuguese: "pt", brazilian: "pt-BR", dutch: "nl", polish: "pl", turkish: "tr", ukrainian: "uk", czech: "cs", danish: "da", finnish: "fi", norwegian: "nb", swedish: "sv", hungarian: "hu", greek: "el", bulgarian: "bg", arabic: "ar", japanese: "ja", koreana: "ko", schinese: "zh-CN", tchinese: "zh-TW", thai: "th", vietnamese: "vi", indonesian: "id" };
    function date(value) {
      if (!value) return t("never");
      try { return new Date(value).toLocaleString(localeCodes[document.getElementById("appLanguageSelect")?.value || prefs.uiLanguage] || "en"); }
      catch { return new Date(value).toISOString(); }
    }
    const format = (key, params) => Object.entries(params).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, () => String(value)), t(key));
    function render() {
      rows.intervalHours.hidden = fields.frequency.value !== "interval"; week.hidden = fields.frequency.value !== "weekly";
      const running = request || state.running;
      for (const input of controls) input.disabled = !!running;
      browse.disabled = !!running;
      nowButton.disabled = !!running || !fields.directory.value || !state.confirmed;
      const weekdays = t("weekdays", "Mon|Tue|Wed|Thu|Fri|Sat|Sun").split("|");
      week.classList.toggle("has-long-day-names", weekdays.some(day => day.length > 4));
      days.forEach((entry, index) => {
        entry.caption.textContent = weekdays[index] || String(entry.day);
        const fullDay = new Date(2026, 10, 16 + index).toLocaleDateString(localeCodes[document.getElementById("appLanguageSelect")?.value || prefs.uiLanguage] || "en", { weekday: "long" });
        entry.input.setAttribute("aria-label", fullDay); entry.label.title = fullDay;
      });
      const key = message?.code === "busy" ? "busy" : message?.code === "playing" ? "playing" : message?.code === "inside-profile" ? "insideProfile" : message?.code === "destination" ? "destination"
        : message ? "failed" : state.running || request ? state.phase === "verifying" ? "verifying" : "running"
        : state.phase === "failed" ? "failed" : state.phase === "success" ? "success" : !fields.enabled.checked ? "disabled"
        : !state.confirmed || state.reason === "destination" ? "destination"
        : state.reason === "playing" ? "playing" : state.reason === "busy" ? "busy" : "idle";
      const lines = [t(key) + (running && state.progress ? ` ${Math.round(state.progress)}%` : ""),
        format("last", { date: date(state.lastSuccess?.at) }), format("next", { date: fields.enabled.checked ? date(state.retryAt || state.nextRun) : t("never") })];
      if (message?.error || state.error) lines.push(message?.error || state.error);
      if (state.retentionError) lines.push(t("retentionFailed"));
      if (state.lastSuccess?.filePath) lines.push(state.lastSuccess.filePath);
      status.replaceChildren(...lines.map((line, index) => {
        const item = document.createElement("span"); item.textContent = `${line}\n`;
        item.className = index === 0 ? "automatic-backup-status-heading" : "automatic-backup-status-detail";
        if (line === state.lastSuccess?.filePath) { item.className = "automatic-backup-status-file"; item.title = line; item.dir = "ltr"; }
        return item;
      }));
      status.classList.toggle("settings-data-status-error", !!message || state.phase === "failed");
    }
    function apply(value) {
      for (const [key, input] of Object.entries(fields)) {
        if (input.type === "checkbox") input.checked = value[key]; else input.value = String(value[key]);
      }
      directory.title = value.directory;
      for (const entry of days) entry.input.checked = value.weekdays.includes(entry.day);
      render();
    }
    function read() {
      return model.normalize({ ...Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.type === "checkbox" ? input.checked : input.value])), weekdays: days.filter(entry => entry.input.checked).map(entry => entry.day) });
    }
    function persist() {
      const value = read(), revision = ++edit;
      message = null;
      queue = queue.catch(() => {}).then(async () => {
        await window.api.savePreferences({ automaticBackup: value });
        saved = value;
        if (revision === edit) apply(value);
      }).catch(error => {
        if (revision === edit) { message = { code: "failed", error: error.message }; apply(saved); }
      });
      void queue.then(refresh); render();
      return queue;
    }
    async function refresh() {
      if (checking || closed) return;
      checking = true;
      try { state = await window.api.getAutomaticBackupStatus(); render(); }
      catch (error) { message = { code: "failed", error: error.message }; render(); }
      finally { checking = false; }
    }
    browse.addEventListener("click", async () => {
      browse.disabled = true;
      try {
        await queue;
        const result = await window.api.chooseAutomaticBackupDirectory();
        if (result.canceled) return;
        if (!result.ok) { message = result; return; }
        directory.value = result.directory; state.confirmed = true; await persist();
      } catch (error) { message = { code: "failed", error: error.message }; }
      finally { render(); }
    });
    nowButton.addEventListener("click", async () => {
      request = true; message = null; render();
      try { await queue; if (message) return; const result = await window.api.runAutomaticBackup(); if (!result.ok) message = result; }
      catch (error) { message = { code: "failed", error: error.message }; }
      finally { request = false; await refresh(); render(); }
    });
    function visibility() {
      clearInterval(timer); timer = null;
      if (!document.getElementById("settingsMenu")?.classList.contains("hidden")) { void refresh(); timer = setInterval(refresh, 3000); }
    }
    const observer = new MutationObserver(visibility); observer.observe(document.getElementById("settingsMenu"), { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("i18n:applied", render);
    window.addEventListener("pagehide", () => { closed = true; observer.disconnect(); clearInterval(timer); window.removeEventListener("i18n:applied", render); }, { once: true });
    window.i18nUi?.applyLocaleStrings(window.i18nUi.getStrings() || {}, section);
    apply(saved); void refresh(); visibility();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { void attach().catch(error => console.warn("automatic-backup:controls", error.message)); }, { once: true });
  else void attach().catch(error => console.warn("automatic-backup:controls", error.message));
})();
