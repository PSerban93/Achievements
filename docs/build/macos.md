# macOS native components

The macOS build includes native Schema Parse, background controller input, notifications, overlay and screen/system-audio recording. Its Apple-native helpers are prepared on macOS and remain separate from Windows and Linux runtimes.

## Build locally

Use macOS 13 or newer, Node.js 24, Git, Xcode Command Line Tools, and Python 3.11
or newer (3.12 is the CI baseline). Node and Python must both use the target
architecture: x64 on Intel, arm64 on Apple Silicon. Python is a build dependency,
not an installed-app requirement. Set `ACHIEVEMENTS_BUILD_PYTHON` to a Python
executable path if `python3` resolves to the system's older Python.
An explicit `--arch=x64` or `--arch=arm64` must match the active Node/Python
environment. Preparation rejects a different architecture; that flag does not
cross-compile Python or the bundled runtime.

```sh
npm ci --include=dev --include=optional
npm run prepare:mac
npm run dist:mac
```

`npm start`, `pack:mac`, and `dist:mac` also prepare missing/outdated components.
The first preparation downloads the pinned generator source and installs Python
build dependencies in `.cache/macos-build/<arch>/venv`. It does not install global
packages or modify an installed application's runtime.
If source-start preparation fails, `npm start` prints the error and still launches
with available fallbacks. Packaging remains strict and fails rather than shipping
missing native components.

The build produces `dist/Achievements-<version>-mac-<arch>.dmg` and `.zip`.
Distribute those files, not `node_modules` or build caches. By default the app is
ad-hoc signed, without notarization, and uses manual updates. This is an
experimental distribution and can trigger Gatekeeper. Developer ID signing and
notarization require separate Apple credentials. Set
`ACHIEVEMENTS_MACOS_SIGNING=developer-id` to enable them for a local build;
see the [signing policy](../../build/macos-signing-policy.js) for supported credentials.
Native resource architectures and hashes are checked
during packaging. No sandbox-disabling launch arguments are added.

## Schema Parse

`build/macos-schema-source.json` pins the Detanup generator and Steam client
source. `build/prepare-macos.js` builds `generate_emu_config` with PyInstaller,
includes Python, CA certificates and dependency license files, and records the
resolved dependencies and SHA-256 hashes in a provenance manifest. Changing the
source/build recipe invalidates the cached archive. Transitive package versions
are recorded in provenance; a freshly resolved build is not claimed to be
bit-for-bit reproducible.

The distributable archive and its provenance manifest belong in `tools/`, like
the Windows and Linux Schema Parse runtimes, and are not ignored by Git:

- Intel: `schema_parse_macos_x64.tar.gz` and `schema_parse_macos_x64.provenance.json`.
- Apple Silicon: `schema_parse_macos_arm64.tar.gz` and `schema_parse_macos_arm64.provenance.json`.

Generate each pair on a Mac of the matching architecture with `npm run prepare:mac`
and include the archive and manifest together when updating the repository. Do
not rename a Windows/Linux archive or an archive built for another architecture.
Preparation verifies an existing pair and rebuilds it when missing, outdated or
invalid; a fresh clone can therefore still build when its architecture's pair
has not yet been added. Build caches in `.cache/macos-build/` and Swift helpers
in `utils/vendor/macos-native/` remain ignored and are prepared locally.
Installed resources are under `Achievements.app/Contents/Resources/tools`.
The package contains only its own architecture's runtime, rather than using the
Linux ELF binary or the Windows `.exe`.
The existing preparation transaction extracts a writable runtime under the app's
userData `tools/schema_parse`; it preserves login/token and output state through
the existing mutable-file rules. Extraction rejects links and escaping paths;
framework symlinks are dereferenced while constructing the archive. Runtime
validation checks the Mach-O CPU architecture. Existing JSON/community fallbacks
remain available when native generation fails.

On macOS, launch metadata prefers the Mac row in Steam's launch configuration.
A `.app` name is not used as a process name: the installed bundle's
`CFBundleExecutable` identifies its runtime. The SteamDB fallback follows the
same rule. Config indexing and launching repair old Windows `.exe` names when a
native executable can be verified, keeping native aliases and other config
fields. An empty executable can be resolved only from one matching installation
and an unambiguous native candidate. Explicit Wine configurations are preserved;
no process is inferred by merely removing `.exe`. Windows and Linux retain their
previous metadata selection and process matching.

## Background startup and reopening

Automatic startup is managed by the user in **System Settings → General → Login
Items & Extensions → Open at Login → +**: select `/Applications/Achievements.app`.
Settings shows these instructions instead of the Start with system checkbox on
macOS. The application does not register, query or remove Electron login items;
it leaves the system's manual entry alone. Legacy `startWithWindows` preferences
are ignored on macOS. Windows Task Scheduler and Linux autostart/systemd retain
their existing behavior. This manual route has been verified with the local
experimental macOS build. Developer ID signing and notarization are needed for
the signed release/update route documented above.

