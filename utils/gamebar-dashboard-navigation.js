"use strict";

// Where the Game Bar dashboard should go next: to the trophy of the notification on screen
// when the user opens Game Bar, or back to the page they were on when leaving full screen.
const AFTER_NOTIFICATION_MS = 1500; // A button pressed just as the notification disappears.
const RETURN_MS = 15000;

function createDashboardNavigation({ now = Date.now, logger = null } = {}) {
  let notice = null, place = null;
  const fresh = (entry) => entry && now() <= entry.until ? entry : null;

  return {
    // The latest notification wins.
    notificationShown({ configName, achievementId }) {
      if (!configName || !achievementId) return () => {};
      const entry = { configName, achievementId, until: Infinity };
      notice = entry;
      return () => { entry.until = now() + AFTER_NOTIFICATION_MS; };
    },
    // The full-screen page is closing and Game Bar is about to open.
    returnTo({ configName, achievementId }) {
      place = { configName, achievementId, until: now() + RETURN_MS };
      return { status: "ok" };
    },
    // Still waiting for Game Bar to open after the full-screen page.
    isReturning: () => !!fresh(place),
    // Game Bar has opened with the widget in it. Every destination is used once.
    widgetShown() {
      const back = fresh(place), unlocked = fresh(notice);
      place = null;
      if (back) {
        if (!back.configName) return { status: "ok" };
        return { status: "ok", open: { configName: back.configName, trophyId: back.achievementId, fullScreen: false } };
      }
      notice = null;
      if (!unlocked) return { status: "ok" };
      logger?.info?.("dashboard-navigation:notification-opened", { configName: unlocked.configName });
      return { status: "ok", open: { configName: unlocked.configName, trophyId: unlocked.achievementId, fullScreen: true } };
    },
  };
}

module.exports = { createDashboardNavigation };
