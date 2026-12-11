(function (root) {
  "use strict";
  async function attach() {
    if (root.platformApi?.platform !== "darwin") return { refresh() {} };
    const doc = root.document, api = root.platformApi, fields = new Map(), labels = [];
    const t = (key, fallback) => {
      const value = root.i18nUi?.getString(key, fallback);
      return typeof value === "string" && value && value !== key ? value : fallback;
    };
    let prefs = await root.api.loadPreferences(), revision = 0, busy = false;
    const box = doc.createElement("div"); box.className = "macos-recording-controls";
    function label(node, key, fallback) { labels.push({ node, key, fallback }); node.dataset.i18n = key; node.textContent = t(key, fallback); }
    const title = doc.createElement("h4"), hint = doc.createElement("p"), status = doc.createElement("p");
    label(title, "platform.mac.recorder", "Built-in macOS recorder");
    label(hint, "platform.mac.recordHint", "Records the notification monitor and system audio using Apple hardware encoding. Allow screen recording in System Settings before playing. Clips use SDR MP4.");
    hint.className = status.className = "settings-description"; status.setAttribute("role", "status"); status.setAttribute("data-i18n-dynamic", "");
    function showStatus(key, fallback, details = "") {
      const text = doc.createElement("span"); text.dataset.i18n = key; text.textContent = t(key, fallback);
      status.replaceChildren(text); if (details) status.append(doc.createTextNode(details));
    }
    box.append(title, hint);
    const defaults = { macRecordingEnabled: false, macRecordFps: 30, macRecordBeforeSeconds: 10, macRecordAfterSeconds: 10, macRecordMaxWidth: 1920 };
    function field(key, textKey, fallback, type, options) {
      const row = doc.createElement("div"), text = doc.createElement("label"), input = doc.createElement(type === "select" ? "select" : "input");
      input.id = `settings-${key}`; text.htmlFor = input.id; label(text, textKey, fallback);
      row.className = type === "checkbox" ? "checkbox-control" : "settings-control";
      if (type !== "select") input.type = type;
      if (type === "number") { input.min = "0"; input.max = "60"; input.step = "1"; input.style.width = "90px"; }
      for (const value of options || []) { const option = doc.createElement("option"); option.value = String(value); option.textContent = `${value} ${key === "macRecordFps" ? "FPS" : "px"}`; input.append(option); }
      if (type === "checkbox") { input.checked = prefs[key] === true; row.append(input, text); }
      else { input.value = String(prefs[key] ?? defaults[key]); row.append(text, input); }
      input.addEventListener("change", async () => {
        ++revision; input.disabled = true;
        try { prefs = { ...prefs, ...await root.api.savePreferences({ [key]: type === "checkbox" ? input.checked : Number(input.value) }) }; }
        catch (error) { status.textContent = error.message; }
        finally { input.disabled = false; update(); }
      });
      fields.set(key, input); box.append(row);
    }
    function update() { for (const [key, input] of fields) input.type === "checkbox" ? input.checked = prefs[key] === true : input.value = String(prefs[key] ?? defaults[key]); }
    field("macRecordingEnabled", "platform.linux.enable", "Enable recording", "checkbox");
    field("macRecordFps", "label.settings-recordFps", "Recording FPS:", "select", [30, 60]);
    field("macRecordBeforeSeconds", "recordReplay.before", "Seconds before the notification:", "number");
    field("macRecordAfterSeconds", "recordReplay.after", "Seconds after the notification:", "number");
    field("macRecordMaxWidth", "platform.linux.width", "Maximum recording width", "select", [1280, 1920, 2560, 3840]);
    const actions = doc.createElement("div"), check = doc.createElement("button"), test = doc.createElement("button");
    actions.className = "folders-management-actions"; check.type = test.type = "button";
    label(check, "platform.linux.check", "Check recording setup"); label(test, "platform.linux.testRecord", "Save a test recording"); actions.append(check, test);
    const video = doc.createElement("video"), saved = doc.createElement("div"), file = doc.createElement("code"), reveal = doc.createElement("button");
    video.controls = true; video.preload = "metadata"; video.hidden = true; video.style.cssText = "display:none;max-width:100%;max-height:300px";
    saved.hidden = true; file.style.overflowWrap = "anywhere"; reveal.type = "button"; label(reveal, "enabler.openFolder", "Open folder"); saved.append(file, doc.createElement("br"), reveal);
    reveal.addEventListener("click", async () => { try { const result = await api.revealRecorderTest(); if (!result.ok) status.textContent = result.error || result.code; } catch (error) { status.textContent = error.message; } });
    async function inspect(recordTest) {
      if (busy) return; busy = true; check.disabled = test.disabled = true; for (const input of fields.values()) input.disabled = true;
      showStatus("platform.linux.checking", "Checking screen capture…");
      if (recordTest) { video.pause(); video.hidden = true; video.style.display = "none"; saved.hidden = true; }
      try {
        const result = await api.checkRecorder(recordTest);
        if (result.code === "recorder-session-active") showStatus("platform.linux.testSessionActive", "Close the active config or turn off recording before saving a test recording.");
        else if (result.ok) showStatus("platform.linux.ready", "Recorder ready", ": " + (result.encoder || "") + " · " + (result.width || "") + "×" + (result.height || "") + " · " + (result.fps || "") + " FPS");
        else showStatus("platform.linux.failed", "Recorder not ready", ": " + (result.error || result.code || ""));
        if (result.testUrl) { video.src = result.testUrl; video.hidden = false; video.style.display = "block"; file.textContent = result.testPath; saved.hidden = false; }
      } catch (error) { status.textContent = error.message; }
      finally { busy = false; check.disabled = test.disabled = false; for (const input of fields.values()) input.disabled = false; }
    }
    check.addEventListener("click", () => void inspect(false)); test.addEventListener("click", () => void inspect(true));
    box.append(actions, status, video, saved);
    const section = doc.getElementById("settings-recordsControls"); section?.insertBefore(box, section.querySelector("summary")?.nextSibling || null);
    doc.addEventListener("visibilitychange", () => { if (doc.hidden) video.pause(); });
    return { refresh() {
      for (const { node, key, fallback } of labels) node.textContent = t(key, fallback);
      const request = ++revision; if (box.contains(doc.activeElement)) return;
      void root.api.loadPreferences().then(value => { if (request === revision) { prefs = value; update(); } }).catch(error => { status.textContent = error.message; });
    } };
  }
  root.AchievementsMacRecording = { attach };
})(globalThis);
