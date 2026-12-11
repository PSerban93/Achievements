import Foundation
import ScreenCaptureKit
import CoreMedia
import CoreVideo
import VideoToolbox
import AVFoundation
import CoreGraphics
import Darwin

let stdoutLock = NSLock()
func emit(_ value: [String: Any]) {
    guard let bytes = try? JSONSerialization.data(withJSONObject: value) else { return }
    stdoutLock.lock(); defer { stdoutLock.unlock() }
    FileHandle.standardOutput.write(bytes); FileHandle.standardOutput.write(Data([10]))
}
func argument(_ key: String) -> String? {
    guard let i = CommandLine.arguments.firstIndex(of: key), i + 1 < CommandLine.arguments.count else { return nil }
    return CommandLine.arguments[i + 1]
}
func number(_ key: String, _ fallback: Double) -> Double { Double(argument(key) ?? "") ?? fallback }
func failure(_ text: String) -> NSError { NSError(domain: "AchievementsRecorder", code: 1, userInfo: [NSLocalizedDescriptionKey: text]) }
func seconds(_ time: CMTime) -> Double { CMTimeGetSeconds(time) }
func time(_ value: Double) -> CMTime { CMTime(seconds: value, preferredTimescale: 1_000_000) }
func keyframe(_ sample: CMSampleBuffer) -> Bool {
    let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[String: Any]]
    return attachments?.first?[kCMSampleAttachmentKey_NotSync as String] as? Bool != true
}
func shifted(_ sample: CMSampleBuffer, by origin: Double) throws -> CMSampleBuffer {
    var count = 0
    guard CMSampleBufferGetSampleTimingInfoArray(sample, entryCount: 0, arrayToFill: nil, entriesNeededOut: &count) == noErr, count > 0 else { throw failure("Missing media timestamps") }
    var entries = [CMSampleTimingInfo](repeating: CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: .invalid, decodeTimeStamp: .invalid), count: count)
    guard CMSampleBufferGetSampleTimingInfoArray(sample, entryCount: count, arrayToFill: &entries, entriesNeededOut: &count) == noErr else { throw failure("Cannot read media timestamps") }
    for i in entries.indices {
        entries[i].presentationTimeStamp = CMTimeSubtract(entries[i].presentationTimeStamp, time(origin))
        if entries[i].decodeTimeStamp.isValid { entries[i].decodeTimeStamp = CMTimeSubtract(entries[i].decodeTimeStamp, time(origin)) }
    }
    var result: CMSampleBuffer?
    guard CMSampleBufferCreateCopyWithNewTiming(allocator: kCFAllocatorDefault, sampleBuffer: sample, sampleTimingEntryCount: count, sampleTimingArray: &entries, sampleBufferOut: &result) == noErr, let copy = result else { throw failure("Cannot rebase media timestamps") }
    return copy
}

struct Frame {
    let sample: CMSampleBuffer
    var pts: Double { seconds(CMSampleBufferGetPresentationTimeStamp(sample)) }
    var bytes: Int {
        // Audio sample sizes may be omitted even when its owned block contains
        // PCM. Count the allocation as well so the replay memory cap is real.
        let blockBytes = CMSampleBufferGetDataBuffer(sample).map { CMBlockBufferGetDataLength($0) } ?? 0
        return max(CMSampleBufferGetTotalSampleSize(sample), blockBytes)
    }
}

