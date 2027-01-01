"use strict";

// Keeps the dashboard's full-screen page above the running game and silences that game
// while the page is in front, like the system menu of a console. Windows only.
const fs = require("node:fs");
const path = require("node:path");

const PAGE_TITLE = "Achievements Dashboard";
const PAGE_ADDRESS = "achievements-dashboard:open";
const PAGE_EXECUTABLE = "achievementsdashboard.exe";
// Full-screen windows that are never the game.
const NOT_A_GAME = new Set([
  PAGE_EXECUTABLE, "achievements.exe", "electron.exe", "explorer.exe", "gamebar.exe",
  "applicationframehost.exe", "textinputhost.exe", "shellexperiencehost.exe",
  "searchhost.exe", "startmenuexperiencehost.exe", "lockapp.exe",
]);
const POLL_MS = 120;
// How long a page that was just opened may take to reach the foreground.
const START_GRACE_MS = 5000;
// Game Bar hands the input back to the previous window while it closes, a moment after the page
// appeared: the page counts as open only once it has stayed in front for this long.
const SETTLE_MS = 1500;
// A page opened from Game Bar can stay hidden, without content, until something else opens it again.
const HIDDEN_MS = 200;
const REOPEN_MS = 800;
const REPORT_MS = 600;

function loadNative() {
  const k = require("koffi");
  const user32 = k.load("user32.dll"), kernel32 = k.load("kernel32.dll");
  const ole32 = k.load("ole32.dll"), dwmapi = k.load("dwmapi.dll"), shell32 = k.load("shell32.dll");
  const f = {
    foreground: user32.func("intptr_t __stdcall GetForegroundWindow()"),
    top: user32.func("intptr_t __stdcall GetTopWindow(intptr_t parent)"),
    next: user32.func("intptr_t __stdcall GetWindow(intptr_t window, uint32_t command)"),
    findChild: user32.func("intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 name, str16 title)"),
    visible: user32.func("int __stdcall IsWindowVisible(intptr_t window)"),
    minimized: user32.func("int __stdcall IsIconic(intptr_t window)"),
    className: user32.func("int __stdcall GetClassNameW(intptr_t window, _Out_ uint16_t *text, int size)"),
    pid: user32.func("uint32_t __stdcall GetWindowThreadProcessId(intptr_t window, _Out_ uint32_t *pid)"),
    rect: user32.func("int __stdcall GetWindowRect(intptr_t window, _Out_ int32_t *rect)"),
    monitor: user32.func("intptr_t __stdcall MonitorFromWindow(intptr_t window, uint32_t flags)"),
    monitorInfo: user32.func("int __stdcall GetMonitorInfoW(intptr_t monitor, _Inout_ uint32_t *info)"),
    place: user32.func("int __stdcall SetWindowPos(intptr_t window, intptr_t after, int x, int y, int w, int h, uint32_t flags)"),
    title: user32.func("int __stdcall GetWindowTextW(intptr_t window, _Out_ uint16_t *text, int size)"),
    key: user32.func("void __stdcall keybd_event(uint8_t key, uint8_t scan, uint32_t flags, uintptr_t extra)"),
    mouse: user32.func("void __stdcall mouse_event(uint32_t flags, uint32_t x, uint32_t y, uint32_t data, uintptr_t extra)"),
    threadInfo: user32.func("int __stdcall GetGUIThreadInfo(uint32_t thread, _Inout_ uint8_t *info)"),
    setForeground: user32.func("int __stdcall SetForegroundWindow(intptr_t window)"),
    switchTo: user32.func("void __stdcall SwitchToThisWindow(intptr_t window, int restore)"),
    cloaked: dwmapi.func("int __stdcall DwmGetWindowAttribute(intptr_t window, uint32_t attribute, _Out_ uint32_t *value, uint32_t size)"),
    open: kernel32.func("intptr_t __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)"),
    close: kernel32.func("int __stdcall CloseHandle(intptr_t handle)"),
    image: kernel32.func("int __stdcall QueryFullProcessImageNameW(intptr_t process, uint32_t flags, _Out_ uint16_t *text, _Inout_ uint32_t *size)"),
    execute: shell32.func("intptr_t __stdcall ShellExecuteW(intptr_t owner, str16 verb, str16 file, str16 parameters, str16 directory, int show)"),
    init: ole32.func("int __stdcall CoInitializeEx(void *reserved, uint32_t mode)"),
    create: ole32.func("int __stdcall CoCreateInstance(const uint8_t *id, void *outer, uint32_t context, const uint8_t *iid, _Out_ void **result)"),
  };

  const text = (read) => {
    const buffer = new Uint16Array(1024);
    const length = read(buffer);
    return length > 0 ? String.fromCharCode(...buffer.subarray(0, length)) : "";
  };
  const pidOf = (window) => { const out = [0]; f.pid(window, out); return out[0]; };
  const executableOf = (pid) => {
    const handle = f.open(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, 0, pid);
    if (!handle) return "";
    try {
      return text((buffer) => {
        const size = [buffer.length];
        return f.image(handle, 0, buffer, size) ? size[0] : 0;
      });
    } finally { f.close(handle); }
  };
  const shown = (window) => {
    const cloaked = [0];
    f.cloaked(window, 14 /* DWMWA_CLOAKED */, cloaked, 4);
    return !!f.visible(window) && !f.minimized(window) && !cloaked[0];
  };
  const coversMonitor = (window) => {
    const r = new Int32Array(4), info = new Uint32Array(10);
    info[0] = 40;
    if (!f.rect(window, r) || !f.monitorInfo(f.monitor(window, 2), info)) return false;
    const m = new Int32Array(info.buffer, 4, 4);
    return r[0] <= m[0] && r[1] <= m[1] && r[2] >= m[2] && r[3] >= m[3];
  };
  function* windows() {
    let window = f.top(0);
    for (let i = 0; window && i < 5000; i += 1, window = f.next(window, 2)) yield window;
  }

  // ---- Audio sessions -------------------------------------------------------
  const guid = (value) => {
    const hex = value.replace(/-/g, "");
    const b = Buffer.from(hex, "hex");
    return Buffer.concat([b.subarray(0, 4).reverse(), b.subarray(4, 6).reverse(), b.subarray(6, 8).reverse(), b.subarray(8)]);
  };
  const IDS = {
    enumerator: guid("BCDE0395-E52F-467C-8E3D-C4579291692E"),
    iEnumerator: guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),
    iManager: guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"),
    iControl: guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"),
    iVolume: guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"),
  };
  const P = {
    release: k.proto("uint32_t __stdcall DashboardRelease(void *self)"),
    query: k.proto("int __stdcall DashboardQuery(void *self, const uint8_t *iid, _Out_ void **out)"),
    endpoints: k.proto("int __stdcall DashboardEndpoints(void *self, int flow, uint32_t state, _Out_ void **out)"),
    count: k.proto("int __stdcall DashboardCount(void *self, _Out_ int *out)"),
    item: k.proto("int __stdcall DashboardItem(void *self, int index, _Out_ void **out)"),
    activate: k.proto("int __stdcall DashboardActivate(void *self, const uint8_t *iid, uint32_t context, void *params, _Out_ void **out)"),
    get: k.proto("int __stdcall DashboardGet(void *self, _Out_ void **out)"),
    processId: k.proto("int __stdcall DashboardProcessId(void *self, _Out_ uint32_t *out)"),
    setMute: k.proto("int __stdcall DashboardSetMute(void *self, int mute, void *context)"),
    getMute: k.proto("int __stdcall DashboardGetMute(void *self, _Out_ int *out)"),
  };
  const call = (object, index, proto, ...args) => {
    const table = k.decode(object, "void *");
    return k.decode(k.decode(table, index * 8, "void *"), proto)(object, ...args);
  };
  const obtain = (object, index, proto, ...args) => {
    const out = [null];
    return call(object, index, proto, ...args, out) >= 0 ? out[0] : null;
  };
  const using = (object, action) => {
    if (!object) return;
    try { action(object); } finally { call(object, 2, P.release); }
  };
  let comReady = false;
  function eachSession(visit) {
    if (!comReady) { f.init(null, 2); comReady = true; }
    const out = [null];
    if (f.create(IDS.enumerator, null, 23, IDS.iEnumerator, out) < 0) return;
    const count = (object, index) => { const n = [0]; call(object, index, P.count, n); return n[0]; };
    using(out[0], (enumerator) => using(obtain(enumerator, 3, P.endpoints, 0, 1), (devices) => {
      for (let d = 0, n = count(devices, 3); d < n; d += 1) {
        using(obtain(devices, 4, P.item, d), (device) =>
          using(obtain(device, 3, P.activate, IDS.iManager, 23, null), (manager) =>
            using(obtain(manager, 5, P.get), (sessions) => {
              for (let s = 0, m = count(sessions, 3); s < m; s += 1) {
                using(obtain(sessions, 4, P.item, s), (session) => {
                  const pid = [0];
                  using(obtain(session, 0, P.query, IDS.iControl), (control) => call(control, 14, P.processId, pid));
                  if (!pid[0]) return;
                  using(obtain(session, 0, P.query, IDS.iVolume), (volume) => visit(pid[0], {
                    get muted() { const v = [0]; call(volume, 6, P.getMute, v); return !!v[0]; },
                    mute: (value) => call(volume, 5, P.setMute, value ? 1 : 0, null) >= 0,
                  }));
                });
              }
            })));
      }
    }));
  }

  return {
    foreground: () => Number(f.foreground()),
    isShown: shown,
    // A window can be in front without receiving keys or buttons.
    hasInput: () => {
      const info = Buffer.alloc(72);
      info.writeUInt32LE(72, 0);
      return !f.threadInfo(0, info) || info.readBigInt64LE(16) !== 0n;
    },
    // The frame Windows draws around the page; the page itself is a child of it.
    findPage: () => {
      for (const window of windows()) {
        if (text((b) => f.className(window, b, 256)) !== "ApplicationFrameWindow") continue;
        const core = f.findChild(window, 0, "Windows.UI.Core.CoreWindow", null);
        // While Windows holds a page back, its frame is still empty.
        if (!core && text((b) => f.title(window, b, 256)) === PAGE_TITLE) return Number(window);
        if (core && path.basename(executableOf(pidOf(core))).toLowerCase() === PAGE_EXECUTABLE) return Number(window);
      }
      return 0;
    },
    // The first full-screen window below the page is the game being played.
    findGame: () => {
      for (const window of windows()) {
        if (!shown(window) || !coversMonitor(window)) continue;
        const executable = executableOf(pidOf(window)).toLowerCase();
        if (executable && !NOT_A_GAME.has(path.basename(executable))) return executable;
      }
      return "";
    },
    // Windows often leaves a page opened from Game Bar hidden behind the game, without input.
    // An empty input event gives this process the right to bring it forward.
    bringToFront: (window) => {
      f.mouse(0, 0, 0, 0, 0);
      if (!shown(window) || !f.setForeground(window)) f.switchTo(window, 1);
    },
    // The page is already running: opening its address again only makes Windows show it.
    reopenPage: () => {
      f.mouse(0, 0, 0, 0, 0);
      return Number(f.execute(0, "open", PAGE_ADDRESS, null, null, 1)) > 32;
    },
    // Game Bar has no call that opens it from outside: use its own shortcut, Win+G.
    pressGameBar: () => {
      f.key(0x5B, 0, 0, 0); f.key(0x47, 0, 0, 0);
      f.key(0x47, 0, 2, 0); f.key(0x5B, 0, 2, 0);
    },
    setTopmost: (window, value) =>
      !!f.place(window, value ? -1 : -2, 0, 0, 0, 0, 0x0213 /* no move, size, activation or owner change */),
    // Returns how many sessions of the program changed.
    setMuted: (executable, value) => {
      let changed = 0;
      eachSession((pid, session) => {
        if (executableOf(pid).toLowerCase() !== executable || session.muted === value) return;
        if (session.mute(value)) changed += 1;
      });
      return changed;
    },
  };
}

