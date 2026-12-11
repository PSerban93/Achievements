"use strict";

// Describes implemented providers, not a promise of support for every desktop.
function getPlatformCapabilities({ platform = process.platform, arch = process.arch, env = process.env, linuxSession } = {}) {
  const windows = platform === "win32", linux = platform === "linux", mac = platform === "darwin";
  const desktop = linux ? linuxSession || require("./linux-session").getLinuxSession({ env }) : null;
  const session = linux ? desktop.desktopSession : platform;
  return {
    platform, arch, session, experimental: !windows,
    windowBackend: linux ? desktop.backend : platform,
    notificationPlacement: !linux || desktop.windowControl === true,
    nativeNotificationFallback: linux && desktop.windowControl !== true,
    gameMode: linux && (env.ACHIEVEMENTS_GAMESCOPE === "1" || /gamescope/i.test(env.XDG_CURRENT_DESKTOP || "") || /gamescope/i.test(env.DESKTOP_SESSION || "")),
    nativeRecorder: windows || linux && arch === "x64" || mac && ["x64", "arm64"].includes(arch), externalReplay: windows, hdrCapture: windows,
    nativeWindowsNotifications: windows, processEventWatcher: windows,
    hookOverlayShortcuts: windows, controllerBackendSelection: windows, lumaPlayWatcher: windows,
    gameBar: windows, achievementEnabler: windows && arch === "x64",
    backgroundController: windows || linux || mac, schemaParse: require("./schema-parse-platform").getSchemaParsePlatform(platform, arch).supported,
    screenshot: windows || mac || linux && session !== "headless",
    overlay: windows || mac || linux && desktop.windowControl === true,
    startup: windows || mac || linux,
  };
}

module.exports = { getPlatformCapabilities };
