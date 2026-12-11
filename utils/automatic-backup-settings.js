"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AutomaticBackupSettings = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const pad = value => String(value).padStart(2, "0");
  const dateText = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
    const [year, month, day] = value.split("-").map(Number), date = new Date(year, month - 1, day);
    return year >= 2000 && year <= 9998 && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }
  const integer = (value, fallback, maximum) => Number.isFinite(Number(value)) ? Math.max(1, Math.min(maximum, Math.round(Number(value)))) : fallback;
  function normalize(value = {}, now = new Date()) {
    if (!value || typeof value !== "object" || Array.isArray(value)) value = {};
    const weekdays = [...new Set((Array.isArray(value.weekdays) ? value.weekdays : [1]).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort();
    const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.time) ? value.time : "02:00";
    const [hour, minute] = time.split(":").map(Number), first = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute);
    if (first.getTime() <= now.getTime()) first.setDate(first.getDate() + 1);
    return {
      enabled: value.enabled === true, directory: typeof value.directory === "string" ? value.directory.trim() : "",
      frequency: ["daily", "weekly", "interval"].includes(value.frequency) ? value.frequency : "daily",
      intervalHours: integer(value.intervalHours ?? 24, 24, 720),
      startDate: validDate(value.startDate) ? value.startDate : dateText(first),
      time,
      weekdays: weekdays.length ? weekdays : [1], keep: integer(value.keep ?? 7, 7, 365),
      postponeWhilePlaying: value.postponeWhilePlaying !== false,
    };
  }
  function anchor(settings) {
    const [year, month, day] = settings.startDate.split("-").map(Number), [hour, minute] = settings.time.split(":").map(Number);
    return new Date(year, month - 1, day, hour, minute);
  }
  // Calendar schedules use local wall-clock time. Interval schedules use elapsed
  // hours from the first slot, so DST never adds or removes an interval.
  function slot(settings, timestamp, forward) {
    const start = anchor(settings).getTime();
    if (settings.frequency === "interval") {
      const step = settings.intervalHours * 3600000;
      const index = forward ? Math.max(0, Math.floor((timestamp - start) / step) + 1) : Math.floor((timestamp - start) / step);
      return index < 0 ? null : start + index * step;
    }
    if (!forward && timestamp < start) return null;
    const base = new Date(forward ? Math.max(timestamp, start) : timestamp);
    const [hour, minute] = settings.time.split(":").map(Number);
    for (let offset = 0; offset <= 8; offset++) {
      const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + (forward ? offset : -offset), hour, minute);
      const time = candidate.getTime();
      if (time >= start && (forward ? time > timestamp : time <= timestamp) &&
          (settings.frequency !== "weekly" || settings.weekdays.includes(candidate.getDay()))) return time;
    }
    return null;
  }
  const scheduleKey = settings => JSON.stringify([settings.directory, settings.frequency, settings.intervalHours, settings.startDate, settings.time, settings.weekdays]);
  return { normalize, dateText, validDate, nextSlot: (settings, after) => slot(settings, after, true),
    latestSlot: (settings, before) => slot(settings, before, false), scheduleKey };
});
