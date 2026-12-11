"use strict";
// Public parsing inputs stay in the worker, never in the profile or renderer.
function createCache({ now = Date.now, maxBytes = 12 * 1024 * 1024, maxEntries = 96 } = {}) {
  const times = new WeakMap();
  return new class extends Map {
    get(key) {
      const entry = super.get(key);
      if (!entry) return undefined;
      if ((times.get(entry) || 0) <= now()) { super.delete(key); return undefined; }
      super.delete(key); super.set(key, entry); return entry;
    }
    set(key, entry) {
      if (entry.error && entry.error.statusCode !== 404) return this;
      if (Buffer.byteLength(entry.value?.html || "") > maxBytes) return this;
      if (!times.has(entry)) times.set(entry, now() + (entry.error ? 30000 : 120000));
      super.set(key, entry);
      const size = () => [...new Set([...super.values()].map(v => v.value).filter(Boolean))]
        .reduce((sum, value) => sum + Buffer.byteLength(value.html || ""), 0);
      while (super.size > maxEntries || size() > maxBytes) super.delete(super.keys().next().value);
      return this;
    }
  }();
}
module.exports = { createCache };
