/* Local manual-unlock timestamps. No game files or platform APIs are involved. */
(() => {
  "use strict";
  const pad = n => String(n).padStart(2, "0");
  const dateValue = d => `${String(d.getFullYear()).padStart(4, "0")}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const timeValue = d => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  let controlId = 0;

  function validateTimestamp(value, now = Date.now()) {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || value > now) {
      throw Object.assign(new Error("Choose a valid unlock date and time that is not in the future."), { errorKey: "achievementManualDateInvalid" });
    }
    return value;
  }

  function parseLocal(date, time, now = Date.now()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}(?::\d{2})?$/.test(time)) return null;
    const [year, month, day] = date.split("-").map(Number), [hour, minute, second = 0] = time.split(":").map(Number);
    if (year < 1970 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
    const d = new Date(year, month - 1, day, hour, minute, second, 0);
    // Reject calendar overflow and local times skipped by daylight saving.
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day ||
        d.getHours() !== hour || d.getMinutes() !== minute || d.getSeconds() !== second) return null;
    try { return validateTimestamp(d.getTime(), now); } catch { return null; }
  }

  function createControl({ document: doc, t, overlay = false, now = () => Date.now() }) {
    const root = doc.createElement("div"); root.className = "manual-unlock-time";
    const id = `manual-unlock-time-${++controlId}`;
    let custom = false, chosen = new Date(now()); chosen.setMilliseconds(0);
    const label = (tag, key, fallback) => {
      const el = doc.createElement(tag); el.dataset.i18n = key; el.textContent = t(key, fallback); return el;
    };
    const button = (key, fallback, action) => {
      const el = label("button", key, fallback); el.type = "button"; el.dataset.dateAction = action; return el;
    };
    const modes = doc.createElement("div"); modes.className = "manual-unlock-time-modes";
    const current = button("achievementManualDateNow", "Use current time", "now");
    const specific = button("achievementManualDateCustom", "Choose date and time", "custom");
    modes.append(current, specific); root.append(modes);
    const fields = doc.createElement("div"); fields.className = "manual-unlock-time-fields";
    const inputs = {};
    for (const [type, key, fallback] of [["date", "achievementManualDateDate", "Date"], ["time", "achievementManualDateTime", "Time"]]) {
      const wrapper = doc.createElement("label"); wrapper.append(label("span", key, fallback));
      const input = doc.createElement("input"); input.type = type; input.step = "1"; input.dataset.unlockField = type;
      if (type === "date") { input.min = "1970-01-01"; input.max = dateValue(new Date(now())); }
      if (overlay) input.readOnly = true; // Overlay never opens a native picker or activates the window.
      wrapper.append(input); fields.append(wrapper); inputs[type] = input;
    }
    root.append(fields);
    const steppers = [];
    if (overlay) {
      const grid = doc.createElement("div"); grid.className = "manual-unlock-time-steppers";
      for (const [unit, key, fallback] of [["year", "achievementManualDateYear", "Year"], ["month", "achievementManualDateMonth", "Month"],
        ["day", "achievementManualDateDay", "Day"], ["hour", "achievementManualDateHour", "Hour"],
        ["minute", "achievementManualDateMinute", "Minute"], ["second", "achievementManualDateSecond", "Second"]]) {
        const group = doc.createElement("div"); group.className = "manual-unlock-time-step";
        const title = label("span", key, fallback); title.id = `${id}-${unit}`; group.append(title);
        group.setAttribute("role", "group"); group.setAttribute("aria-labelledby", title.id);
        const controls = doc.createElement("div");
        const value = doc.createElement("output"); value.dataset.dateUnit = unit;
        for (const delta of [-1, 1]) {
          const el = doc.createElement("button"); el.type = "button"; el.textContent = delta < 0 ? "−" : "+";
          el.dataset.dateAction = `${unit}:${delta}`;
          el.id = `${id}-${unit}-${delta < 0 ? "minus" : "plus"}`;
          el.setAttribute("aria-labelledby", `${el.id} ${title.id}`);
          el.onclick = () => {
            const next = new Date(chosen);
            if (unit === "year" || unit === "month") {
              const day = next.getDate(); next.setDate(1);
              if (unit === "year") next.setFullYear(next.getFullYear() + delta);
              else next.setMonth(next.getMonth() + delta);
              next.setDate(Math.min(day, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()));
            } else {
              const method = { day: "Date", hour: "Hours", minute: "Minutes", second: "Seconds" }[unit];
              next[`set${method}`](next[`get${method}`]() + delta);
            }
            if (next.getFullYear() < 1970 || next.getFullYear() > 9999) return;
            chosen = next; syncValues(); refresh();
          };
          if (delta < 0) controls.append(el, value); else controls.append(el);
        }
        group.append(controls); grid.append(group); steppers.push({ unit, value });
      }
      fields.append(grid);
    }
    const hint = label("p", "achievementManualDateHint", "Local time. The chosen date applies to all selected achievements."); root.append(hint);
    const error = label("p", "achievementManualDateInvalid", "Choose a valid date and time that is not in the future.");
    error.className = "manual-unlock-time-error"; error.setAttribute("role", "status"); root.append(error);
    function result() {
      if (!custom) return { valid: true };
      const earnedTime = parseLocal(inputs.date.value, inputs.time.value, now());
      return earnedTime === null ? { valid: false } : { valid: true, earnedTime };
    }
    function syncValues() {
      inputs.date.value = dateValue(chosen); inputs.time.value = timeValue(chosen);
      const parts = { year: chosen.getFullYear(), month: chosen.getMonth() + 1, day: chosen.getDate(),
        hour: chosen.getHours(), minute: chosen.getMinutes(), second: chosen.getSeconds() };
      steppers.forEach(({ unit, value }) => { value.textContent = unit === "year" ? String(parts[unit]) : pad(parts[unit]); });
    }
    function refresh() {
      current.setAttribute("aria-pressed", String(!custom)); specific.setAttribute("aria-pressed", String(custom));
      fields.hidden = !custom; error.hidden = result().valid;
      root.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
    }
    current.onclick = () => { custom = false; refresh(); };
    specific.onclick = () => { custom = true; refresh(); };
    for (const input of Object.values(inputs)) input.addEventListener("input", refresh);
    syncValues(); refresh();
    return { element: root, result };
  }
  const api = { validateTimestamp, parseLocal, createControl };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.ManualAchievementTime = api;
})();
