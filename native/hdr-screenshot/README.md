# Achievements Windows screenshot helper

This transient Windows helper captures the selected monitor and writes a PNG.
HDR capture uses Windows Graphics Capture with `R16G16B16A16_FLOAT`, tone-mapped
to SDR sRGB. The `--sdr` route captures an SDR desktop bitmap. Monitor IDs and
physical-pixel bounds use the shared monitor-selection implementation; the
helper supports `--list-monitors` and `--monitor-id`.

Before tone mapping, FP16 values and the scene-peak estimate are normalized
using the selected display's current SDR white level from Windows DisplayConfig.
SDR displays use a neutral factor of 1. If display metadata is unavailable,
capture keeps the previous conversion and reports the reason in the screenshot
log. This does not change Windows HDR, calibration or display brightness.

PNG output uses fast lossless compression to keep detailed 4K game captures
within the screenshot deadline. Pixel values, resolution and color metadata
are preserved; file sizes may be larger than with the previous compression.
If HDR capture and its SDR fallback both fail, the application log retains
both errors.

## Build on Windows

Use the Rust MSVC toolchain and Visual Studio C++ Build Tools with the Windows
SDK. Run these commands from the application repository root:

```powershell
npm run build:hdr-screenshot
npm run copy:hdr-screenshot
npm run verify:hdr-screenshot
```

Normal Windows packaging prepares and verifies the helper automatically.
End users do not need Rust or the Windows SDK. Electron Builder packages
`utils/native/achievements-hdr-screenshot.exe` outside ASAR.

The helper uses the MIT-licensed `windows-capture` source. Its license notice
is included beside the packaged executable.