func ownedAudioSample(_ sample: CMSampleBuffer) throws -> CMSampleBuffer {
    let sampleCount = CMSampleBufferGetNumSamples(sample)
    guard sampleCount > 0, let format = CMSampleBufferGetFormatDescription(sample),
        let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee,
        asbd.mFormatID == kAudioFormatLinearPCM,
        seconds(CMSampleBufferGetPresentationTimeStamp(sample)).isFinite else {
        throw failure("Invalid captured PCM audio")
    }
    var timingCount = 0
    guard CMSampleBufferGetSampleTimingInfoArray(sample, entryCount: 0, arrayToFill: nil, entriesNeededOut: &timingCount) == noErr,
        timingCount > 0 else { throw failure("Missing captured audio timing") }
    var timings = [CMSampleTimingInfo](repeating: CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: .invalid, decodeTimeStamp: .invalid), count: timingCount)
    guard CMSampleBufferGetSampleTimingInfoArray(sample, entryCount: timingCount, arrayToFill: &timings, entriesNeededOut: &timingCount) == noErr else {
        throw failure("Cannot read captured audio timing")
    }
    // Retaining ScreenCaptureKit samples for the replay ring can exhaust its
    // finite capture pool. A shallow CMSampleBuffer copy has the same problem.
    // Borrow the source ABL only inside this callback, then copy its PCM into
    // a new CMBlockBuffer. The ring never owns the original capture sample.
    return try sample.withAudioBufferList { list, _ in
        var result: CMSampleBuffer?
        let created = CMSampleBufferCreate(allocator: kCFAllocatorDefault, dataBuffer: nil, dataReady: false,
            makeDataReadyCallback: nil, refcon: nil, formatDescription: format, sampleCount: sampleCount,
            sampleTimingEntryCount: timingCount, sampleTimingArray: &timings,
            sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &result)
        guard created == noErr, let owned = result else { throw failure("Cannot allocate replay audio sample: \(created)") }
        let copied = CMSampleBufferSetDataBufferFromAudioBufferList(owned, blockBufferAllocator: kCFAllocatorDefault,
            blockBufferMemoryAllocator: kCFAllocatorDefault, flags: 0, bufferList: list.unsafePointer)
        guard copied == noErr else { throw failure("Cannot copy replay PCM: \(copied)") }
        guard CMSampleBufferSetDataReady(owned) == noErr,
            let block = CMSampleBufferGetDataBuffer(owned), CMBlockBufferGetDataLength(block) > 0 else {
            throw failure("Copied replay audio has no data")
        }
        return owned
    }
}

// A nonempty audio ring does not prove that its PCM covers the video interval.
// Report source coverage separately from the MP4 writer's append counts so a
// short AAC track can be traced to capture gaps, trimming or the export stage.
func audioDiagnostics(_ frames: [Frame], origin: Double) -> [String: Any] {
    var sampleCount = 0, pcmSeconds = 0.0, largestGap = 0.0
    var firstPTS: Double?, lastEnd: Double?
    var rate = 0.0, channels: UInt32 = 0, bits: UInt32 = 0, flags: UInt32 = 0
    for frame in frames {
        guard let format = CMSampleBufferGetFormatDescription(frame.sample),
            let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee,
            asbd.mSampleRate.isFinite, asbd.mSampleRate > 0, frame.pts.isFinite else { continue }
        let count = CMSampleBufferGetNumSamples(frame.sample)
        let duration = Double(count) / asbd.mSampleRate
        if firstPTS == nil {
            firstPTS = frame.pts; rate = asbd.mSampleRate
            channels = asbd.mChannelsPerFrame; bits = asbd.mBitsPerChannel; flags = asbd.mFormatFlags
        }
        if let previousEnd = lastEnd { largestGap = max(largestGap, frame.pts - previousEnd) }
        lastEnd = max(lastEnd ?? frame.pts, frame.pts + duration)
        sampleCount += count; pcmSeconds += duration
    }
    return ["buffers": frames.count, "samples": sampleCount, "pcmMs": Int(pcmSeconds * 1000),
        "firstMs": Int(((firstPTS ?? origin) - origin) * 1000),
        "endMs": Int(((lastEnd ?? origin) - origin) * 1000),
        "spanMs": Int(max(0, (lastEnd ?? origin) - (firstPTS ?? origin)) * 1000),
        "largestGapMs": Int(max(0, largestGap) * 1000), "sampleRate": rate,
        "channels": channels, "bitsPerChannel": bits, "formatFlags": flags]
}
struct Job {
    let id: String
    let output: String
    let event: Double
    let start: Double
    let end: Double
    let accepted: Double
}

private final class MP4Track {
    let name: String
    let input: AVAssetWriterInput
    let frames: [Frame]
    var index = 0
    var finished = false
    init(_ name: String, input: AVAssetWriterInput, frames: [Frame]) {
        self.name = name; self.input = input; self.frames = frames
    }
}

// All track state belongs to this serial queue. A backpressured input returns
// from its callback so the other track can advance; it never sleeps on the queue.
// Each export owns its inputs, deadline and completion signal independently.
private final class MP4Export {
    let writer: AVAssetWriter
    let tracks: [MP4Track]
    let origin: Double
    let end: Double
    let queue = DispatchQueue(label: "Achievements.mp4-inputs")
    let done = DispatchSemaphore(value: 0)
    var watchdog: DispatchSourceTimer?
    var finished = false
    var finalizing = false
    var resultError: Error?