`startInTray` hides only the initial main window. A Dock activation, relaunch of
the already-running application, or the menu-bar menu's Show item explicitly
restores that window regardless of the startup preference. A minimized window
is restored before showing/focusing it; if it was closed, reopening creates it
with `forceShow`. Other helper/notification windows do not block this action.
The status icon has 18-point and 2x representations, and uses the native macOS
menu without a competing click-to-focus handler. Separate browser and thumbnail
helper processes use accessory activation policy so they do not add Dock icons.
The main application retains its existing activation policy. A Recent Applications entry without a running indicator is not another
running instance.

## Overlay and controller

Achievement notifications (including native/SAN presets and Platinum), default
Progress and Playtime windows use macOS `panel` windows with `focusable: false`
and `showInactive()`. Their workspace flags explicitly allow fullscreen Spaces.
Electron's NSPanel supplies the non-activating style and fullscreen auxiliary
behavior; `skipTransformProcessType` avoids per-notification transformations of
the entire application's Dock/activation policy. `notifications.log` records
`notification:macos:window-policy` with the kind and requested bounds. Windows and Linux use their own window options and presentation calls.

The macOS overlay uses Electron's non-activating `panel` window type, the
`screen-saver` window level and `visibleOnFullScreen` workspace behavior. Passive
workspace changes (creation, showing, reasserting and hiding) use
`skipTransformProcessType` as well: the panel already provides fullscreen
auxiliary behavior, so toggling it must not transform the whole app between
foreground and UIElement. Electron documents that rapid DockHide/DockShow
transformations can leave duplicate Dock icons. Notification windows use the
same protection. Existing Recent Applications entries are managed by macOS and
are separate from the running application's Dock icon. Passive
presentation uses `showInactive()` and stays non-focusable. It must not call
`blur()` after presentation or when applying the Mac focus policy: Electron's
macOS implementation orders a blurred window to the back. Other platforms keep
their existing window types and focus behavior.

macOS header drag uses the existing renderer pointer state machine with separate
Mac IPC. It is available only in Interaction Mode, excludes controls, and ends on
pointer release, loss of capture, hiding, interaction-off, resize, or window close.
The Windows hook and Linux input/placement providers are unchanged.

`achievements-controller-macos` uses Apple's GameController framework with
`shouldMonitorBackgroundEvents = true`. It feeds normalized snapshots to the
existing overlay controller manager. Main-window navigation retains the browser
Gamepad API; native snapshots are not injected a second time into that renderer.
Device removal and stale snapshots release buttons. PS/Home and touchpad require
actual device/OS support. The helper does not promise to consume input exclusively
or prevent the game from receiving the same controller buttons.

## Recording

`achievements-recorder-macos` uses ScreenCaptureKit for the entire notification
display and system audio, VideoToolbox hardware H.264, and AVAssetWriter MP4/AAC.
There is no external recorder application and no bundled FFmpeg. Output is SDR.
Settings have separate macOS enable, 30/60 FPS, 0–60 seconds Before/After, and
maximum-width preferences. At least one second of total material is requested.
H.264 bitrate is `width * height * fps / 12` bits/second, clamped to 4–24 Mbps;
AAC audio is 192 kbps. Hardware encoder failure is explicit, without silently
switching to a costly software encoder.

Allow Screen Recording for Achievements in System Settings → Privacy & Security.
macOS may require an application restart after a permission change. Check setup
verifies a real encoded frame; the test saves a short 2+2-second clip in the
profile's `cache` directory and shows its path and player. Stop active config
recording before running that separate test. Screenshot capture stays on its
existing implementation.

Normal clips anchor their timestamp to the notification visibility signal and
retain the existing fallback for unsupported notification templates. Video and
audio retain their common capture-clock timestamps. A compressed-video ring and
PCM audio ring preserve pending pre-roll while waiting for post-roll. The audio
callback copies the PCM payload into an application-owned CMBlockBuffer, keeping
the original format and timing, then releases the original ScreenCaptureKit
sample. Retaining capture-pool samples in a long replay ring can stop audio
delivery after the pool fills. Shallow sample copies are not sufficient. Memory
accounting includes the owned block length even if sample sizes are omitted.
No gain, resampling or silence replacement is applied. Exports
start from a keyframe, so duration can include up to about one extra GOP. Partial
buffer material is saved when it still contains the notification. Shutdown drains
pending exports; hard termination or permission loss can still prevent a save.

MP4 audio and video are supplied through separate readiness callbacks on a serial
input queue. A backpressured track yields to the other track; each input is marked
finished immediately after its last sample. Finalization starts only when every
input has finished. Only the export worker waits for completion, leaving capture
and input callbacks free to run. Export timeout errors include per-track sample
counts and the writer status. Updating `recorder.swift` automatically rebuilds the
helper on the next macOS preparation/build; no cache deletion is needed.

The saved-record event includes `audioDiagnostics` (PCM sample count/duration,
timestamp coverage, largest source gap and input format) and `audioAppended`
(buffers/samples accepted by AVAssetWriter). Capture statistics include received
and buffered audio counts. `audio: true` alone indicates audio buffers, not an
audible or complete track. `audioCopyErrors` must remain zero; copy failures are
reported without falling back to retaining capture-owned samples. Compare
these fields with the actual MP4 audio
duration when diagnosing a recording whose sound ends early. This telemetry
does not change capture timing, gain, encoding or append behavior.
