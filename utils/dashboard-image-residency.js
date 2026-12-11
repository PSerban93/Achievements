"use strict";

(() => {
  let windowVisible = false, visibilityRevision = 0;
  const setWindowVisible = value => {
    windowVisible = value === true;
    window.dispatchEvent(new CustomEvent("dashboard:window-visibility", { detail: windowVisible }));
  };
  window.api.onMainWindowVisibility?.(value => { visibilityRevision++; setWindowVisible(value); });
  const revision = visibilityRevision;
  const ready = Promise.resolve(window.api.isMainWindowVisible?.()).then(value => {
    if (revision === visibilityRevision) setWindowVisible(value);
    return windowVisible;
  }).catch(() => {
    if (revision === visibilityRevision) setWindowVisible(true);
    return windowVisible;
  });
  const normalize = value => {
    const source = String(value || "");
    if (!source.startsWith("file:")) return source;
    try {
      const url = new URL(source);
      if (url.searchParams.has("_m")) {
        const version = url.searchParams.get("_m");
        url.searchParams.delete("_m"); url.searchParams.set("m", version);
      }
      return url.href;
    } catch { return source; }
  };

  function create({ fallback, isActive, clearCache, parallel = 3 }) {
    const states = new WeakMap(), tracked = new Set(), queue = [];
    const recent = new Map();
    let recentBytes = 0;
    function releaseRecent(source) {
      const row = recent.get(source); if (!row) return;
      recent.delete(source); recentBytes -= row.bytes; clearTimeout(row.timer);
      if (!row.img.isConnected && row.img.src === source) { row.img.src = fallback; releaseCount++; scheduleCleanup(!isActive()); }
    }
    function remember(img) {
      const source = normalize(img.src), bytes = (img.naturalWidth || 0) * (img.naturalHeight || 0) * 4;
      if (!isActive() || source === fallback || !source.startsWith("file:") || !bytes || bytes > 96 * 1024 * 1024) return false;
      const same = recent.get(source);
      if (same?.img === img) { clearTimeout(same.timer); same.timer = setTimeout(() => releaseRecent(source), 2500); return true; }
      releaseRecent(source);
      const row = { img, bytes, timer: setTimeout(() => releaseRecent(source), 2500) };
      recent.set(source, row); recentBytes += bytes;
      while (recentBytes > 96 * 1024 * 1024) releaseRecent(recent.keys().next().value);
      return true;
    }
    let active = 0, releaseCount = 0, cleanupTimer = 0, lastClear = 0, lastActivity = 0;
    const current = (img, state, job) => img.isConnected && states.get(img) === state &&
      state.job === job && state.visible && isActive() && normalize(img.dataset.src) === job.src;
    const afterPaint = fn => requestAnimationFrame(() => requestAnimationFrame(fn));
    function scheduleCleanup(closed = false) {
      clearTimeout(cleanupTimer);
      cleanupTimer = setTimeout(() => {
        const idle = Date.now() - lastActivity;
        if (idle < 500) { scheduleCleanup(closed); return; }
        if (!releaseCount || (!closed && (releaseCount < 24 || Date.now() - lastClear < 10000))) return;
        lastClear = Date.now(); releaseCount = 0;
        try { clearCache?.(); } catch {}
      }, 1200);
    }
    function pump() {
      queue.sort((a, b) => {
        const priority = task => { const r = task.img.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight ? 0 : 1; };
        return priority(a) - priority(b);
      });
      while (active < parallel && queue.length) {
        const task = queue.shift(), { img, state, job } = task;
        if (!current(img, state, job)) { if (state.job === job) state.job = null; continue; }
        active++;
        const prepared = new Image(); prepared.decoding = "async"; prepared.src = job.src;
        prepared.decode().then(() => {
          if (!current(img, state, job)) return;
          // The original is already decoded; present it atomically at its CSS size.
          img.decoding = "sync";
          if (img.src !== job.src) img.src = job.src;
        }).catch(() => {
          // Preserve the established image-error/download recovery handlers.
          if (current(img, state, job) && img.src !== job.src) img.src = job.src;
        }).finally(() => {
          if (state.job === job) state.job = null;
          afterPaint(() => prepared.removeAttribute("src"));
          active--; pump();
        });
      }
    }
    function stateFor(img) {
      let state = states.get(img);
      if (!state) { state = { visible: false, timer: 0, job: null }; states.set(img, state); }
      return state;
    }
    function discardQueued(img) {
      for (let index = queue.length - 1; index >= 0; index--) if (queue[index].img === img) queue.splice(index, 1);
    }
    function request(img, value) {
      if (!img || !value) return;
      const state = stateFor(img), source = normalize(value);
      if (!img.isConnected || !state.visible || !isActive()) return;
      clearTimeout(state.timer); state.timer = 0; tracked.add(img);
      img.loading = "eager";
      if (source === fallback || /^data:/i.test(source)) { state.job = null; if (img.src !== source) img.src = source; return; }
      if (img.src === source && img.complete && img.naturalWidth) { img.decoding = "sync"; return; }
      if (state.job?.src === source) return;
      const warm = recent.get(source);
      if (warm?.img.complete && warm.img.naturalWidth) {
        state.job = null; img.decoding = "sync"; img.src = source; return;
      }
      const job = { src: source }; state.job = job;
      queue.push({ img, state, job }); pump();
    }
    function release(img, state) {
      state.timer = 0;
      if (state.visible && isActive()) return;
      state.job = null; tracked.delete(img);
      if (img.src && img.src !== fallback) { img.src = fallback; releaseCount++; }
      img.loading = "lazy";
      scheduleCleanup(!isActive());
    }
    function visible(img, value) {
      const state = stateFor(img); state.visible = value;
      clearTimeout(state.timer); state.timer = 0;
      if (value && isActive()) request(img, img.dataset.src);
      else { state.job = null; discardQueued(img); state.timer = setTimeout(() => release(img, state), isActive() ? 2500 : 500); }
    }
    function pause() {
      for (const source of [...recent.keys()]) releaseRecent(source);
      for (const img of tracked) visible(img, false);
      queue.length = 0; scheduleCleanup(true);
    }
    function resume() {
      for (const img of document.querySelectorAll('#dashboardGrid .dash-card[data-image-visible="true"] .dash-thumb')) visible(img, true);
    }
    function forget(img) {
      const state = states.get(img);
      if (state) { clearTimeout(state.timer); state.job = null; }
      discardQueued(img);
      if (img.src && img.src !== fallback && !remember(img)) { img.src = fallback; releaseCount++; scheduleCleanup(!isActive()); }
      tracked.delete(img); states.delete(img);
    }
    function activity() { lastActivity = Date.now(); }
    return { request, visible, pause, resume, forget, activity };
  }
  function retire(element, isCurrent, delay = 1000) {
    setTimeout(() => {
      if (!element.isConnected || !isCurrent() || element.classList.contains("is-visible")) return;
      if (element.tagName === "IMG") element.removeAttribute("src");
      else element.style.removeProperty("background-image");
    }, delay);
  }
  window.DashboardImageResidency = Object.freeze({ normalize, create, retire, ready, get windowVisible() { return windowVisible; } });
})();