    init(writer: AVAssetWriter, tracks: [MP4Track], origin: Double, end: Double) {
        self.writer = writer; self.tracks = tracks; self.origin = origin; self.end = end
    }
    func diagnostics() -> String {
        tracks.map { "\($0.name)=\($0.index)/\($0.frames.count),finished=\($0.finished)" }.joined(separator: "; ") + "; writerStatus=\(writer.status.rawValue)"
    }
    func complete(_ error: Error? = nil) {
        guard !finished else { return }
        finished = true; resultError = error
        watchdog?.setEventHandler {}; watchdog?.cancel(); watchdog = nil
        done.signal()
    }
    func finishIfReady() {
        guard !finished, !finalizing, tracks.allSatisfy({ $0.finished }) else { return }
        guard writer.status == .writing else {
            complete(failure("MP4 writer stopped before finalization: \(writer.error?.localizedDescription ?? "unknown error") (\(diagnostics()))")); return
        }
        finalizing = true
        watchdog?.schedule(deadline: .now() + 10)
        writer.endSession(atSourceTime: time(max(0, end - origin)))
        // All append calls have returned and both inputs are marked finished.
        // Completion remains asynchronous so this queue can also handle timeout.
        writer.finishWriting { [weak self] in
            guard let self = self else { return }
            self.queue.async {
                guard !self.finished else { return }
                if self.writer.status == .completed { self.complete() }
                else { self.complete(failure("MP4 finalization failed: \(self.writer.error?.localizedDescription ?? "unknown error") (\(self.diagnostics()))")) }
            }
        }
    }
    func pump(_ track: MP4Track) {
        guard !finished, !finalizing, !track.finished else { return }
        do {
            guard writer.status == .writing else { throw writer.error ?? failure("MP4 writer is not writing") }
            while track.index < track.frames.count && track.input.isReadyForMoreMediaData {
                let sample = try shifted(track.frames[track.index].sample, by: origin)
                guard track.input.append(sample) else { throw writer.error ?? failure("Cannot append \(track.name) sample") }
                track.index += 1
            }
            if track.index == track.frames.count {
                guard writer.status == .writing else { throw writer.error ?? failure("MP4 writer stopped before finishing \(track.name)") }
                // Mark THIS input immediately, even if it stopped being ready
                // after the last append. Waiting for the other track can stall it.
                track.finished = true; track.input.markAsFinished()
                finishIfReady()
            }
        } catch { complete(failure("\(error.localizedDescription) (\(diagnostics()))")) }
    }
    func run() throws {
        queue.async {
            let timer = DispatchSource.makeTimerSource(queue: self.queue)
            timer.schedule(deadline: .now() + 50)
            timer.setEventHandler { [weak self] in
                guard let self = self, !self.finished else { return }
                let stage = self.finalizing ? "finalization" : "media write"
                let detail = self.writer.error.map { "; \($0.localizedDescription)" } ?? ""
                self.complete(failure("MP4 \(stage) timed out (\(self.diagnostics()))\(detail)"))
            }
            timer.resume(); self.watchdog = timer
            for track in self.tracks {
                track.input.requestMediaDataWhenReady(on: self.queue) { [weak self, weak track] in
                    guard let self = self, let track = track else { return }
                    self.pump(track)
                }
            }
        }
        // Only the export worker waits. Capture, encoding and input callbacks use
        // different queues. The readiness callbacks themselves never block.
        done.wait()
        queue.sync {} // Any final append/callback must return before cancellation.
        if let error = resultError {
            // cancelWriting can block. Call it outside the input callback queue
            // so queued callbacks can return while AVFoundation cancels its work.
            writer.cancelWriting(); throw error
        }
    }
}

