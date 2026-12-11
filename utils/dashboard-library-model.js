"use strict";
(() => {
  const api = window.api;
  const updates = window.ArtworkUpdate;
  let configurationIndex = new Map();
  const artworkLoads = new Map();
  function resource(load, copy = value => value) {
    let value, pending = null, revision = 0;
    const invalidate = () => { revision++; value = undefined; };
    async function get(force = false) {
      if (force) invalidate();
      if (pending) return copy(await pending);
      if (value !== undefined) return copy(value);
      pending = (async () => {
        for (;;) {
          const ticket = revision, result = await load();
          if (ticket !== revision) continue;
          value = result; return copy(result);
        }
      })().finally(() => { pending = null; });
      return pending;
    }
    return { get, invalidate, update: fn => { revision++; if (value !== undefined) value = fn(value); } };
  }
  const copyConfigs = rows => (Array.isArray(rows) ? rows : []).map(row => ({ ...row }));
  const configs = resource(async () => {
    const rows = await api.loadConfigs();
    configurationIndex = new Map((rows || []).map(row => [row.name, row]));
    return rows;
  }, copyConfigs);
  const summary = resource(() => api.loadDashboardSummary());
  const playtime = resource(() => api.getPlaytimeTotalsSnapshot(), value => ({ ...value }));
  const lastPlayed = resource(() => api.getLastPlayedSnapshot(), value => ({ ...value }));
  const executableChecks = new Map();
  const detailsCache = new Map();
  function trimDetails() {
    for (const [key, row] of detailsCache) {
      if (detailsCache.size <= 6) break;
      if (!row.pending) detailsCache.delete(key);
    }
  }
  function invalidateDetails(names) {
    if (names?.length) for (const name of names) detailsCache.delete(name);
    else detailsCache.clear();
    for (const [name, entry] of artworkLoads) if (!names?.length || names.includes(name)) entry.stale = true;
  }
  function matchesArtwork(name, payload) {
    const config = configurationIndex.get(name) || detailsCache.get(name)?.value?.config;
    return config ? updates.matches({ ...config, name }, payload) : (payload?.configName || payload?.name) === name;
  }
  function artwork(name) {
    const previous = artworkLoads.get(name);
    if (previous && !previous.stale) return previous.pending;
    const entry = { stale: false, pending: null, next: null };
    if (previous) previous.next = entry;
    const latest = () => entry.next?.pending || artwork(name);
    entry.pending = Promise.resolve().then(() => api.getDashboardArtwork(name))
      .then(value => entry.stale ? latest() : value, error => { if (entry.stale) return latest(); throw error; })
      .finally(() => { if (artworkLoads.get(name) === entry) artworkLoads.delete(name); });
    artworkLoads.set(name, entry); return entry.pending;
  }
  async function refreshDetailArtwork(name, entry) {
    while (entry.artworkDirty) {
      const revision = entry.artworkRevision, next = await artwork(name);
      if (detailsCache.get(name) !== entry) return details(name);
      if (entry.artworkRevision !== revision) continue;
      entry.value = { ...entry.value, artwork: next }; entry.artworkDirty = false;
    }
    return entry.value;
  }
  async function details(name, { force = false } = {}) {
    if (force) detailsCache.delete(name);
    const previous = detailsCache.get(name);
    const copy = value => value ? { ...value, config: { ...value.config }, playtime: { ...value.playtime } } : value;
    if (previous?.pending) return copy(await previous.pending);
    if (previous && previous.expires > Date.now()) {
      detailsCache.delete(name); detailsCache.set(name, previous); return copy(await refreshDetailArtwork(name, previous));
    }
    const entry = { pending: null, value: null, expires: 0, artworkDirty: false, artworkRevision: 0 };
    entry.pending = Promise.resolve().then(() => api.getDashboardGameDetails(name)).then(async value => {
      if (detailsCache.get(name) !== entry) return details(name);
      if (!value?.config) { detailsCache.delete(name); return value; }
      entry.value = value; entry.expires = Date.now() + 120000;
      for (const [key, row] of detailsCache) {
        if (detailsCache.size <= 6) break;
        if (key !== name && !row.pending) detailsCache.delete(key);
      }
      return refreshDetailArtwork(name, entry);
    }).catch(error => { if (detailsCache.get(name) === entry) detailsCache.delete(name); throw error; })
      .finally(() => { entry.pending = null; trimDetails(); });
    detailsCache.set(name, entry); return copy(await entry.pending);
  }
  async function executable(file) {
    if (!file) return false;
    const key = String(file), previous = executableChecks.get(key);
    if (previous && (previous.pending || previous.expires > Date.now())) return previous.pending || previous.value;
    const row = { pending: null, expires: 0, value: false };
    row.pending = Promise.resolve().then(() => api.checkExecutableExists(file)).then(value => {
      row.value = value === true; row.expires = Date.now() + 1500; return row.value;
    }).finally(() => { row.pending = null; });
    if (executableChecks.size >= 256) executableChecks.delete(executableChecks.keys().next().value);
    executableChecks.set(key, row); return row.pending;
  }
  const namesFrom = payload => [...new Set([...(Array.isArray(payload?.configNames) ? payload.configNames : []), ...(payload?.configName ? [payload.configName] : []), ...(payload?.name ? [payload.name] : [])].filter(name => typeof name === "string" && name))];
  api.on("configs:changed", payload => { const names = namesFrom(payload); configs.invalidate(); executableChecks.clear(); invalidateDetails(names); });
  api.on("blacklist:updated", () => { configs.invalidate(); executableChecks.clear(); });
  api.on("update-image", payload => {
    if (payload?.image && updates.type(payload) !== "hero") configs.update(current => current.map(config => {
      const patch = updates.metadataPatch(config, payload);
      if (!patch) return config;
      const next = { ...config, ...patch }; configurationIndex.set(config.name, next); return next;
    }));
    const names = new Set([...detailsCache.keys(), ...artworkLoads.keys()]);
    for (const name of names) if (matchesArtwork(name, payload)) {
      const entry = detailsCache.get(name);
      if (entry) { entry.artworkDirty = true; entry.artworkRevision++; }
      const pending = artworkLoads.get(name);
      if (pending) pending.stale = true;
    }
  });
  const languageChanged = () => { configs.invalidate(); invalidateDetails(); };
  api.onSetLanguage?.(languageChanged);
  api.on("tray:language-changed", languageChanged);
  for (const channel of ["achievements:file-updated", "config:schema-ready"]) api.on(channel, payload => invalidateDetails(namesFrom(payload)));
  api.on("dashboard:summary-updated", payload => {
    summary.update(current => {
      const entries = { ...current.entries };
      for (const [name, entry] of Object.entries(payload?.entries || {})) if (Number(entry.observedAt || 0) >= Number(entries[name]?.observedAt || 0)) entries[name] = entry;
      for (const name of payload?.removed || []) delete entries[name];
      return { ...current, entries };
    });
    invalidateDetails([...Object.keys(payload?.entries || {}), ...(payload?.removed || [])]);
  });
  api.onPlaytimeUpdate?.(payload => {
    playtime.update(current => ({ ...current, [payload.configName]: { totalMs: payload.totalMs, updatedAt: payload.updatedAt } }));
    const cached = detailsCache.get(payload.configName);
    if (cached?.value) cached.value = { ...cached.value, playtime: { ...cached.value.playtime, totalMs: payload.totalMs, updatedAt: payload.updatedAt } };
  });
  api.onLastPlayedUpdate?.(payload => {
    lastPlayed.update(current => ({ ...current, [payload.configName]: payload.lastPlayedAt }));
    const cached = detailsCache.get(payload.configName);
    if (cached?.value) cached.value = { ...cached.value, playtime: { ...cached.value.playtime, updatedAt: payload.lastPlayedAt } };
  });
  window.DashboardLibraryModel = Object.freeze({
    namesFrom, executable, details, artwork, matchesArtwork,
    updateDetails(name, patch) { const row = detailsCache.get(name); if (row?.value) { row.value = { ...row.value, ...patch }; if (patch.artwork) row.artworkDirty = false; } },
    configs: options => configs.get(options?.force === true),
    summary: force => summary.get(force === true),
    playtime: () => playtime.get(),
    lastPlayed: () => lastPlayed.get(),
  });
})();
