# Linux recording and Steam / Decky notifications

## Scope

Linux x64 has a separate integrated recorder. Windows continues to use its
existing executable, settings, capture and NVIDIA/AMD replay providers. macOS has
its own [ScreenCaptureKit/VideoToolbox recorder](macos.md#recording), separate from
this Linux helper. No OBS or other recording application is required on the user's
machine.

The native helper and its client/media libraries are bundled under
`resources/linux-recorder/`. Build output in `utils/vendor/linux-recorder/` is
ignored by Git and excluded from the Windows installer. The Linux build prepares
and verifies it automatically from the checked-in sources. Do not copy Windows
`node_modules` or Windows native helpers to Linux.

## Build

Build on Linux x64 with Node.js 24 and its bundled npm:

```sh
node --version
npm --version
npm ci --include=dev --include=optional
npm run dist:linux
```

`node --version` must report `v24.x` for this documented build setup. Node.js 18
cannot load the current build dependencies and can fail with `ERR_REQUIRE_ESM`
or `require() of ES Module`. After switching Node.js versions, rerun the `npm ci`
command above. Including `dev` explicitly ensures that the packaging tools are
installed even if npm is configured to omit development dependencies.

`dist:linux`, `pack:linux` and `prepare:recorder:linux` check the recorder build
prerequisites before downloading/compiling media sources. A Linux x64 `npm start`
also prepares a missing/stale helper automatically through `prestart`. A verified
existing runtime is reused without installing development packages. Windows and
macOS startup do not probe Linux dependencies or invoke a package manager.

When prerequisites are missing, the preparation script lists all missing tools,
pkg-config/header dependencies and PipeWire client/SPA modules, then installs
only the corresponding packages. Debian/Ubuntu/Mint use `apt-get`; Fedora uses
`dnf`. Bazzite/Fedora Atomic uses the isolated helper build described below when
prerequisites are missing, avoiding host graphics-library version conflicts. Installation uses the
system repositories and may ask for your password through `sudo` in the terminal.
Only package installation is elevated; do not run the entire build or Electron
as root. Without a terminal, passwordless sudo/root access is required; a failure
stops preparation with the package-manager error rather than hanging for input.

On Bazzite/Fedora Atomic, preparation uses rootless Podman and the official
`docker.io/library/node:24-bookworm` image when development prerequisites are
missing. Only the recorder helper is compiled in the container; Electron, games,
capture permissions and GPU drivers stay on the host. The first run downloads
the image and installs its Debian build packages. Build output belongs to the
calling desktop user and is verified on the host before use. No display, audio,
input devices or desktop credentials are passed into the container, and host
files are not relabeled or recursively chowned. The project directory is mounted
at `/workspace`; use a path without colons or commas. Only the project tree is
mounted, and the build runs checked-in preparation scripts from that tree.

The isolated cache is `dist/.cache/linux-recorder-container`, separate from native
host builds. `ACHIEVEMENTS_LINUX_RECORDER_BUILD=container` explicitly selects this
mode on another Linux x64 host; `host` explicitly selects native preparation.
There is no automatic fallback from a failed container build to replacing host
packages. If Podman is unavailable, preparation stops with instructions to use a
development environment or a prepared AppImage.

With explicit `ACHIEVEMENTS_LINUX_RECORDER_BUILD=host`, Bazzite/Fedora Atomic
stages missing packages for the next boot. Preparation then stops
with a restart-required message (exit code 75); restart the machine and rerun the
same command. It never restarts the system or changes its read-only mode itself.
Host repositories can still conflict with pinned Bazzite package versions; do not
force a downgrade or replace the host GPU libraries to build the recorder.
Repeating preparation before reboot does not reinstall a matching staged request.
In a Fedora Distrobox/container it installs into the container using `dnf`, not
into the host. Unknown distributions, including a read-only SteamOS host, require
manual preparation or a supported development container. Installed AppImages do
not install build tools or invoke these scripts.

For a read-only prerequisite check:

```sh
node build/linux-recorder-dependencies.js --check
```

To disable automatic package installation, set
`ACHIEVEMENTS_AUTO_INSTALL_BUILD_DEPS=0` (also disables automatic container preparation). Missing prerequisites then stop the
build with the full list. For manual setup on Ubuntu/Debian:

```sh
sudo apt-get update
sudo apt-get install build-essential cmake pkg-config nasm patchelf curl zlib1g-dev \
  libpipewire-0.3-dev libpipewire-0.3-modules libspa-0.2-modules libpulse-dev \
  libglib2.0-dev libjson-glib-dev libva-dev libx11-dev
```

On Fedora/Bazzite, use a development environment with C/C++ tools, CMake,
pkgconf, NASM, patchelf, curl and the `pipewire-devel`, `pipewire-libs`,
`pulseaudio-libs-devel`, `glib2-devel`, `json-glib-devel`, `libva-devel`,
`libX11-devel`, `zlib-devel` packages. Bazzite host changes are unnecessary when using a
development container, but run the resulting application in the real desktop
session for capture tests. Package names and the available toolchain must be
checked against the installed distribution.

The first build compiles the media libraries and takes longer. Subsequent builds
reuse `dist/.cache/linux-recorder/`. Source archives have pinned versions and
SHA-256 hashes in `build/linux-recorder-sources.json`. The helper fingerprint
also includes its source and build script, so changed capture code is rebuilt.
For a source-only session, `npm start` prepares the helper before opening Electron;
`npm run prepare:recorder:linux` can prepare it separately. The first preparation
may take several minutes. Run the short test clip before starting a game's active recording session;
the setup check reports an already active recorder instead of opening a second
recording stream.

`runtime.json` records bundled file hashes. Preparation and packaging verify the runtime, including ELF format and a read-only `--probe` on Linux. The Linux workflow builds the packages and checks the AppImage, tar.gz and Decky ZIP formats and contents. These build checks use the checked-in scripts and do not require local media fixtures or regression suites.

## Recording setup and behavior

Audio/video timestamps use the monotonic capture timeline. PulseAudio monitor
capture compensates the reported stream latency, including negative latency
when samples arrive before playback. PipeWire requests presentation timestamp
metadata for both video and audio. Missing or incompatible timestamps use an
arrival-time estimate, reported as `audioTimingConfirmed: false` in `records.log`.
At startup, audio waits up to 500 ms for timing negotiation; buffered samples
are calibrated when timing becomes available rather than discarded.
Capture blocks retain their timestamps through buffering. Small audio clock
drift is corrected by bounded resampling in either direction; real interruptions
preserve timestamp gaps and never rewind already encoded audio. Shutdown drains
the resampler and the final partial AAC frame.

Unconfirmed arrival times are stabilized against the sample clock, with bounded
correction for callback jitter. If PipeWire has not provided confirmed timing
after startup, the helper also tries a PulseAudio output monitor. PipeWire keeps
working until the replacement actually delivers suitable samples; both sources
are never mixed. Before a real audio clock reset, buffered resampler/FIFO samples
are finished instead of being discarded. Declared silent PipeWire buffers remain
silence, and queued capture buffers are drained in bounded batches.

Recording statistics include `audioBackend`, `audioTimingSource`,
`audioTimingConfirmed`, signed `audioLatencyUs`, `audioClockErrorUs`,
`audioCompensationSamples`, `audioClockDiscontinuities` and
`audioOverlapDroppedSamples` (per-channel frames). The clock error measures the
input audio timeline against queued/encoded audio; it is not a perceptual A/V
sync measurement. Validate real screen/speaker alignment on the target desktop.

The helper identifies DRM vendors and PCI devices. It tries the identified
Intel/AMD VAAPI devices, then NVIDIA NVENC devices using explicit CUDA ordinals
matched to DRM by PCI identity. A single NVIDIA system therefore tries native
NVENC before a VAAPI compatibility route. Hybrid systems retain the deterministic
Intel/AMD-first order; this is not a measured performance comparison. Missing
device metadata retains automatic NVENC/default VAAPI compatibility routes,
followed by software OpenH264. GPU identity is never guessed from DRM numbering.

Each candidate converts and encodes an actual captured frame in a disposable
session, drains it and requires a compressed keyframe. That session is closed
before the production session opens; the production session's first frame is
also inside the fallback boundary. Probe and rejected-candidate packets never
enter the active replay buffer. Validation runs once at recorder startup, not
at every unlock. Encoders may still fail later during a running session; this
startup check does not promise seamless runtime migration between encoders.

Initialization, conversion, upload and first-frame failures remain in `records.log`
as `achievement-recorder:pipeline-compatibility-fallback`, including the encoder,
device, GPU identity, failing `stage`, elapsed time and available FFmpeg error
text. Readiness includes `encoderValidated`, `encoderValidationMs`, `gpuVendor`,
`gpuName` (reported device name or PCI identifier), `gpuPciBusId`, `gpuDriver` and
`gpuIdentityConfirmed`, plus `hardwareEncoder`, `encoderDevice`, `gpuLibraries`
and `vaapiDriverPath`. Automatic routes with unavailable device metadata report
unconfirmed identity instead of attributing the result to another GPU. A software fallback is not
proof that the GPU lacks an encoder: check those failure details first.

VA/DRM and C++ runtime libraries are staged in `lib/gpu-fallback`, separately
from the bundled media/desktop clients. The launcher prefers the installed host
libraries when available and the host C++ runtime is sufficiently recent. Older
or incomplete systems retain the bundled fallback. Host VAAPI driver directories
are discovered without overriding an explicit `LIBVA_DRIVERS_PATH`. No driver
is downloaded, installed or replaced by the packaged application.

Video uses a bounded pool of three buffers. PipeWire data is copied before its
buffer is returned, then shared immutably with the encoder; reading a frame no
longer clones its pixels. Audio and video have separate locks. Absolute frame
deadlines and an interruptible command wait replace the 2ms polling loop.

Performance statistics include process CPU percentage (100% means one fully
occupied core), average/max capture read and pixel-copy times, CPU conversion
and encoder submission times in microseconds, buffer allocations, busy frames,
missed frame deadlines and loop wakeups. These measure the helper process, not
total system/GPU usage. Lower FPS/width reduces continuous processing; reducing
Before/After mainly changes retention and saved clip length.

Slow-frame gaps within a single capture session retain their original MP4
timestamps rather than truncating the requested After interval at 250ms. A
player holds the preceding video frame through such a gap; this does not invent
missing pictures. Closing the source still saves only the available tail, and
different source/encoder sessions are never joined. Saved results include
`maxVideoGapMs` to distinguish full time coverage from smooth video.

In **Settings → Notifications → Achievements Records**, Linux exposes its own:

- recording enable toggle (off by default);
- 30/60 FPS;
- independent Before and After lengths, 0–60 seconds each (at least one second
  in total);
- maximum width: 1280, 1920, 2560 or 3840 pixels;
- **Check recording setup** and **Save a test recording**. The test is a real
  screen recording; its player appears in Settings. Test clips are kept in the
  application's cache and cleaned after seven days when another test is made.
  Their location is normally
  `~/.config/Achievements/cache/recording-check-<UUID>.mp4`, not the configured
  achievement-records folder. Settings shows the saved path and **Open folder**;
  `linux-recorder:settings-check` logs `recordTest`, `testPath`, `testBytes` and
  `durationMs` after validating that the helper's reported file exists and is
  nonempty. A new test while normal recording is active is refused explicitly:
  close the active config or turn recording off first. It does not stop the
  active game's capture or show an older test clip as the new result.

Settings are saved under Linux-specific preference keys. An existing Windows
AMD/NVIDIA method is retained and does not activate a Windows provider on Linux.
The monitor follows the application's notification-monitor selection.

On X11, the helper captures that monitor's root-window region. On Wayland it
uses ScreenCast and PipeWire. A portal picker may be shown; select the monitor
used for notifications. Where supported, a private restore token beside the
preferences restores this choice on later sessions. Revoked permissions and
ambiguous/unmatched monitor metadata require setup again; another monitor is
not silently substituted. Gamescope discovery accepts a unique video source
owned by the user's Gamescope process; otherwise it attempts the portal.

In KDE's picker, select the complete physical notification monitor, not Custom /
Region. A region can omit monitor-position metadata and fails the monitor check.
A rejected selection clears the application's private restore-token file, so
retrying setup presents the picker again instead of silently restoring the same
unsupported crop. Configs, preferences and captures are not deleted. For older
builds stuck restoring a crop, close the active capture source and remove only
`~/.config/Achievements/capture-portal-token`, then run setup again.

H.264 encoding validates the hardware candidates described above, then the
bundled OpenH264 software encoder. Hardware presence alone does not prove the encoder can initialize.
Software conversion/copying may increase CPU use, especially at high resolution.
The current output is SDR H.264/AAC MP4. Linux HDR conversion is not implemented.

Audio uses the output monitor through PipeWire, with a PulseAudio fallback.
Microphone recording is not enabled. If audio cannot initialize or encode, video
can still be saved, and the reason is logged. Changing the default PulseAudio
output reconnects its monitor. Device and driver behavior needs real-system
validation.

The helper keeps compressed packets with a shared 256 MiB budget and a bounded
save queue. Encoded packets can be shared between overlapping requests; only one
writer produces MP4 files at a time. Clips start at an available keyframe, so
their start can differ by approximately a keyframe interval. Missing history or
an early source/game exit yields the available interval from that session.
Timestamp gaps stay on the original timeline; missing frames cannot be recovered. Terminal clip
messages include actual coverage, `partial`, `notificationIncluded` and `audio`.

The source is drained on config changes and shutdown. A single active recorder
does not mix frames from two monitors or two game configurations. Files are
reserved by Electron, written to a temporary destination and published after
completion. No metadata sidecars are written beside user captures.

Animated notification recording handles both an already visible window returned
by the notification factory and a later show event; one notification requests at
most one clip. Continuous `capture-stats` means the replay buffer is running, not
that a clip was requested. `achievement-recorder:record-requested` confirms a save
request, followed by `saved` or a reported failure. Hiding/deselecting the active
config stops the source and drains already requested clips; it does not save an
unrequested full session.

## Screenshots

An active recorder supplies PNG captures when its actual capture monitor matches
the resolved screenshot target, including the default **Primary monitor** choice.
This avoids opening a second Electron screen capture for that monitor. The selected
route is logged as `notification:screenshot:capture-backend` (`linux-recorder-frame`,
`linux-screenshot-source`, or `electron-desktop-capturer`). Without
recording, **Settings → Folders & Platforms → Set up screen capture** can keep an independent
screenshot-only source authorized; it has no encoder or replay ring and pauses
PipeWire between requests. Starting the recorder closes this separate source.
The existing Electron capture fallback remains available when no helper source
is ready. On Wayland, configure permission before playing to avoid a picker at
unlock time.

Windows screenshot timing/presets are unchanged. A Decky screenshot is requested
only after the frontend reports a rendered popup; if no prepared source exists
on Wayland, it is skipped with an explanatory log rather than opening a late
permission picker.

## Steam / Decky notifications

Install Decky Loader and the separate Achievements plugin, start Achievements,
complete onboarding, and enable **Settings → Folders & Platforms → Enable optional Decky
integration**. Under **Settings → Notifications**, choose separately in each
profile's preset/method selector (Achievement, Rare, Platinum, platform profiles,
Progress and Playtime):

