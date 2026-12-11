"use strict";

(function expose(root) {
  function create({ document, text, formatText, formatNumber, platformLabel, createPlatformIcon }) {
    const filter = document.getElementById("settingsStatsPlatformFilter");
    const sort = document.getElementById("settingsStatsSort");
    const direction = document.getElementById("settingsStatsSortDirection");
    const list = document.getElementById("settingsStatsPlatformRows");
    const rows = new Map();
    const t = (key, fallback) => text(`settings.stats.${key}`, fallback);
    const number = value => formatNumber(Number(value) || 0);
    const percent = value => `${formatNumber(Math.max(0, Math.min(100, Number(value) || 0)), 1)}%`;
    const element = (tag, className, value) => {
      const node = document.createElement(tag); if (className) node.className = className;
      if (value !== undefined) node.textContent = value;
      return node;
    };
    const set = (id, value) => { document.getElementById(id).textContent = value; };
    const coverage = metric => formatText("settings.stats.coverageActive", {
      tracked: number(metric.trackedConfigs), total: number(metric.activeConfigs),
    }, "Achievement data is available for {tracked} of {total} active configs.");
    let metrics = null, selected = "", sortKey = "name", ascending = true, filterIdentity = "";

    function makeRow(platform) {
      const node = element("details", "settings-stats-platform-row"); node.dataset.platform = platform;
      const summary = element("summary", "settings-stats-platform-summary");
      const identity = element("span", "settings-stats-platform-name");
      const icon = createPlatformIcon(platform); icon.classList.add("settings-stats-platform-icon");
      const name = element("span"); identity.append(icon, name);
      const cell = className => {
        const node = element("span", className), label = element("span", "settings-stats-cell-label"), value = element("span", "settings-stats-cell-value");
        node.append(label, value); return { node, label, value };
      };
      const configs = cell("settings-stats-platform-configs");
      const achievements = cell("settings-stats-platform-achievements");
      const completion = cell("settings-stats-platform-completion");
      const track = element("span", "settings-stats-progress-track"), fill = element("span", "settings-stats-progress-bar");
      track.setAttribute("aria-hidden", "true"); track.append(fill); completion.node.append(track);
      const arrow = element("span", "settings-stats-row-arrow"); arrow.setAttribute("aria-hidden", "true");
      summary.append(identity, configs.node, achievements.node, completion.node, arrow);
      const extra = element("div", "settings-stats-platform-extra"), facts = element("dl", "settings-stats-platform-facts");
      const fields = [
        ["totalConfigs", "totalConfigs", "Total Configs"], ["ignoredConfigs", "ignoredConfigs", "Ignored configs"],
        ["perfectGames", "completedConfigs", "Completed configs"], ["inProgressGames", "inProgressConfigs", "Configs in progress"],
        ["notStartedGames", "notStartedConfigs", "Not started configs"], ["lockedAchievements", "lockedAchievements", "Locked Achievements"],
      ].map(([field, key, fallback]) => {
        const pair = element("div"), label = element("dt"), value = element("dd"); pair.append(label, value); facts.append(pair);
        return { field, key, fallback, label, value };
      });
      const available = element("p", "hint settings-stats-row-coverage");
      extra.append(facts, available); node.append(summary, extra);
      return { node, summary, name, configs, achievements, completion, fill, fields, available };
    }

    function renderRow(view, metric, label) {
      view.name.textContent = label;
      view.configs.label.textContent = t("configs", "Configs");
      view.configs.value.textContent = number(metric.activeConfigs);
      view.achievements.label.textContent = t("achievements", "Achievements");
      view.achievements.value.textContent = `${number(metric.unlockedAchievements)} / ${number(metric.totalAchievements)}`;
      view.completion.label.textContent = t("completionRate", "Overall Completion");
      view.completion.value.textContent = percent(metric.completionRate);
      view.fill.style.width = `${Math.max(0, Math.min(100, Number(metric.completionRate) || 0))}%`;
      view.summary.setAttribute("aria-label", [label,
        `${t("configs", "Configs")}: ${view.configs.value.textContent}`,
        `${t("achievements", "Achievements")}: ${view.achievements.value.textContent}`,
        `${t("completionRate", "Overall Completion")}: ${view.completion.value.textContent}`,
        t("details", "Details"),
      ].join(" · "));
      for (const field of view.fields) { field.label.textContent = t(field.key, field.fallback); field.value.textContent = number(metric[field.field]); }
      view.available.textContent = coverage(metric);
    }

    function syncFilter(platforms) {
      if (selected && !platforms.some(item => item.platform === selected)) selected = "";
      const identity = JSON.stringify(platforms.map(item => [item.platform, item.label]));
      if (identity !== filterIdentity) {
        const existing = new Map(Array.from(filter.options, option => [option.value, option]));
        const option = (value, label) => {
          const node = existing.get(value) || element("option"); node.value = value; node.textContent = label; return node;
        };
        filter.replaceChildren(option("", t("allPlatforms", "All platforms")), ...platforms.map(item => option(item.platform, item.label)));
        filterIdentity = identity;
      } else filter.options[0].textContent = t("allPlatforms", "All platforms");
      filter.value = selected;
    }

    function render(next = metrics) {
      if (!next) return;
      metrics = next;
      const platforms = metrics.platformRows.map(row => ({ ...row, label: platformLabel(row.platform) }))
        .sort((left, right) => left.label.localeCompare(right.label, undefined, { sensitivity: "base" }) || left.platform.localeCompare(right.platform));
      syncFilter(platforms);
      const scope = selected ? platforms.find(row => row.platform === selected) : metrics;
      const ids = {
        settingsStatsTotalConfigs: "totalConfigs", settingsStatsActiveGames: "activeConfigs", settingsStatsIgnoredGames: "ignoredConfigs",
        settingsStatsPerfectGames: "perfectGames", settingsStatsNotStartedGames: "notStartedGames", settingsStatsInProgressGames: "inProgressGames",
        settingsStatsTotalAchievements: "totalAchievements", settingsStatsUnlockedAchievements: "unlockedAchievements", settingsStatsLockedAchievements: "lockedAchievements",
      };
      for (const [id, key] of Object.entries(ids)) set(id, number(scope[key]));
      set("settingsStatsActivePlatforms", number(selected ? Number(scope.activeConfigs > 0) : metrics.activePlatforms));
      set("settingsStatsCompletionValue", percent(scope.completionRate));
      const completion = Math.max(0, Math.min(100, Number(scope.completionRate) || 0));
      document.getElementById("settingsStatsCompletionBar").style.width = `${completion}%`;
      const progress = document.getElementById("settingsStatsCompletionTrack");
      progress.setAttribute("aria-valuenow", completion.toFixed(1)); progress.setAttribute("aria-valuetext", percent(completion));
      set("settingsStatsCoverage", coverage(scope));
      for (const key of ["perfectGames", "inProgressGames", "notStartedGames"]) {
        const fraction = scope.trackedConfigs > 0 ? scope[key] / scope.trackedConfigs * 100 : 0;
        document.querySelector(`[data-stats-segment="${key}"]`).style.width = `${Math.max(0, Math.min(100, fraction))}%`;
      }
      sort.value = sortKey;
      const orderKey = ascending ? "ascending" : "descending";
      const orderLabel = t(orderKey, ascending ? "Ascending" : "Descending");
      direction.textContent = ascending ? "↑" : "↓";
      direction.title = orderLabel; direction.setAttribute("aria-label", orderLabel);
      direction.dataset.i18nTitle = direction.dataset.i18nAriaLabel = `settings.stats.${orderKey}`;

      const focused = document.activeElement, focusWasInList = list.contains(focused);
      const keys = new Set(platforms.map(row => row.platform));
      for (const [key, view] of rows) if (!keys.has(key)) { view.node.remove(); rows.delete(key); }
      platforms.sort((left, right) => {
        const difference = sortKey === "name" ? left.label.localeCompare(right.label, undefined, { sensitivity: "base" }) : left[sortKey] - right[sortKey];
        return (ascending ? 1 : -1) * difference || left.label.localeCompare(right.label) || left.platform.localeCompare(right.platform);
      });
      platforms.forEach((metric, index) => {
        let view = rows.get(metric.platform);
        if (!view) { view = makeRow(metric.platform); rows.set(metric.platform, view); }
        renderRow(view, metric, metric.label);
        view.node.hidden = !!selected && metric.platform !== selected;
        if (list.children[index] !== view.node) list.insertBefore(view.node, list.children[index] || null);
      });
      document.getElementById("settingsStatsPlatformEmpty").hidden = platforms.some(row => !selected || row.platform === selected);
      if (focusWasInList && document.activeElement !== focused) {
        if (focused.isConnected && !focused.closest("[hidden]")) focused.focus({ preventScroll: true });
        else filter.focus({ preventScroll: true });
      }
    }

    filter.addEventListener("change", () => { selected = filter.value; render(); });
    sort.addEventListener("change", () => {
      sortKey = ["name", "activeConfigs", "unlockedAchievements", "completionRate"].includes(sort.value) ? sort.value : "name";
      ascending = sortKey === "name"; render();
    });
    direction.addEventListener("click", () => { ascending = !ascending; render(); });
    return { render };
  }
  root.LibraryStatsView = { create };
})(typeof window !== "undefined" ? window : globalThis);