function createDashboardOverlay({ stateFile, logger = null, native = null, platform = process.platform,
  now = Date.now, pollMs = POLL_MS } = {}) {
  const log = (level, event, data) => logger?.[level]?.(event, data);
  let api = native, timer = null, page = 0, startedAt = 0, raised = false;
  let opening = false; // The user has just opened the page and it is not steadily in front yet.
  let inFrontSince = 0, seen = false;
  let reopenAt = 0; // When a page that is still hidden is opened again.
  let reopened = -Infinity; // When this module last did so: the page then reports as if the user had.
  let muted = readState(); // The program this module silenced, kept on disk: Windows remembers the mute.
  let searched = false;

  function readState() {
    try { return String(JSON.parse(fs.readFileSync(stateFile, "utf8")).muted || ""); } catch { return ""; }
  }
  function saveState(value) {
    muted = value;
    try {
      if (value) fs.writeFileSync(stateFile, JSON.stringify({ muted: value }));
      else fs.rmSync(stateFile, { force: true });
    } catch (error) { log("warn", "dashboard-overlay:state-failed", { error: error.message }); }
  }
  function silence() {
    if (searched) return;
    searched = true;
    const game = api.findGame();
    if (!game || game === muted) return;
    if (muted) unsilence();
    saveState(game); // Before muting: a crash in between must not leave the game silent.
    const sessions = api.setMuted(game, true);
    // Already silent by the user's own choice, or without sound: nothing to give back.
    if (!sessions) saveState("");
    log("info", "dashboard-overlay:muted", { game: path.basename(game), sessions });
  }
  function unsilence() {
    searched = false;
    if (!muted) return true;
    const sessions = api.setMuted(muted, false);
    log("info", "dashboard-overlay:unmuted", { game: path.basename(muted), sessions });
    // The game may have been closed meanwhile: try again when it has sound.
    if (!sessions) return false;
    saveState("");
    return true;
  }
  function raise(value) {
    if (raised === value) return;
    raised = value && api.setTopmost(page, true);
    if (!value) api.setTopmost(page, false);
  }
  function tick() {
    try {
      if (!page || opening) {
        const found = api.findPage();
        if (page && !found) { finish(); return; } // Closed again at once.
        page = found;
      }
      const inFront = !!page && api.foreground() === page && api.isShown(page) && (!opening || api.hasInput());
      if (opening && !inFront && now() - startedAt > START_GRACE_MS) {
        opening = false;
        log("warn", "dashboard-overlay:not-in-front", { found: !!page });
      }
      if (inFront) {
        if (!seen) { seen = true; inFrontSince = now(); }
        if (opening && now() - inFrontSince >= SETTLE_MS) {
          opening = false;
          log("info", "dashboard-overlay:in-front", { ms: inFrontSince - startedAt });
        }
        raise(true);
        silence();
      } else if (opening) {
        seen = false;
        if (page && !api.isShown(page)) {
          reopenAt ||= now() + HIDDEN_MS;
          if (now() >= reopenAt) {
            reopenAt = now() + REOPEN_MS;
            reopened = now();
            log("info", "dashboard-overlay:reopened", { ok: api.reopenPage() });
          }
        } else if (page) api.bringToFront(page);
      } else if (!page || !api.isShown(page)) {
        finish();
      } else {
        // Switching to another window gives the screen and the sound back.
        raise(false);
        unsilence();
      }
    } catch (error) {
      log("warn", "dashboard-overlay:failed", { error: error.message });
      finish();
    }
  }
  function finish() {
    clearInterval(timer);
    timer = null;
    try { if (page) raise(false); } catch { /* The window is gone. */ }
    page = 0; raised = false; opening = false; seen = false;
    try { if (!unsilence()) retryLater(); } catch (error) { log("warn", "dashboard-overlay:failed", { error: error.message }); }
  }
  let retry = null;
  function retryLater() {
    if (retry || !muted) return;
    retry = setInterval(() => {
      if (timer) return;
      try { if (!unsilence()) return; } catch { /* Keep trying. */ return; }
      clearInterval(retry);
      retry = null;
    }, 5000);
    retry.unref?.();
  }

  return {
    // The page calls this while it is open; repeating it is harmless. Only a page the user has
    // just opened is brought forward: later it must not take the screen back by itself.
    show({ open = false } = {}) {
      if (platform !== "win32") return { status: "ok" };
      api ||= loadNative();
      if (open && now() - reopened < REPORT_MS) open = opening;
      if (open) {
        if (!opening) { startedAt = now(); reopenAt = 0; }
        opening = true;
        seen = false;
      }
      if (timer) { if (open) tick(); return { status: "ok" }; }
      timer = setInterval(tick, pollMs);
      timer.unref?.();
      tick();
      return { status: "ok" };
    },
    // Undoes a mute left behind if Achievements was closed abruptly.
    recover() {
      if (platform !== "win32" || !muted) return;
      try { api ||= loadNative(); if (!unsilence()) retryLater(); } catch (error) { log("warn", "dashboard-overlay:failed", { error: error.message }); }
    },
    // The page is open but Game Bar stayed below it, where it still takes every button.
    closeGameBar() {
      if (platform === "win32") { api ||= loadNative(); api.pressGameBar(); }
      return { status: "ok" };
    },
    // The page is about to close by itself: open Game Bar as soon as it is gone.
    returnToGameBar(isReturning) {
      opening = false;
      if (platform !== "win32") return;
      api ||= loadNative();
      const from = now();
      const wait = setInterval(() => {
        try {
          if (api.findPage() && now() - from < 3000) return;
          clearInterval(wait);
          // The user may have opened it already, and the shortcut would close it.
          if (isReturning()) api.pressGameBar();
        } catch (error) {
          clearInterval(wait);
          log("warn", "dashboard-overlay:game-bar-failed", { error: error.message });
        }
      }, 150);
      wait.unref?.();
    },
    stop() { if (timer) finish(); clearInterval(retry); retry = null; },
    tick,
  };
}

module.exports = { createDashboardOverlay, loadNative };