final class Recorder: NSObject, SCStreamOutput, SCStreamDelegate {
    let queue = DispatchQueue(label: "Achievements.capture")
    let exports = DispatchQueue(label: "Achievements.exports", qos: .utility)
    let pre = max(0, min(60, number("--pre-ms", 10000) / 1000))
    let post = max(0, min(60, number("--post-ms", 10000) / 1000))
    let fps = number("--fps", 30) == 60 ? 60 : 30
    let hostStart = seconds(CMClockGetTime(CMClockGetHostTimeClock()))
    var stream: SCStream?
    var encoder: VTCompressionSession?
    var video: [Frame] = [], audio: [Frame] = []
    var jobs: [Job] = []
    var queuedExports = 0
    var exportBytes = 0
    var videoBytes = 0, audioBytes = 0, encodedFrames = 0, droppedFrames = 0
    var audioBuffersReceived = 0, audioSamplesReceived = 0
    var audioCopyErrors = 0
    var width = 0, height = 0, displayID: CGDirectDisplayID = 0
    var ready = false, stopping = false, terminated = false
    var lastFrame = 0.0
    var lastStatsFrames = 0
    var lastStatsTime = 0.0
    var lastImage: CVPixelBuffer?
    var lastEncodedPTS = -Double.infinity
    var heartbeat: DispatchSourceTimer?
    var cadence: DispatchSourceTimer?
    let checking = CommandLine.arguments.contains("--check")
    let testOutput = argument("--test-output")

