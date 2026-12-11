(function (root) {
  "use strict";
  // Reuse the pointer state machine, but keep platform wiring and IPC separate.
  root.AchievementsMacOverlayDrag = {
    attach({ handle, api }) {
      return root.AchievementsLinuxOverlayDrag.attach({ handle, api: {
        startLinuxOverlayDrag: () => api.startMacOverlayDrag(),
        moveLinuxOverlayDrag: token => api.moveMacOverlayDrag(token),
        endLinuxOverlayDrag: token => api.endMacOverlayDrag(token),
      } });
    },
  };
})(globalThis);
