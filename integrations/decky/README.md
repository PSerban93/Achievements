# Achievements by JokerVerse for Decky

Optional Quick Access panel for the native Linux Achievements application. Decky Loader must be installed separately. This plugin does not install or patch Steam, Decky Loader, games or emulators.

## Features

- Active config and store, achievement count, saved playtime.
- Playtime uses the desktop application's UI language (for example, Turkish `23s 10dk`). The application supplies the formatted value independently of the achievement/schema language.
- Achievement titles/descriptions in the application's achievement language, progress and rarity.
- Separate, localized Unlocked and Locked sections. Pagination follows this order across the full filtered list; pinned achievements stay first within Locked. Empty sections are hidden.
- Compact Quick Access layout with a game summary, search, a filter dropdown and 20 achievements per page. Rows show cached color/gray thumbnails, status, rarity/trophy badges and progress. Activate a row to expand its title, description and unlock time; use the compact pin button or the controller's secondary action to Pin/Unpin.
- Pin/unpin through the same store used by the main table and overlay. Confirmed unlocks remove pins through the application's existing reconciliation.
- Open the application or the active overlay from the top action bar. Per-achievement navigation buttons are not repeated in the list.
- Authenticated local socket, protocol-version checks and reconnect polling. No network listener or independent achievement watcher.

Background Steam UI toast delivery is implemented for achievements, Platinum, progress and playtime. Choose **Steam / Decky** separately in each profile's preset/method selector in **Settings → Notifications**. This includes Rare, Platinum and platform-specific profiles. Automatic is no longer offered for new selections; an already saved Automatic setting retains its previous routing until another method is chosen. Settings tests respect the selected delivery method; Customisation tests remain animation previews. The plugin listens even when its Quick Access panel is closed. Title, body, icon and mute rules come from Achievements. Steam owns the toast appearance; existing Achievements/SAN presets remain a separate notification method.

The plugin distinguishes toast submission from rendering. Recording uses the rendered event when available and otherwise retains the event time. Automatic screenshots require a prepared capture source on Wayland and confirmation that the popup rendered. Steam/compositor settings control popup visibility and capture layers. See [Linux recording and notification details](../../docs/build/linux-recording.md).

## Build

To create the installable ZIP, run these commands from the **application repository root**:

```sh
npm run build:decky
```

This prepares the plugin's build dependencies with its committed lockfile and writes `dist/Achievements-Decky-<version>.zip`. Unchanged build dependencies are reused on subsequent builds. Plugin dependencies remain separate from the desktop application's dependencies; development tools are included even when the parent environment omits dev dependencies. The ZIP can be built on Windows or Linux and copied to the Bazzite/SteamOS machine; it contains JavaScript and Python, with no platform-specific native binary.

`npm run dist:linux` also generates this ZIP automatically, alongside the AppImage and tar.gz. It remains a separate installation in Decky, not part of the AppImage's runtime. `npm start`, `npm run pack:linux`, macOS builds and Windows application builds do not build the plugin.

Do not ZIP the source directory `integrations/decky` yourself. The installable archive must contain one top-level `Achievements` directory with `plugin.json`, `package.json`, `main.py` and the compiled `dist/index.js`. Running `npm run build` inside `integrations/decky` only compiles the interface; it does not create the installable ZIP. The desktop AppImage does not install this plugin automatically.

## Install and connect

1. Install Decky Loader using its official instructions.
2. In Decky settings, enable **Developer mode**, then use **Developer → Install Plugin from ZIP File** and select `Achievements-Decky-<version>.zip`. Select this generated ZIP, not the source folder or an outer GitHub Actions artifact archive. Alternatively, extract its `Achievements` directory to the loader's plugins directory in Desktop Mode. Reload the plugin through Decky after a manual installation.
3. Start the native Linux Achievements application and complete first-run setup.
4. Enable **Settings → Folders & Platforms → Enable optional Decky integration**.
5. Open **⋯ → Achievements by JokerVerse**. Select a config in the application if none is active.
6. For toast delivery, select **Steam / Decky** in the desired notification profiles, then use **Check Decky connection** and the profile's own Test button. **Test Steam / Decky notification** remains a connection diagnostic. Leave the plugin loaded; its panel can be closed. Update both the application and the plugin for the compact UI, localized labels and thumbnails.

The application must remain running. The existing application startup option can start it in Game Mode; this plugin does not create another instance or service.

## Upgrade from 0.3.0 or earlier

Decky uses the manifest name as the plugin identifier. Version 0.3.1 registers **Achievements by JokerVerse**. Remove the previous **Achievements** plugin through Decky before installing the new ZIP, so the old backend and notification listener are not left loaded under the old name. The ZIP directory (`Achievements`) and npm package identifier remain unchanged. This removes only the Decky plugin, not the desktop application's configs, schemas, preferences, pins or captures. The application does not need to be reinstalled for this plugin-only update.

The achievement filter keeps its selection through polling and Quick Access panel remounts during the current plugin session. Both native option objects and direct-value selection callbacks are accepted; invalid callbacks retain the current filter. A plugin reload starts a new view session.

## Connection and removal

The application writes a private `decky/bridge.json` beside its Linux preferences (normally `~/.config/Achievements/decky/bridge.json`). This contains a short-lived socket location and a token. Do not share it in diagnostics. The socket is accessible only to the desktop user. Credentials are replaced when the bridge restarts.

The plugin reads the descriptor again for each request, so an application restart does not require re-pairing. Custom `XDG_CONFIG_HOME` paths must be available to both application and Decky. The backend deliberately ignores a loader service's root-owned configuration directory.

Disable the integration to close the socket and remove its descriptor. Remove the plugin through Decky to uninstall it. Neither operation deletes configs, schemas, achievements or pins.
