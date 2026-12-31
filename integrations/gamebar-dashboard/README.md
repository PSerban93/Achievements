# Achievements Dashboard for Xbox Game Bar

A full-library trophy dashboard for Xbox Game Bar, made for controllers: pick a game,
browse its trophies, open one to see grade, rarity, unlock date and progress.

It is a separate package from the Store widget, so both can be installed together. It only reads
data: browsing a game never changes the game that is active in Achievements.

## Build and install

Requirements: Windows 10 19041 or later (x64), **Developer Mode** turned on, and the .NET 10 SDK.
Visual Studio and the Windows SDK are not needed.

```powershell
dotnet build -c Release -o "$HOME\AchievementsDashboard"
Add-AppxPackage -Register "$HOME\AchievementsDashboard\AppxManifest.xml"
```

Windows runs the widget from that folder, so keep it. Then open Game Bar (`Win + G`), open the widget
menu and choose **Achievements Dashboard**. Achievements must be running.

To remove it: `Get-AppxPackage Achievements.GameBarDashboard | Remove-AppxPackage`, then delete the folder.

## Controls

| Page | Controller | Keyboard |
| --- | --- | --- |
| Everywhere | D-pad / left stick, **A** open, **B** back | Arrows, Enter, Esc |
| Trophies | **X** or triggers filter, **Y** sort | F, O |
| Details | Left / right previous and next, **A** reveals a hidden trophy | Arrows, Enter |

The bumpers are not used because Game Bar switches widgets with them.

## Protocol

The desktop app opens one private named pipe per widget package (`utils/gamebar-widget-bridge.js`).
This package sends one JSON line per connection, with `protocolVersion: 1`, and gets one line back
(`utils/gamebar-dashboard.js`):

- `get-library`: every game with its progress, plus the one being played.
- `get-game` with `configName`: trophies and artwork of that game.

Both accept `knownRevision` and answer `not-modified` when nothing changed. The widget asks every two
seconds, only while it is visible. Images are copied to the package's `LocalState`.

The package family name depends on `Name` and `Publisher` in `AppxManifest.xml`. If you change them,
update `DASHBOARD_WIDGET_PACKAGE_FAMILY_NAME` too.
