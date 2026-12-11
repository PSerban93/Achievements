# Achievements Windows recorder helper

The Windows helper captures the configured notification monitor through Windows
Graphics Capture. The active pipeline continuously encodes H.264 through Media
Foundation and retains a bounded replay of compressed video and audio packets.
A trigger retains the requested Before interval, waits for After, and exports
the selected packets to MP4 without restarting the capture encoder. Partial
material can be saved when a full interval is unavailable. Accepted save jobs
and retained media share bounded queues and memory accounting.

System audio uses WASAPI loopback from the default Windows playback device,
encoded as stereo AAC at 48 kHz/192 kbps. Microphone input is not captured.
Unavailable loopback audio is reported and recording continues video-only.

HDR-to-SDR recording captures FP16 scRGB and tone-maps it on the GPU before
encoding. Output remains SDR H.264/MP4. Initialization failures are reported
with the available fallback. Linux and macOS use separate native helpers.

HDR conversion normalizes the captured FP16 values and its fixed luminance
reference using the captured display's SDR white level. The value is read when
capture starts and remains stable for that session; no display query runs per
frame. SDR capture is unchanged. The `hdr-white-level` event and `ready` details
report the normalization or a neutral fallback when metadata is unavailable.

## Build on Windows

Use the Rust MSVC toolchain and Visual Studio C++ Build Tools with the Windows
SDK. Run these commands from the application repository root:

```powershell
npm run build:recorder
npm run copy:recorder
npm run verify:recorder
```

Normal Windows packaging prepares and verifies the helper automatically.
End users do not need Rust or the Windows SDK. Electron Builder packages
`utils/native/achievements-recorder.exe` outside ASAR.

The vendored MIT-licensed `windows-capture` source and project changes are
documented in [ACHIEVEMENTS-PATCH.md](../vendor/windows-capture/ACHIEVEMENTS-PATCH.md).