    func start() async throws {
        guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else { throw failure("capture-permission-denied: allow Achievements in System Settings > Privacy & Security > Screen Recording, then restart Achievements") }
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        let wanted = UInt32(argument("--display-id") ?? "")
        guard let selected = wanted == nil ? content.displays.first(where: { $0.displayID == CGMainDisplayID() }) : content.displays.first(where: { $0.displayID == wanted! }) else { throw failure("capture-monitor-unavailable") }
        displayID = selected.displayID
        let nativeWidth = CGDisplayPixelsWide(displayID), nativeHeight = CGDisplayPixelsHigh(displayID)
        let maxWidth = max(1280, min(3840, Int(number("--max-width", 1920))))
        let scale = min(1, Double(maxWidth) / Double(max(nativeWidth, 1)))
        width = max(2, Int(Double(nativeWidth) * scale) / 2 * 2)
        height = max(2, Int(Double(nativeHeight) * scale) / 2 * 2)
        var compression: VTCompressionSession?
        let status = VTCompressionSessionCreate(allocator: kCFAllocatorDefault, width: Int32(width), height: Int32(height), codecType: kCMVideoCodecType_H264,
            encoderSpecification: [kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder as String: true] as CFDictionary,
            imageBufferAttributes: nil, compressedDataAllocator: nil,
            outputCallback: { ref, _, status, _, buffer in
                guard let ref = ref else { return }
                let recorder = Unmanaged<Recorder>.fromOpaque(ref).takeUnretainedValue()
                recorder.queue.async {
                    guard status == noErr, let buffer = buffer, CMSampleBufferDataIsReady(buffer) else {
                        recorder.droppedFrames += 1; return
                    }
                    recorder.receive(buffer)
                }
            }, refcon: Unmanaged.passUnretained(self).toOpaque(), compressionSessionOut: &compression)
        guard status == noErr, let compression = compression else { throw failure("hardware-encoder-unavailable: \(status)") }
        encoder = compression
        let bitrate = min(24_000_000, max(4_000_000, width * height * fps / 12))
        let properties: [String: Any] = [kVTCompressionPropertyKey_RealTime as String: true, kVTCompressionPropertyKey_AllowFrameReordering as String: false,
            kVTCompressionPropertyKey_ProfileLevel as String: kVTProfileLevel_H264_High_AutoLevel,
            kVTCompressionPropertyKey_AverageBitRate as String: bitrate,
            kVTCompressionPropertyKey_ExpectedFrameRate as String: fps,
            kVTCompressionPropertyKey_MaxKeyFrameInterval as String: fps,
            kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration as String: 1]
        for (key, value) in properties {
            let result = VTSessionSetProperty(compression, key: key as CFString, value: value as CFTypeRef)
            guard result == noErr else { throw failure("Cannot configure hardware encoder: \(result)") }
        }
        guard VTCompressionSessionPrepareToEncodeFrames(compression) == noErr else { throw failure("Cannot prepare hardware encoder") }
        let config = SCStreamConfiguration()
        config.width = width; config.height = height
        config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(fps))
        config.queueDepth = 3
        config.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        config.colorSpaceName = CGColorSpace.sRGB
        config.showsCursor = true
        config.capturesAudio = true; config.sampleRate = 48000; config.channelCount = 2
        config.excludesCurrentProcessAudio = false
        let capture = SCStream(filter: SCContentFilter(display: selected, excludingWindows: []), configuration: config, delegate: self)
        try capture.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try capture.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
        stream = capture
        try await capture.startCapture()
        queue.async {
            let timer = DispatchSource.makeTimerSource(queue: self.queue)
            timer.schedule(deadline: .now() + 1, repeating: 1)
            timer.setEventHandler { self.tick() }; timer.resume(); self.heartbeat = timer
            let cadence = DispatchSource.makeTimerSource(queue: self.queue)
            cadence.schedule(deadline: .now(), repeating: 1 / Double(self.fps), leeway: .milliseconds(2))
            cadence.setEventHandler {
                // ScreenCaptureKit can stop delivering complete frames when
                // the screen is static. Extend that last image on the same host
                // clock so static post-roll is not silently shortened.
                let now = seconds(CMClockGetTime(CMClockGetHostTimeClock()))
                if now - self.lastEncodedPTS >= 2 / Double(self.fps), let image = self.lastImage {
                    self.encode(image, pts: time(now))
                }
            }
            cadence.resume(); self.cadence = cadence
        }
    }
    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard !stopping, sample.isValid, CMSampleBufferDataIsReady(sample) else { return }
        if type == .audio {
            guard CMSampleBufferGetNumSamples(sample) > 0 else { return }
            audioBuffersReceived += 1; audioSamplesReceived += CMSampleBufferGetNumSamples(sample)
            do {
                let frame = Frame(sample: try ownedAudioSample(sample))
                audio.append(frame); audioBytes += frame.bytes; trim()
            } catch {
                audioCopyErrors += 1
                if audioCopyErrors == 1 || audioCopyErrors % 100 == 0 {
                    emit(["type": "audio-copy-warning", "error": error.localizedDescription, "count": audioCopyErrors])
                }
            }
            return
        }
        guard type == .screen, let image = CMSampleBufferGetImageBuffer(sample) else { return }
        let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]]
        guard let raw = attachments?.first?[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete else { return }
        let pts = CMSampleBufferGetPresentationTimeStamp(sample)
        lastImage = image
        encode(image, pts: pts)
    }
    func encode(_ image: CVPixelBuffer, pts: CMTime) {
        guard !stopping, let encoder = encoder, seconds(pts).isFinite, seconds(pts) > lastEncodedPTS else { return }
        // Keep this media clock aligned with audio. Never timestamp video with
        // arrival time or Date(), which creates a variable A/V offset.
        let status = VTCompressionSessionEncodeFrame(encoder, imageBuffer: image, presentationTimeStamp: pts,
            duration: CMTime(value: 1, timescale: CMTimeScale(fps)), frameProperties: nil, sourceFrameRefcon: nil, infoFlagsOut: nil)
        if status != noErr { droppedFrames += 1 } else { lastEncodedPTS = seconds(pts) }
    }
    func receive(_ sample: CMSampleBuffer) {
        video.append(Frame(sample: sample)); videoBytes += CMSampleBufferGetTotalSampleSize(sample)
        encodedFrames += 1; lastFrame = seconds(CMClockGetTime(CMClockGetHostTimeClock())); trim()
        if !ready {
            ready = true
            emit(["type": "ready", "encoder": "VideoToolbox H.264 (hardware)", "width": width, "height": height,
                "fps": fps, "audio": !audio.isEmpty, "monitor": String(displayID), "monitorConfirmed": true])
            if checking { shutdown() }
            else if let output = testOutput {
                queue.asyncAfter(deadline: .now() + 2) {
                    self.trigger(["id": "recording-check", "outputPath": output, "eventAtUnixMs": Date().timeIntervalSince1970 * 1000], test: true)
                }
            }
        }
        finishDue()
    }
    func trim() {
        // Keep a complete GOP before the requested boundary. Pending jobs must
        // retain their pre-roll while their post-roll is still being captured.
        let latest = video.last?.pts ?? hostStart
        let desired = min(latest - pre - 2, jobs.map { $0.start }.min() ?? latest)
        while video.count > 1 {
            guard let next = video.dropFirst().firstIndex(where: { keyframe($0.sample) }),
                video[next].pts <= desired || videoBytes + audioBytes > 256 * 1024 * 1024 else { break }
            for frame in video[..<next] { videoBytes -= frame.bytes }
            video.removeFirst(next)
        }
        let oldest = video.first?.pts ?? latest
        while let first = audio.first, first.pts < oldest || audioBytes > 64 * 1024 * 1024 {
            audioBytes -= first.bytes; audio.removeFirst()
        }
    }
    func trigger(_ command: [String: Any], test: Bool = false) {
        guard let id = command["id"] as? String, let output = command["outputPath"] as? String else { return }
        guard jobs.count + queuedExports < 16, !stopping else {
            emit(["type": "failed", "id": id, "outputPath": output, "error": "Recorder queue is full or stopping"]); return
        }
        let eventUnix = (command["eventAtUnixMs"] as? Double ?? Date().timeIntervalSince1970 * 1000) / 1000
        let now = seconds(CMClockGetTime(CMClockGetHostTimeClock()))
        // Convert with the current wall/host offset, so an NTP adjustment since
        // recorder startup does not shift every subsequent notification clip.
        let event = now - (Date().timeIntervalSince1970 - eventUnix)
        let job = Job(id: id, output: output, event: event, start: event - (test ? 2 : pre), end: event + (test ? 2 : post), accepted: now)
        guard event <= now + 1 else { emit(["type": "failed", "id": id, "outputPath": output, "error": "Recording timestamp is in the future"]); return }
        jobs.append(job); finishDue()
    }
    func finishDue(force: Bool = false) {
        let now = seconds(CMClockGetTime(CMClockGetHostTimeClock()))
        var remaining: [Job] = []
        for job in jobs {
            if force || now >= job.end + 0.15 { export(job) } else { remaining.append(job) }
        }
        jobs = remaining
    }
    func export(_ job: Job) {
        let available = video.filter { $0.pts <= job.end }
        // Prefer complete requested material, otherwise retain the notification
        // and all available surrounding material. Never emit an unrelated tail.
        guard let last = available.last, let first = available.first,
            last.pts + 1 >= job.event, first.pts <= job.event + 1,
            let anchor = available.last(where: { $0.pts <= job.start && keyframe($0.sample) }) ?? available.first(where: { keyframe($0.sample) }) else {
            emit(["type": "failed", "id": job.id, "outputPath": job.output, "error": "Notification is outside the available replay buffer"])
            if testOutput != nil { shutdown() }; return
        }
        let frames = available.filter { $0.pts >= anchor.pts }
        let end = min(job.end, last.pts + 1 / Double(fps))
        let sound = audio.filter { $0.pts >= anchor.pts && $0.pts < end }
        let soundDiagnostics = audioDiagnostics(sound, origin: anchor.pts)
        let retained = frames.reduce(0) { $0 + $1.bytes } + sound.reduce(0) { $0 + $1.bytes }
        guard exportBytes + retained <= 512 * 1024 * 1024 else {
            emit(["type": "failed", "id": job.id, "outputPath": job.output, "error": "Pending recordings reached the memory limit"])
            if testOutput != nil { shutdown() }; return
        }
        exportBytes += retained
        queuedExports += 1
        emit(["type": "save-draining", "id": job.id, "graceMs": 60000])
        exports.async {
            do {
                let audioAppendCounts = try self.write(frames: frames, sound: sound, start: anchor.pts, end: end, path: job.output)
                emit(["type": "saved", "id": job.id, "outputPath": job.output,
                    "durationMs": Int((end - anchor.pts) * 1000), "audio": !sound.isEmpty,
                    "audioDiagnostics": soundDiagnostics, "audioAppended": audioAppendCounts,
                    "partial": anchor.pts > job.start + 0.1 || end < job.end - 0.1])
            } catch { emit(["type": "failed", "id": job.id, "outputPath": job.output, "error": error.localizedDescription]) }
            self.queue.async {
                self.queuedExports -= 1
                self.exportBytes -= retained
                if self.testOutput != nil { self.shutdown() }
                self.exitWhenFinished()
            }
        }
    }
    func write(frames: [Frame], sound: [Frame], start: Double, end: Double, path: String) throws -> [String: Int] {
        guard let firstFrame = frames.first else { throw failure("Cannot export an empty video track") }
        let url = URL(fileURLWithPath: path)
        // The Electron controller reserves an empty staging file. Refuse to
        // overwrite any non-empty or non-regular file returned in a command.
        let attrs = try FileManager.default.attributesOfItem(atPath: path)
        guard attrs[.type] as? FileAttributeType == .typeRegular, (attrs[.size] as? NSNumber)?.intValue == 0 else { throw failure("Output staging file is not empty") }
        try FileManager.default.removeItem(at: url)
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: CMSampleBufferGetFormatDescription(firstFrame.sample))
        videoInput.expectsMediaDataInRealTime = false
        guard writer.canAdd(videoInput) else { throw failure("Cannot add H.264 video track") }; writer.add(videoInput)
        var audioInput: AVAssetWriterInput?
        if let first = sound.first {
            let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192000], sourceFormatHint: CMSampleBufferGetFormatDescription(first.sample))
            input.expectsMediaDataInRealTime = false
            guard writer.canAdd(input) else { throw failure("Cannot add AAC audio track") }; writer.add(input); audioInput = input
        }
        guard writer.startWriting() else { throw writer.error ?? failure("Cannot start MP4 writer") }
        writer.startSession(atSourceTime: .zero)
        var tracks = [MP4Track("video", input: videoInput, frames: frames)]
        if let input = audioInput { tracks.append(MP4Track("audio", input: input, frames: sound)) }
        try MP4Export(writer: writer, tracks: tracks, origin: start, end: end).run()
        let size = (try FileManager.default.attributesOfItem(atPath: path)[.size] as? NSNumber)?.intValue ?? 0
        guard writer.status == .completed, size > 256 else { throw failure("MP4 output is empty or incomplete") }
        let audioTrack = tracks.first(where: { $0.name == "audio" })
        let appendedSamples = audioTrack.map { track in
            track.frames.prefix(track.index).reduce(0) { $0 + CMSampleBufferGetNumSamples($1.sample) }
        } ?? 0
        return ["buffers": audioTrack?.index ?? 0, "samples": appendedSamples]
    }
    func tick() {
        finishDue()
        let now = seconds(CMClockGetTime(CMClockGetHostTimeClock()))
        let elapsed = max(0.001, now - (lastStatsTime > 0 ? lastStatsTime : hostStart))
        let actualFps = Double(encodedFrames - lastStatsFrames) / elapsed
        lastStatsFrames = encodedFrames; lastStatsTime = now
        emit(["type": "capture-stats", "pipeline": "continuous-encoded-replay", "uptimeMs": Int((now - hostStart) * 1000),
            "encodedFrames": encodedFrames, "bufferBytes": videoBytes + audioBytes, "bufferDrops": droppedFrames,
            "encodedFps": actualFps, "audio": !audio.isEmpty,
            "audioBuffersReceived": audioBuffersReceived, "audioSamplesReceived": audioSamplesReceived,
            "audioBuffered": audio.count, "audioBytes": audioBytes,
            "audioCopyErrors": audioCopyErrors,
            "pendingOutputs": jobs.count + queuedExports, "pipelineStalled": false])
    }
    func stream(_ stream: SCStream, didStopWithError error: Error) {
        queue.async {
            emit(["type": "fatal", "errorCode": "capture-source-closed", "error": error.localizedDescription,
                "retryable": CGPreflightScreenCaptureAccess()])
            self.shutdown()
        }
    }
    func exitWhenFinished() {
        if terminated && jobs.isEmpty && queuedExports == 0 { exit(0) }
    }
    func shutdown() {
        guard !stopping else { return }; stopping = true
        heartbeat?.cancel(); heartbeat = nil
        cadence?.cancel(); cadence = nil; lastImage = nil
        Task {
            try? await self.stream?.stopCapture()
            self.queue.async {
                if let encoder = self.encoder { VTCompressionSessionCompleteFrames(encoder, untilPresentationTimeStamp: .invalid) }
                // Compression callbacks already queued on capture must arrive
                // before the final partial jobs snapshot their buffers.
                self.queue.async {
                    self.finishDue(force: true)
                    if let encoder = self.encoder { VTCompressionSessionInvalidate(encoder) }; self.encoder = nil
                    self.terminated = true; self.exitWhenFinished()
                }
            }
        }
    }
}
let recorder = Recorder()
Task {
    do { try await recorder.start() }
    catch { emit(["type": "fatal", "errorCode": "macos-recorder-unavailable", "error": error.localizedDescription, "retryable": false]); exit(1) }
}
DispatchQueue.global().async {
    while let line = readLine() {
        guard line.utf8.count < 65536, let data = line.data(using: .utf8), let command = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
        recorder.queue.async {
            if command["type"] as? String == "trigger" { recorder.trigger(command) }
            else if command["type"] as? String == "shutdown" { recorder.shutdown() }
        }
    }
    recorder.queue.async { recorder.shutdown() }
}
RunLoop.main.run()