| Method | Routing |
| --- | --- |
| Achievements presets | Existing animated notifications, with the system fallback where window placement is unavailable |
| Steam / Decky | Decky when connected; existing behavior if it is unavailable before delivery |
| System notifications | Desktop-owned notification appearance and position |

The former global Linux delivery selector is removed. Its stored setting is
migrated once into the individual profiles. Existing animation selections are
kept in `linuxNotificationFallbacks`, so Decky can retain its prior
animation when no frontend is connected. Explicitly choosing an animation in a
profile stops applying the former global method to that profile. Per-config
preset overrides retain the existing selection rules.

Automatic is no longer offered in notification dropdowns, including Progress
and Playtime. A hidden, disabled legacy option retains an already saved
Automatic selection and its previous Game Mode routing until the user chooses
another method. Opening Settings does not rewrite that preference. New choices
are explicit: an Achievements preset, Steam / Decky or System notifications.

Profile Test buttons use the same delivery choice as live notifications.
Customisation previews (`usePresetLayout`) remain dedicated to the edited
animation. The standalone Decky test checks the connection independently of
profile selections. Windows delivery choices are neither migrated nor replaced.

System notifications prefer the host's `notify-send` executable when available,
running it without a shell and outside Electron's in-process libnotify stack.
AppImage library overrides are removed only from this child process; the desktop
session and D-Bus address are preserved. Title, body, icon, configured sound,
duration and click navigation still come from Achievements. If `notify-send` is
missing, the existing Electron provider is used. A delivery error does not retry
through a second provider, to avoid duplicate notifications. Provider selection
and failures are logged in `notifications.log`. This path is Linux-only.

