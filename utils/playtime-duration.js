(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PlaytimeDuration = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";
  function formatInput(totalMs) {
    const seconds = Math.floor(Math.max(0, Number(totalMs) || 0) / 1000);
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(value => String(value).padStart(2, "0")).join(":");
  }
  function parseInput(value) {
    const match = /^(\d{1,10}):([0-5]?\d):([0-5]?\d)$/.exec(String(value || "").trim());
    if (!match) return null;
    const millis = (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000;
    return Number.isSafeInteger(millis) ? millis : null;
  }
  function formatDateTimeInput(timestamp) {
    const date = new Date(Number(timestamp));
    if (!(Number(timestamp) > 0) || !Number.isFinite(date.getTime())) return "";
    const pad = number => String(number).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }
  function parseDateTimeInput(value) {
    const text = String(value || "").trim();
    if (!text) return 0;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
    if (!match) return null;
    const [year, month, day, hour, minute, second] = match.slice(1).map(part => Number(part || 0));
    const date = new Date(0); date.setFullYear(year, month - 1, day); date.setHours(hour, minute, second, 0);
    // Reject invalid calendar values and local times skipped by a DST change.
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day ||
        date.getHours() !== hour || date.getMinutes() !== minute || date.getSeconds() !== second || date.getTime() < 0) return null;
    return date.getTime();
  }
  function formatUnit(count, unit, translate) {
    const fallback = `{count}${{ hours: "h", minutes: "m", seconds: "s" }[unit]}`;
    const template = translate
      ? translate(`playtime.duration.short.${unit}`, fallback)
      : root.i18nUi?.getString?.(`playtime.duration.short.${unit}`, fallback);
    return String(template || fallback).replaceAll("{count}", String(count));
  }
  function formatMinutes(totalMs, translate) {
    const value = Number(totalMs);
    const totalMinutes = Number.isFinite(value) ? Math.floor(Math.max(0, value) / 60000) : 0;
    const hours = Math.floor(totalMinutes / 60), minutes = totalMinutes % 60;
    const minuteLabel = formatUnit(minutes, "minutes", translate);
    return hours ? `${formatUnit(hours, "hours", translate)} ${minuteLabel}` : minuteLabel;
  }
  function formatSeconds(totalMs, translate) {
    const value = Number(totalMs);
    const total = Number.isFinite(value) ? Math.floor(Math.max(0, value) / 1000) : 0;
    const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60, seconds = total % 60;
    const parts = [];
    if (hours) parts.push(formatUnit(hours, "hours", translate));
    if (minutes) parts.push(formatUnit(minutes, "minutes", translate));
    if (seconds || !parts.length) parts.push(formatUnit(seconds, "seconds", translate));
    return parts.join(" ");
  }
  function setMinutes(element, totalMs) {
    if (!element) return;
    const value = Number(totalMs);
    element.dataset.playtimeMs = String(Number.isFinite(value) ? Math.max(0, value) : 0);
    element.textContent = formatMinutes(totalMs);
  }
  root.addEventListener?.("i18n:applied", () => {
    for (const element of root.document?.querySelectorAll("[data-playtime-ms]") || []) {
      element.textContent = formatMinutes(element.dataset.playtimeMs);
    }
  });
  return { formatInput, parseInput, formatDateTimeInput, parseDateTimeInput, formatMinutes, formatSeconds, setMinutes };
});
