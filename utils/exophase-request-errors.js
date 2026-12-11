"use strict";
const DEFAULT_COOLDOWN_MS = 60000;
const ACCESS_COOLDOWN_MS = 5 * 60000;
function retryAtFromHeader(value, now = Date.now()) {
  const text = String(value || "").trim();
  const timestamp = /^\d+$/.test(text) ? now + Number(text) * 1000 : Date.parse(text);
  return Number.isFinite(timestamp) && timestamp > now ? timestamp : now + DEFAULT_COOLDOWN_MS;
}
function httpError(statusCode, message, retryAfter) {
  return Object.assign(new Error(message), { code: "EXOPHASE_HTTP_ERROR", statusCode,
    ...(statusCode === 429 ? { retryAt: retryAtFromHeader(retryAfter) } : {}) });
}
async function responseError(response, message) {
  let headers;
  try { headers = await response.headers?.(); } catch {}
  return Object.assign(httpError(response.status(), message, headers?.["retry-after"]),
    headers?.["cf-mitigated"] === "challenge" ? { challenge: true } : {});
}
const isRateLimited = error => error?.statusCode === 429;
const isAwardsAccessDenied = error => error?.statusCode === 403 && error.awardsAccessDenied === true;
function awardAccessError(error, now = Date.now()) {
  return Object.assign(error, { awardsAccessDenied: true, retryAt: now + ACCESS_COOLDOWN_MS });
}
function createCooldown(now = () => Date.now()) {
  let until = 0;
  let accessDenied = false, challenge = false;
  const listeners = new Set();
  return {
    record(retryAt, details) {
      const blocked = isAwardsAccessDenied(details);
      const next = Number.isFinite(retryAt) && retryAt > now() ? retryAt : now() + (blocked ? ACCESS_COOLDOWN_MS : DEFAULT_COOLDOWN_MS);
      if (next <= until) return;
      until = next;
      accessDenied = blocked; challenge = details?.challenge === true;
      for (const listener of listeners) { try { listener(until, { statusCode: blocked ? 403 : 429, awardsAccessDenied: blocked, challenge }); } catch {} }
    },
    error() {
      return now() < until ? Object.assign(httpError(accessDenied ? 403 : 429,
        accessDenied ? "Exophase award pages are blocked" : "Exophase requests are temporarily limited"),
      { retryAt: until, ...(accessDenied ? { awardsAccessDenied: true, challenge } : {}) }) : null;
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
const sharedCooldown = createCooldown();
module.exports = { DEFAULT_COOLDOWN_MS, ACCESS_COOLDOWN_MS, retryAtFromHeader, httpError, responseError,
  isRateLimited, isAwardsAccessDenied, awardAccessError, createCooldown, sharedCooldown };
