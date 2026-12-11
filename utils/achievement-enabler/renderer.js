"use strict";

window.AchievementEnablerView = { async mount(root, { enabler, onClose, isVisible }) {
const byId = id => root.getElementById(id);
const t = key => window.i18nUi.getString(`enabler.${key}`, key);
let state = null, ready = false, lastRun = "", lastSequence = 0;
let pendingAction = "";
let outputScrollFrame = 0;
let outputAvailable = false, copyingOutput = false;
let suppressedExitRun = null, pendingExitRun = null, destroyed = false;
const exclusiveActions = new Set(["download", "check", "check-adapters", "choose-game", "clear-game", "start"]);
const queued = [];
const terminal = new Terminal({ cols: 100, rows: 25, scrollback: 1500, fontFamily: "Consolas, monospace", fontSize: 13,
  disableStdin: true, scrollOnUserInput: false, cursorBlink: false, cursorInactiveStyle: "none",
  theme: { background: "#101923", foreground: "#e0eaf4" } });
terminal.open(byId("terminal"));
terminal.textarea.tabIndex = -1;
terminal.textarea.readOnly = true;
const fit = new FitAddon.FitAddon(); terminal.loadAddon(fit);
function fitTerminal() {
  if (!isVisible() || !byId("terminal").clientWidth || !byId("terminal").clientHeight) return;
  const buffer = terminal.buffer.active, line = buffer.viewportY, atBottom = line >= buffer.baseY;
  fit.fit();
  const cols = Math.min(240, Math.max(40, terminal.cols)), rows = Math.min(100, Math.max(10, terminal.rows));
  if (cols !== terminal.cols || rows !== terminal.rows) terminal.resize(cols, rows);
  if (!atBottom) {
    // xterm updates its viewport during the resize render. Restore afterwards,
    // rather than applying a second scroll delta against its old geometry.
    const run = lastRun;
    cancelAnimationFrame(outputScrollFrame);
    outputScrollFrame = requestAnimationFrame(() => {
      outputScrollFrame = 0;
      if (lastRun === run) terminal.scrollToLine(line);
    });
  }
}
const resizeObserver = new ResizeObserver(fitTerminal); resizeObserver.observe(byId("terminal"));
function showError(error) {
  byId("error").textContent = `${t("error")}: ${error?.message || error}`;
  byId("error").hidden = false;
}
function writeOutput(data) {
  if (!data) return;
  outputAvailable = true;
  byId("copyOutput").disabled = copyingOutput;
  terminal.write(data, hideExpectedSelfDeleteMessage);
}
function hideExpectedSelfDeleteMessage() {
  const run = state?.run;
  if (destroyed || !["finished", "warning"].includes(run?.status) || run.completionReason !== "upstream-self-delete" ||
      suppressedExitRun === lastRun || pendingExitRun === lastRun) return;
  const runId = lastRun;
  pendingExitRun = runId;
  // Wait for queued terminal output, including chunks flushed at process exit.
  terminal.write("", () => {
    if (pendingExitRun === runId) pendingExitRun = null;
    if (destroyed || lastRun !== runId || state.run.completionReason !== "upstream-self-delete" || !["finished", "warning"].includes(state.run.status)) return;
    const buffer = terminal.buffer.active;
    if (buffer.type !== "normal") return;
    for (let i = buffer.length - 1; i >= 0; i--) {
      const line = buffer.getLine(i), text = line?.translateToString(true).trim();
      if (!text) continue;
      // Only the standalone final CMD message is expected. Earlier occurrences
      // or any other error remain visible. Do not rewrite/replay the ANSI history.
      if (text !== "The batch file cannot be found." || line.isWrapped || i < buffer.baseY || i >= buffer.baseY + terminal.rows) return;
      suppressedExitRun = runId;
      terminal.write(`\x1b7\x1b[${i - buffer.baseY + 1};1H\x1b[2K\x1b8`);
      return;
    }
  });
}
function outputText() {
  const buffer = terminal.buffer.active, lines = [];
  for (let i = 0; i < buffer.length; i++) {
    const row = buffer.getLine(i), line = row?.translateToString(true) || "";
    if (row?.isWrapped && lines.length) lines[lines.length - 1] += line;
    else lines.push(line);
  }
  return lines.join("\n").trimEnd();
}
async function copyOutput(selection) {
  if (copyingOutput) return;
  const runId = lastRun;
  copyingOutput = true; byId("copyOutput").disabled = true; byId("copyOutputStatus").hidden = true;
  try {
    await new Promise(resolve => terminal.write("", resolve));
    if (lastRun !== runId) return;
    const text = selection ?? outputText();
    if (!text) return;
    await enabler.command("copy-output", { runId, text });
    if (lastRun === runId) byId("copyOutputStatus").hidden = false;
  } catch (error) { showError(error); }
  finally { copyingOutput = false; byId("copyOutput").disabled = !outputAvailable; }
}
byId("copyOutput").addEventListener("click", () => void copyOutput());
terminal.attachCustomKeyEventHandler(event => {
  if (event.type === "keydown" && (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "c" && terminal.hasSelection()) {
    event.preventDefault(); void copyOutput(terminal.getSelection()); return false;
  }
  return true;
});
function accountMessage(account) {
  const key = { ready: "accountReady", missing: "accountMissing", unreadable: "accountUnreadable",
    "username-missing": "accountIncomplete", "password-missing": "accountIncomplete" }[account?.status];
  return key ? t(key).replace("{line}", account.status === "username-missing" ? "1" : "2") : t("adaptersChecking");
}
function applyState(next) {
  const wasRunning = state?.run.status === "running" && state.run.runId === next.run.runId;
  state = next;
  if (next.run.runId !== lastRun) {
    lastRun = next.run.runId; lastSequence = 0; terminal.reset(); byId("answer").value = "";
    outputAvailable = false; byId("copyOutputStatus").hidden = true;
    suppressedExitRun = pendingExitRun = null;
  }
  byId("copyOutput").disabled = copyingOutput || !outputAvailable;
  const active = ["preparing", "running", "auxiliary"].includes(next.run.status);
  const busy = active || next.downloading || next.operation || !!pendingAction;
  const version = next.installed ? next.version : next.latest;
  byId("version").textContent = version || "";
  byId("version").hidden = !version;
  byId("version").title = version ? `${t(next.installed ? "installed" : "available")}: ${version}` : "";
  byId("download").hidden = next.installed && (!next.latest || next.latest === next.version);
  byId("download").textContent = t(next.installed ? "update" : "download");
  byId("download").disabled = busy || !next.supported;
  byId("check").disabled = busy;
  byId("files").disabled = !next.installed;
  const adaptersReady = next.adapterCheck?.ready === true;
  byId("checkAdapters").disabled = busy || !next.supported || !next.installed;
  byId("checkAccount").disabled = byId("checkAdapters").disabled;
  byId("accountFolder").disabled = busy || !next.supported || !next.installed;
  byId("choose").disabled = busy || !next.supported;
  byId("clearFolder").disabled = busy || !next.supported || !next.gameFolder;
  byId("start").disabled = busy || !next.supported || !next.installed || !adaptersReady || !next.gameFolder;
  byId("stop").disabled = !active && !next.downloading;
  byId("gameFolder").textContent = next.gameFolder || "";
  byId("gameFolder").title = next.gameFolder || "";
  byId("updateInfo").textContent = next.latest && next.latest !== next.version ? `${t("available")}: ${next.latest}` : next.installed ? t("installed") : "";
  byId("downloadProgress").hidden = !next.downloading;
  byId("downloadStep").dataset.complete = String(next.installed);
  byId("adapterStep").dataset.complete = String(adaptersReady);
  byId("adapterStep").dataset.ready = String(adaptersReady);
  const adapterMessage = !next.installed ? "downloadHelp" : ({ checking: "adaptersChecking", ready: "adaptersReady", missing: "adaptersMissing", failed: "adaptersCheckFailed", "account-required": "adapterAccountRequired" }[next.adapterCheck?.status] || "adaptersChooseGame");
  byId("adapterStatus").textContent = next.adapterCheck?.scope === "all" ? t("adaptersChooseGame") : t(adapterMessage);
  byId("start").title = adaptersReady ? "" : t(adapterMessage);
  const account = next.adapterCheck?.account;
  byId("accountStep").hidden = !next.installed;
  byId("accountStep").dataset.required = String(account?.required === true);
  byId("accountStep").dataset.ready = String(account?.ready === true);
  byId("accountStatus").textContent = accountMessage(account) + (account && next.adapterCheck?.scope === "game" && account.required === false ? " " + t("accountNotRequired") : "");
  byId("accountPath").textContent = account?.path || "";
  const detection = next.adapterCheck?.detection;
  const hasGameDetection = !!next.gameFolder && next.adapterCheck?.scope === "game" && !!detection;
  const target = hasGameDetection && !next.adapterCheck.ambiguous
    ? (next.adapterCheck.adapters || []).filter(adapter => adapter.selected).map(adapter => adapter.name).join(" · ") : "";
  byId("adapterTarget").textContent = target ? t("gameAdapter").replace("{adapter}", target) : "";
  byId("adapterTarget").hidden = !byId("adapterTarget").textContent;
  byId("gameDetection").hidden = !hasGameDetection;
  const detectedFiles = hasGameDetection ? [...new Map([
    ...(detection.evidence || []).flatMap(item => item.files || []), ...(detection.steamFiles || []), ...(detection.gogInfoFiles || []),
  ].map(file => [file.replace(/\\/g, "/").toLowerCase(), file])).values()] : [];
  const gameRoot = (detection?.gameFolder || next.gameFolder || "").replace(/\\/g, "/").replace(/\/$/, "") + "/";
  byId("gameDetectedFiles").replaceChildren(...detectedFiles.map(file => {
    const item = document.createElement("li"), code = document.createElement("code"), normalized = file.replace(/\\/g, "/");
    code.textContent = normalized.toLowerCase().startsWith(gameRoot.toLowerCase()) ? file.slice(gameRoot.length) : file;
    code.title = file; item.append(code); return item;
  }));
  byId("gameDetectedFiles").hidden = !detectedFiles.length;
  byId("gameNoDetectedFiles").hidden = !hasGameDetection || !!detectedFiles.length;
  byId("adapterAmbiguity").hidden = !hasGameDetection || next.adapterCheck.ambiguous !== true;
  const adapterList = byId("adapterNames");
  adapterList.replaceChildren(...(next.adapterCheck?.availableAdapters || next.adapterCheck?.adapters || []).map(adapter => {
    const item = document.createElement("li"), name = document.createElement("span"), status = document.createElement("span");
    name.textContent = adapter.name;
    const missing = adapter.missing || [];
    const key = adapter.error ? "adaptersCheckFailed" : missing.length ? "adapterFilesMissing" : adapter.accountRequired && !account?.ready ? "adapterAccountRequired" : "adapterAvailable";
    status.textContent = t(key); status.className = "ae-adapter-state";
    item.dataset.ready = String(adapter.ready === true); item.dataset.selected = String(adapter.selected === true && !next.adapterCheck?.ambiguous);
    const detection = next.adapterCheck?.detection;
    const evidence = [...(detection?.evidence?.find(item => item.adapter === adapter.id)?.files || []),
      ...(adapter.id === "steam_coldclient" ? detection?.steamFiles || [] : [])];
    item.title = [adapter.error, ...missing, ...evidence].filter(Boolean).join("\n"); item.append(name, status); return item;
  }));
  adapterList.hidden = !adapterList.childElementCount;
  const missingList = byId("adapterMissing");
  missingList.replaceChildren(...(next.adapterCheck?.missing || []).map(file => {
    const item = document.createElement("li"); item.textContent = file; return item;
  }));
  missingList.hidden = !missingList.childElementCount;
  byId("status").textContent = !next.supported ? t("unsupported") : t(next.downloading ? "downloading" : next.run.status);
  root.querySelector(".ae-session").dataset.result = next.run.status;
  const knownReasons = new Set(["gseTools", "credentials", "requirements", "download", "write", "adapter"]);
  byId("resultReason").hidden = !knownReasons.has(next.run.resultReason);
  byId("resultReason").textContent = knownReasons.has(next.run.resultReason) ? t(`reason.${next.run.resultReason}`) : "";
  root.querySelector(".ae-session").setAttribute("aria-busy", String(active));
  for (const element of root.querySelectorAll("#answerForm input,#answerForm button,[data-key]")) element.disabled = next.run.status !== "running";
  if (next.run.error) showError(next.run.error);
  else if (next.adapterCheck?.status === "failed" && next.adapterCheck.error) showError(next.adapterCheck.error);
  // The always-visible view may already be fitted before the new PTY starts.
  // Send its current size even if no subsequent browser resize occurs.
  if (next.run.status === "running" && !wasRunning) syncTerminalSize();
  hideExpectedSelfDeleteMessage();
}
async function action(name, payload) {
  const exclusive = exclusiveActions.has(name);
  if (exclusive && pendingAction) return null;
  if (exclusive) { pendingAction = name; if (state) applyState(state); }
  byId("error").hidden = true;
  try {
    const result = await enabler.command(name, payload);
    if (result && typeof result === "object" && result.run) applyState(result);
    return result;
  } catch (error) { showError(error); return null; }
  finally { if (exclusive) { pendingAction = ""; if (state) applyState(state); } }
}
function event(message) {
  if (!ready) { queued.push(message); return; }
  if (message.type === "state") applyState(message.payload);
  if (message.type === "error") showError(message.payload.error);
  if (message.type === "download") {
    const { received, total } = message.payload;
    byId("downloadProgress").hidden = false;
    if (total > 0) byId("downloadProgress").value = Math.min(100, received / total * 100);
    else byId("downloadProgress").removeAttribute("value");
  }
  if (message.type === "output") {
    const payload = message.payload;
    if (payload.runId !== lastRun || payload.sequence <= lastSequence) return;
    lastSequence = payload.sequence;
    writeOutput(payload.data);
  }
}
const unsubscribe = enabler.subscribe(event);
for (const [id, name] of Object.entries({ download: "download", check: "check", checkAdapters: "check-adapters", checkAccount: "check-adapters", accountFolder: "open-account-folder", files: "open-folder", instructions: "instructions", reportIssue: "report-issue", choose: "choose-game", clearFolder: "clear-game", start: "start", stop: "stop" })) {
  byId(id).addEventListener("click", () => void action(name));
}
byId("hideAnswer").addEventListener("change", event => { byId("answer").type = event.target.checked ? "password" : "text"; });
async function input(text, raw = false) {
  if (state?.run.status !== "running") return false;
  return await action("input", { runId: state.run.runId, text, raw }) === true;
}
let sendingAnswer = false;
async function sendAnswer() {
  if (sendingAnswer || state?.run.status !== "running") return;
  sendingAnswer = true;
  const field = byId("answer"), text = field.value;
  try {
    if (await input(`${text}\r`)) {
      if (field.value === text) field.value = "";
    }
  } finally { sendingAnswer = false; }
}
byId("answerForm").addEventListener("submit", event => {
  event.preventDefault(); void sendAnswer();
});
for (const button of root.querySelectorAll("[data-key]")) button.addEventListener("click", () => {
  if (state?.run.status !== "running") return;
  const field = byId("answer");
  field.value = button.dataset.key;
  field.focus({ preventScroll: true });
  field.setSelectionRange(field.value.length, field.value.length);
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
});
// disableStdin blocks typing/paste. Keep terminal protocol replies (for example
// cursor-position reports) working for ConPTY without allowing direct answers.
terminal.onData(data => void input(data, true));
function syncTerminalSize() {
  if (state?.run.status === "running") void enabler.command("resize", { runId: state.run.runId, cols: terminal.cols, rows: terminal.rows }).catch(showError);
}
terminal.onResize(syncTerminalSize);
byId("closePanel").addEventListener("click", onClose);
root.addEventListener("keydown", event => {
  if (event.isComposing) { event.stopPropagation(); return; }
  if (event.repeat && event.key === "Enter") event.preventDefault();
  if (event.key === "Escape") {
    event.preventDefault(); onClose();
  }
  if (event.key === "Tab") {
    const items = [...root.querySelectorAll('button,input,summary,textarea,[tabindex]')].filter(isFocusable);
    const first = items[0], last = items[items.length - 1];
    if (items.length && (!root.activeElement || (event.shiftKey ? root.activeElement === first : root.activeElement === last))) {
      event.preventDefault();
      const target = event.shiftKey ? last : first;
      target.focus({ preventScroll: true }); target.scrollIntoView({ block: "nearest" });
    }
  }
  event.stopPropagation();
});

// The embedded panel owns input only while visible.
const controller = window.AchievementsMainControllerNavigation.createInputSession();
let previous = [], nextMove = 0, animationFrame = 0;
function isFocusable(el) {
  if (el.disabled || el.tabIndex < 0 || !el.getClientRects().length) return false;
  const closedDetails = el.closest("details:not([open])");
  return !closedDetails || closedDetails.querySelector("summary")?.contains(el);
}
const focusables = () => [...root.querySelectorAll("button,input,summary")].filter(el => isFocusable(el) && !el.closest(".xterm"));
for (const type of ["pointerdown", "wheel", "keydown"]) root.addEventListener(type, event => { if (event.isTrusted) { controller.noteManualInput(); previous = []; } }, { capture: true, passive: true });
function moveFocus(direction) {
  const items = focusables(); if (!items.length) return;
  const index = items.indexOf(root.activeElement);
  const target = items[index < 0 ? direction < 0 ? items.length - 1 : 0 : (index + direction + items.length) % items.length];
  target.focus({ preventScroll: true }); target.scrollIntoView({ block: "nearest" });
}
function pollController(now) {
  animationFrame = 0;
  if (!isVisible()) return;
  if (!document.hasFocus() || document.visibilityState === "hidden") { controller.suspend(); previous = []; animationFrame = requestAnimationFrame(pollController); return; }
  const sample = controller.sample(navigator.getGamepads?.() || [], now);
  if (sample.ready) {
    const buttons = sample.pad.buttons.map(button => button.pressed);
    if (buttons[1] && !previous[1]) onClose();
    else if (buttons[0] && !previous[0]) root.activeElement?.click();
    if (!isVisible()) return;
    const direction = buttons[12] || sample.pad.axes[1] < -.4 ? -1 : buttons[13] || sample.pad.axes[1] > .4 ? 1 : 0;
    if (direction && now >= nextMove) { moveFocus(direction); nextMove = now + 180; }
    if (!direction) nextMove = 0;
    root.querySelector("main").scrollTop += window.AchievementsMainControllerNavigation.scrollDelta(sample.pad.axes[3], sample.elapsedSeconds);
    previous = buttons;
  } else previous = [];
  animationFrame = requestAnimationFrame(pollController);
}

function refreshAppearance() {
  const buffer = terminal.buffer.active, line = buffer.viewportY, atBottom = line >= buffer.baseY;
  for (const [selector, attribute] of [["[data-i18n]", null], ["[data-i18n-aria-label]", "aria-label"], ["[data-i18n-title]", "title"]]) {
    for (const el of root.querySelectorAll(selector)) {
      const key = el.getAttribute(attribute ? "data-i18n-" + attribute : "data-i18n");
      const value = window.i18nUi.getString(key, el.textContent);
      if (attribute) el.setAttribute(attribute, value); else el.textContent = value;
    }
  }
  byId("answer").placeholder = t("answer");
  const style = getComputedStyle(root.host);
  terminal.options.theme = { background: style.getPropertyValue("--app-input-bg").trim() || "#101923",
    foreground: style.getPropertyValue("--app-text").trim() || "#e0eaf4",
    cursor: style.getPropertyValue("--app-accent").trim() || "#82d9f1" };
  if (state) applyState(state);
  if (!atBottom) terminal.scrollToLine(line);
}
const themeObserver = new MutationObserver(refreshAppearance);
for (const element of [document.documentElement, document.body]) themeObserver.observe(element, { attributes: true, attributeFilter: ["class", "style", "data-theme", "data-app-theme-id", "lang"] });

try {
  const bootstrap = await enabler.command("bootstrap");
  refreshAppearance();
  byId("answer").placeholder = t("answer");
  applyState(bootstrap.state);
  lastSequence = bootstrap.outputSequence;
  writeOutput(bootstrap.transcript || "");
  ready = true;
  for (const message of queued.splice(0)) event(message);
  if (!state.downloading && !["preparing", "running", "auxiliary"].includes(state.run.status)) void action("check");
  animationFrame = requestAnimationFrame(pollController);
  return { refreshAppearance, suspend() { controller.suspend(); previous = []; cancelAnimationFrame(animationFrame); animationFrame = 0; },
    focus() { refreshAppearance(); fitTerminal(); byId("closePanel").focus({ preventScroll: true });
      if (!pendingAction && state?.installed && state.supported && !state.downloading && !["preparing", "running", "auxiliary"].includes(state.run.status)) void action("check-adapters");
      if (!animationFrame) animationFrame = requestAnimationFrame(pollController); },
    destroy() { destroyed = true; unsubscribe(); cancelAnimationFrame(animationFrame); cancelAnimationFrame(outputScrollFrame); resizeObserver.disconnect(); themeObserver.disconnect(); terminal.dispose(); } };
} catch (error) { destroyed = true; unsubscribe(); cancelAnimationFrame(outputScrollFrame); resizeObserver.disconnect(); themeObserver.disconnect(); terminal.dispose(); throw error; }
} };