Use **Check Decky connection** and **Test Steam / Decky notification** before a
game. Toast delivery runs in the plugin background even when its Quick Access
panel is closed. It supports achievement/rare, Platinum, progress and playtime
events using the application's language, metadata and mute rules. Steam owns
the toast layout; SAN animations are not embedded in a Steam toast.

The existing private socket carries short-lived events and a frontend lease.
Poll batches are bounded in UTF-8 bytes as well as event count so large images
and localized text cannot overflow the bridge response limit. Events left out of
a full batch stay pending for the next poll instead of being marked delivered.
Events have unique IDs, expire, and are not replayed as historical unlocks on
reconnection. Before submission, unavailable delivery may fall back. Once the
event has been handed to Steam, an uncertain acknowledgement is not followed by
a duplicate popup. Only an explicit click/activation performs app navigation.

Delivery states deliberately distinguish `queued`, `submitted`,
`popup-rendered` and `unconfirmed`. A rendered React popup is not proof of
compositor visibility over a fullscreen game. The history/QAM version of a toast
does not count as popup rendering. Recording uses the rendered event when
available; otherwise it retains the event timestamp. A screenshot is skipped
when popup rendering cannot be confirmed.

## Diagnostics

- `records.log`: `linux-recorder:settings-check`, recorder readiness, encoder,
  capture statistics, buffer size, output coverage and source failures.
- `notifications.log`: Decky queue/submission/render/fallback states and skipped
  screenshots.
- Decky plugin logs: background socket connection failures.

Capture permissions, selected monitor, GPU drivers and compositor behavior affect which screen layers appear in a recording. Use **Check recording setup** and **Save a test recording**, then inspect the logs above when troubleshooting a specific desktop or game.

## Bundled component provenance

The recorder uses dynamically linked FFmpeg built without GPL/nonfree options,
OpenH264 and nv-codec headers from the pinned upstream archives. It bundles the
desktop/client libraries resolved at build time, but never replaces the host's
libc or GPU drivers. `BUILD.json`, `runtime.json` and `licenses/` identify the
sources, configure flags, distribution package versions, copyright notices and
final file hashes. Keep these notices with the runtime. Published binary
distributions must also provide the corresponding sources/relinking materials
required by the bundled licenses; do not use a different undocumented media
build.
