// Linux-only capture process. stdin/stdout use the existing recorder protocol;
// PipeWire, X11 and encoder failures cannot take down Electron or Steam.
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/error.h>
#include <libavutil/hwcontext.h>
#include <libavutil/opt.h>
#include <libavutil/audio_fifo.h>
#include <libswscale/swscale.h>
#include <libswresample/swresample.h>
}
#include <json-glib/json-glib.h>
#include <iostream>
#include <csignal>
#include <poll.h>
#include <fcntl.h>
#include <ctime>
#include "capture.hpp"
#include "media.hpp"

static std::atomic<bool> stopping{false};
static std::mutex outputLock;
class Message {
  JsonBuilder *builder = json_builder_new();
public:
  explicit Message(const char *type) { json_builder_begin_object(builder); s("type", type); }
  Message &s(const char *key, const std::string &value) { json_builder_set_member_name(builder, key); json_builder_add_string_value(builder, value.c_str()); return *this; }
  Message &n(const char *key, int64_t value) { json_builder_set_member_name(builder, key); json_builder_add_int_value(builder, value); return *this; }
  Message &b(const char *key, bool value) { json_builder_set_member_name(builder, key); json_builder_add_boolean_value(builder, value); return *this; }
  void send() {
    json_builder_end_object(builder); JsonNode *root = json_builder_get_root(builder);
    JsonGenerator *generator = json_generator_new(); json_generator_set_root(generator, root);
    gchar *text = json_generator_to_data(generator, nullptr);
    { std::lock_guard<std::mutex> guard(outputLock); std::cout << text << '\n' << std::flush; }
    g_free(text); json_node_free(root); g_object_unref(generator);
  }
  ~Message() { g_object_unref(builder); }
};
struct Options {
  std::string state, buffer, testOutput;
  int pre = 10000, post = 10000, fps = 30, maxWidth = 1920;
  int x = 0, y = 0, width = 0, height = 0;
  bool selected = false, probe = false, check = false, screenshotsOnly = false;
};
static Options options(int argc, char **argv) {
  Options o;
  for (int i = 1; i < argc; i++) {
    const std::string key = argv[i];
    if (key == "--probe") { o.probe = true; continue; }
    if (key == "--check") { o.check = true; continue; }
    if (key == "--screenshots-only") { o.screenshotsOnly = true; continue; }
    if (i + 1 == argc) throw std::runtime_error("Missing argument value");
    const std::string value = argv[++i];
    if (key == "--portal-state") o.state = value;
    else if (key == "--buffer-dir") o.buffer = value;
    else if (key == "--pre-ms") o.pre = std::clamp(std::stoi(value), 0, 60000);
    else if (key == "--post-ms") o.post = std::clamp(std::stoi(value), 0, 60000);
    else if (key == "--fps") o.fps = value == "unlocked" ? 60 : std::stoi(value) == 60 ? 60 : 30;
    else if (key == "--max-width") o.maxWidth = std::clamp(std::stoi(value), 640, 3840);
    else if (key == "--monitor-x") { o.x = std::stoi(value); o.selected = true; }
    else if (key == "--monitor-y") o.y = std::stoi(value);
    else if (key == "--monitor-width") o.width = std::stoi(value);
    else if (key == "--monitor-height") o.height = std::stoi(value);
    else if (key == "--test-output") o.testOutput = value;
    else if (key != "--segment-ms" && key != "--hdr-tone-map" && key != "--monitor-id") throw std::runtime_error("Unknown recorder argument");
  }
  if (!o.probe && (o.state.empty() || !std::filesystem::path(o.state).is_absolute())) throw std::runtime_error("An absolute portal state path is required");
  if (!o.pre && !o.post) o.post = 1000;
  return o;
}
struct Request { std::string id, output; int64_t start = 0, end = 0, event = 0; };
struct Render { Request request; std::vector<Encoded> packets; std::shared_ptr<Parameters> parameters; };
class Saver {
  std::mutex lock;
  std::condition_variable condition;
  std::deque<Render> jobs;
  bool closed = false;
  std::thread worker;
public:
  std::atomic<size_t> pending{0};
  Saver() : worker([this] {
    while (true) {
      Render job;
      { std::unique_lock<std::mutex> guard(lock); condition.wait(guard, [&] { return closed || !jobs.empty(); }); if (jobs.empty()) return; job = std::move(jobs.front()); jobs.pop_front(); }
      try {
        auto result = saveMp4(job.request.output, job.packets, *job.parameters);
        Message("saved").s("id", job.request.id).s("outputPath", job.request.output).n("durationMs", result.end - result.start)
          .n("maxVideoGapMs",result.maxVideoGap)
          .n("actualBeforeMs", std::max<int64_t>(0, job.request.event - result.start)).n("actualAfterMs", std::max<int64_t>(0, result.end - job.request.event))
          .b("partial", result.start > job.request.start + 100 || result.end < job.request.end - 100)
          .b("notificationIncluded", result.start <= job.request.event && result.end >= job.request.event).b("audio", result.audio).send();
      } catch (const std::exception &e) { Message("failed").s("id", job.request.id).s("outputPath", job.request.output).s("error", e.what()).send(); }
      pending--;
    }
  }) {}
  void add(Render job) { std::lock_guard<std::mutex> guard(lock); if (closed || pending >= 16) throw std::runtime_error("Recording save queue is full"); jobs.push_back(std::move(job)); pending++; condition.notify_one(); }
  void close() { { std::lock_guard<std::mutex> guard(lock); closed = true; } condition.notify_one(); if (worker.joinable()) worker.join(); }
  ~Saver() { close(); }
};
static std::string jsonString(JsonObject *obj, const char *key) {
  if (!json_object_has_member(obj, key)) return "";
  JsonNode *node = json_object_get_member(obj, key);
  return JSON_NODE_HOLDS_VALUE(node) && json_node_get_value_type(node) == G_TYPE_STRING ? json_node_get_string(node) : "";
}
static bool validOutput(const std::string &file) {
  struct stat info{};
  // Electron reserves an empty staging file exclusively. The helper never
  // overwrites an unrelated existing recording or follows a file symlink.
  return file.size() < 4096 && std::filesystem::path(file).is_absolute() && lstat(file.c_str(), &info) == 0 && S_ISREG(info.st_mode) && info.st_uid == getuid() && info.st_nlink == 1 && info.st_size == 0;
}
static void screenshot(const RawFrame &raw, const std::string &path) {
  const AVCodec *codec = avcodec_find_encoder(AV_CODEC_ID_PNG);
  AVCodecContext *ctx = codec ? avcodec_alloc_context3(codec) : nullptr;
  AVFrame *frame = av_frame_alloc(); AVPacket *packet = av_packet_alloc(); SwsContext *scale = nullptr;
  try {
    if (!ctx || !frame || !packet || !raw.pixels || raw.pixels->empty()) throw std::runtime_error("Screenshot encoder/source unavailable");
    ctx->width = raw.width; ctx->height = raw.height; ctx->pix_fmt = AV_PIX_FMT_RGBA; ctx->time_base = {1,1};
    checked(avcodec_open2(ctx, codec, nullptr), "PNG encoder");
    frame->width = raw.width; frame->height = raw.height; frame->format = AV_PIX_FMT_RGBA;
    checked(av_frame_get_buffer(frame, 32), "PNG buffer");
    scale = sws_getContext(raw.width, raw.height, raw.format, raw.width, raw.height, AV_PIX_FMT_RGBA, SWS_FAST_BILINEAR, nullptr, nullptr, nullptr);
    if (!scale) throw std::runtime_error("PNG conversion unavailable");
    const uint8_t *input[] = {raw.pixels->data()}; const int stride[] = {raw.width * 4};
    sws_scale(scale, input, stride, 0, raw.height, frame->data, frame->linesize);
    // X11/BGRx sources have an unused fourth byte, often zero. A monitor
    // screenshot must be opaque rather than a valid but transparent PNG.
    for(int y=0;y<raw.height;y++)for(int x=0;x<raw.width;x++)frame->data[0][size_t(y)*frame->linesize[0]+x*4+3]=255;
    checked(avcodec_send_frame(ctx, frame), "PNG frame"); checked(avcodec_receive_packet(ctx, packet), "PNG packet");
    std::ofstream output(path, std::ios::binary); output.write(reinterpret_cast<const char *>(packet->data), packet->size); output.close();
    if (!output) throw std::runtime_error("Could not write PNG");
  } catch (...) { if (scale) sws_freeContext(scale); av_packet_free(&packet); av_frame_free(&frame); avcodec_free_context(&ctx); throw; }
  if (scale) sws_freeContext(scale);
  av_packet_free(&packet); av_frame_free(&frame); avcodec_free_context(&ctx);
}
static int screenshotLoop(Capture &source,RawFrame raw) {
  Message("ready").s("mode","screenshots-only").s("backend",source.backend).n("width",raw.width).n("height",raw.height).b("monitorConfirmed",source.monitorConfirmed).send();
  source.setActive(false);
  fcntl(STDIN_FILENO,F_SETFL,fcntl(STDIN_FILENO,F_GETFL)|O_NONBLOCK);
  std::string input;int64_t nextStats=clockMs()+1000;
  while(!stopping){
    if(source.sourceClosed)throw std::runtime_error("Screenshot source was closed; run screen capture setup again");
    char bytes[4096];const auto length=read(STDIN_FILENO,bytes,sizeof(bytes));
    if(length==0)break;
    if(length>0){
      input.append(bytes,length);if(input.size()>65536)throw std::runtime_error("Screenshot command too large");
      size_t end;
      while((end=input.find('\n'))!=std::string::npos){
        const auto line=input.substr(0,end);input.erase(0,end+1);
        JsonParser *parser=json_parser_new();
        if(!json_parser_load_from_data(parser,line.c_str(),line.size(),nullptr)||!JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))){g_object_unref(parser);continue;}
        auto *obj=json_node_get_object(json_parser_get_root(parser));const auto type=jsonString(obj,"type"),id=jsonString(obj,"id"),output=jsonString(obj,"outputPath");
        if(type=="shutdown")stopping=true;
        else if(type=="screenshot"){
          try{
            if(id.empty()||id.size()>120||!validOutput(output))throw std::runtime_error("Invalid screenshot destination");
            const auto asked=clockMs();source.setActive(true);const auto deadline=asked+1600;
            do{raw=source.frame();if(raw.at>=asked&&raw.pixels&&!raw.pixels->empty())break;std::this_thread::sleep_for(std::chrono::milliseconds(5));}while(!stopping&&clockMs()<deadline);
            if(raw.at<asked||!raw.pixels||raw.pixels->empty())throw std::runtime_error("Screenshot frame expired");
            screenshot(raw,output);Message("screenshot-saved").s("id",id).s("outputPath",output).send();
          }catch(const std::exception &e){Message("screenshot-failed").s("id",id).s("error",e.what()).send();}
          source.setActive(false);
        }
        g_object_unref(parser);
      }
    }
    if(clockMs()>=nextStats){Message("capture-stats").s("pipeline","screenshots-only").send();nextStats=clockMs()+1000;}
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
  }
  return 0;
}
int main(int argc, char **argv) {
  signal(SIGTERM, [](int) { stopping = true; }); signal(SIGINT, [](int) { stopping = true; }); signal(SIGPIPE, SIG_IGN);
  av_log_set_level(AV_LOG_ERROR);
  av_log_set_callback(recorderAvLog);
  try {
    const Options o = options(argc, argv);
    if (o.probe) {
      Message("capabilities").n("protocol", 1).s("platform", "linux").s("mediaVersion", av_version_info())
        .b("softwareEncoder", avcodec_find_encoder_by_name("libopenh264") != nullptr).b("pngEncoder",avcodec_find_encoder(AV_CODEC_ID_PNG)!=nullptr).b("vaapi", avcodec_find_encoder_by_name("h264_vaapi") != nullptr)
        .b("nvenc", avcodec_find_encoder_by_name("h264_nvenc") != nullptr).b("hdr", false).send(); return 0;
    }
    Capture source;
    source.open(o.state, o.x, o.y, o.width, o.height, o.selected, !o.screenshotsOnly);
    const auto deadline = clockMs() + 8000;
    RawFrame raw;
    while ((!raw.pixels || raw.pixels->empty()) && !stopping && clockMs() < deadline) {
      raw = source.frame();
      if (!raw.pixels || raw.pixels->empty()) std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
    if (!raw.pixels || raw.pixels->empty()) throw std::runtime_error("capture-source-unavailable: no readable video frames");
    if(o.screenshotsOnly)return screenshotLoop(source,std::move(raw));
    Ring ring(o.pre + 2200); Encoder encoder(ring); Saver saver;
    const int64_t began = clockMs();
    encoder.open(raw, o.fps, o.maxWidth, began);
    for(const auto &attempt:encoder.attempts)if(!attempt.error.empty())
      Message("pipeline-compatibility-fallback").s("code","encoder-attempt-failed").s("encoder",attempt.encoder).s("device",attempt.device)
        .s("gpuVendor",attempt.gpu.vendor).s("gpuName",attempt.gpu.name).s("gpuPciBusId",attempt.gpu.pci).s("gpuDriver",attempt.gpu.driver)
        .s("stage",attempt.stage).n("durationMs",attempt.durationMs).s("error",attempt.error).send();
    try { encoder.openAudio(); } catch(const std::exception &e) { encoder.disableAudio(); Message("warning").s("error",e.what()).s("code","audio-unavailable-video-only").send(); }
    Message("ready").s("pipeline", "continuous-encoded-replay").s("backend", source.backend)
      .s("encoder", encoder.name).n("width", encoder.width).n("height", encoder.height).n("fps", o.fps)
      .s("encoderDevice",encoder.selectedDevice).b("hardwareEncoder",encoder.name!="libopenh264")
      .b("encoderValidated",encoder.validated).n("encoderValidationMs",encoder.validationMs)
      .s("gpuVendor",encoder.selectedGpu.vendor).s("gpuName",encoder.selectedGpu.name).s("gpuPciBusId",encoder.selectedGpu.pci).s("gpuDriver",encoder.selectedGpu.driver)
      .b("gpuIdentityConfirmed",(encoder.selectedGpu.cudaOrdinal>=0&&!encoder.selectedGpu.name.empty())||(!encoder.selectedGpu.pci.empty()&&encoder.selectedGpu.vendor!="unknown"))
      .s("gpuDiscoveryError",encoder.gpuDiscoveryError)
      .s("gpuLibraries",getenv("ACHIEVEMENTS_RECORDER_GPU_LIBRARIES")?getenv("ACHIEVEMENTS_RECORDER_GPU_LIBRARIES"):"system")
      .s("vaapiDriverPath",getenv("LIBVA_DRIVERS_PATH")?getenv("LIBVA_DRIVERS_PATH"):"")
      .n("preMs", o.pre).n("postMs", o.post).b("hdr", false).b("monitorConfirmed", source.monitorConfirmed).send();
    if (o.check) { encoder.flush(); return 0; }
    std::deque<Request> requests;
    bool testTriggered = false; std::string input, failure;
    fcntl(STDIN_FILENO, F_SETFL, fcntl(STDIN_FILENO, F_GETFL) | O_NONBLOCK);
    FramePacer pacer(o.fps,began*1000);PhaseCost captureCost;
    int64_t nextStats = began + 1000, priorStats=began,priorFrames=encoder.frames,wakeups=0;
    auto priorCpu=std::clock();
    uint64_t priorSourceFrames=source.sourceFrames(),priorCopyUs=source.copyTimeUs();
    auto accept = [&](const std::string &line) {
      JsonParser *parser = json_parser_new(); GError *error = nullptr;
      if (!json_parser_load_from_data(parser, line.c_str(), line.size(), &error) || !JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))) {
        g_clear_error(&error); g_object_unref(parser); Message("warning").s("error", "Invalid recorder command").send(); return;
      }
      JsonObject *obj = json_node_get_object(json_parser_get_root(parser));
      const std::string type = jsonString(obj, "type"), id = jsonString(obj, "id"), output = jsonString(obj, "outputPath");
      try {
        if (type == "shutdown") stopping = true;
        else if ((type == "trigger" || type == "screenshot") && !id.empty() && id.size() <= 120 && validOutput(output)) {
          if (type == "screenshot") { screenshot(raw, output); Message("screenshot-saved").s("id", id).s("outputPath", output).send(); }
          else {
            if (requests.size() + saver.pending >= 16) throw std::runtime_error("Recording queue is full");
            if (std::any_of(requests.begin(), requests.end(), [&](auto &r) { return r.id == id; })) throw std::runtime_error("Duplicate recording id");
            int64_t at = clockMs();
            if (json_object_has_member(obj, "eventAtUnixMs")) {
              JsonNode *n = json_object_get_member(obj, "eventAtUnixMs");
              if (JSON_NODE_HOLDS_VALUE(n) && json_node_get_value_type(n) == G_TYPE_INT64) at -= std::clamp<int64_t>(unixMs() - json_node_get_int(n), -1000, 10 * 60 * 1000);
            }
            requests.push_back({id, output, at - o.pre, at + o.post, at});
            Message("triggered").s("id", id).n("eventAtUnixMs", unixMs() - (clockMs() - at))
              .n("preMs", o.pre).n("postMs", o.post).n("triggerDelayMs", clockMs() - at).send();
          }
        } else throw std::runtime_error("Invalid command or unreserved output path");
      } catch (const std::exception &e) { Message(type == "screenshot" ? "screenshot-failed" : "failed").s("id", id).s("error", e.what()).send(); }
      g_object_unref(parser);
    };
    while (!stopping) {
      try {
        const int64_t now = clockMs();
        wakeups++;
        if (source.sourceClosed) throw std::runtime_error("capture-source-closed");
        if (clockUs() >= pacer.deadline()) {
          const auto captureBegan=clockUs();
          auto fresh = source.frame(); if (fresh.pixels&&!fresh.pixels->empty()) raw = std::move(fresh);
          captureCost.add(clockUs()-captureBegan);
          encoder.encodeVideo(raw, raw.presentationAt(clockMs()));pacer.advance(clockUs());
        }
        if (!o.testOutput.empty()) {
          if (!testTriggered && now - began > 4000) { if (!validOutput(o.testOutput)) throw std::runtime_error("Test recording needs a reserved output file"); requests.push_back({"recording-check",o.testOutput,now-1000,now+1000,now}); testTriggered = true; }
          if (now - began > 6000) stopping = true;
        }
        {
          if(now-began>1500)source.ensureAudio();
          // Drain bounded audio blocks; a device error leaves video operational.
          for (unsigned n = 0; n < 96; n++) {
            if(!encoder.audioFrameSize())break;
            auto block = source.samples(encoder.audioFrameSize()); if (block.samples.empty()) break;
            try{encoder.encodeAudio(block);}catch(const std::exception &e){encoder.disableAudio(false);Message("warning").s("code","audio-unavailable-video-only").s("error",e.what()).send();break;}
          }
        }
        if (o.testOutput.empty()) {
          char bytes[4096]; const ssize_t length = read(STDIN_FILENO, bytes, sizeof(bytes));
          if (length == 0) stopping = true;
          else if (length > 0) {
            input.append(bytes, length);
            if (input.size() > 65536) throw std::runtime_error("Recorder command too large");
            size_t end; while ((end = input.find('\n')) != std::string::npos) { std::string line = input.substr(0,end); input.erase(0,end+1); accept(line); }
          }
        }
        for (auto i = requests.begin(); i != requests.end();) {
          if (now < i->end) { ++i; continue; }
          try { saver.add({*i,ring.interval(i->start,i->end,i->event),encoder.parameters}); }
          catch (const std::exception &e) { Message("failed").s("id",i->id).s("error",e.what()).send(); }
          i = requests.erase(i);
        }
        int64_t oldest = 0; for (const auto &r : requests) if (!oldest || r.start < oldest) oldest = r.start; ring.oldestWanted = oldest;
        if (now >= nextStats) {
          const auto audioTiming=source.timing();
          const auto cpu=std::clock();
          const auto sourceFrames=source.sourceFrames(),copyUs=source.copyTimeUs();
          Message("capture-stats").s("pipeline","continuous-encoded-replay").n("uptimeMs",now-began).n("encodedFrames",encoder.frames)
            .n("audioFrameSize",encoder.audioFrameSize()).n("encodedAudioFrames",encoder.audioFrames).n("audioQueuedSamples",source.queuedSamples())
            .n("encodedFps",(encoder.frames-priorFrames)*1000/std::max<int64_t>(1,now-priorStats))
            .n("processCpuPercent",cpu>=priorCpu?int64_t(double(cpu-priorCpu)*100000/CLOCKS_PER_SEC/std::max<int64_t>(1,now-priorStats)):-1)
            .n("captureReadAverageUs",captureCost.average()).n("captureReadMaxUs",captureCost.maximum)
            .n("captureCopyAverageUs",(copyUs-priorCopyUs)/std::max<uint64_t>(1,sourceFrames-priorSourceFrames)).n("captureCopyMaxUs",source.maxCopyTimeUs())
            .n("videoConvertAverageUs",encoder.conversionCost.average()).n("videoConvertMaxUs",encoder.conversionCost.maximum)
            .n("videoEncodeAverageUs",encoder.encodeCost.average()).n("videoEncodeMaxUs",encoder.encodeCost.maximum)
            .n("captureBufferAllocations",source.frameAllocations()).n("captureBusyFrames",source.busyFrames()).n("missedFrameDeadlines",pacer.missed).n("loopWakeups",wakeups)
            .n("bufferBytes",ring.bytes()).n("bufferDrops",ring.dropped).n("pendingOutputs",requests.size()+saver.pending)
            .b("audio",source.audioSeen).n("audioBackpressureDrops",source.audioDropped)
            .s("audioBackend",audioTiming.backend).s("audioTimingSource",audioTiming.source).b("audioTimingConfirmed",audioTiming.confirmed)
            .n("audioLatencyUs",audioTiming.latencyUs).n("audioClockErrorUs",encoder.audioClockErrorUs)
            .n("audioCompensationSamples",encoder.audioCompensationSamples).n("audioClockDiscontinuities",encoder.audioClockDiscontinuities)
            .n("audioOverlapDroppedSamples",encoder.audioOverlapDroppedSamples).b("pipelineStalled",false).send();
          nextStats = now + 1000;
          priorStats=now;priorFrames=encoder.frames;
          priorCpu=cpu;captureCost.clear();encoder.conversionCost.clear();encoder.encodeCost.clear();wakeups=0;
          priorSourceFrames=sourceFrames;priorCopyUs=copyUs;
        }
        // Commands wake poll immediately; otherwise sleep to the next frame or
        // statistics deadline instead of waking 500 times per second.
        const auto waitUs=std::min(pacer.deadline(),nextStats*1000)-clockUs();
        const int timeout=int(std::clamp<int64_t>((waitUs+999)/1000,0,100));
        pollfd command{STDIN_FILENO,POLLIN,0};
        poll(o.testOutput.empty()?&command:nullptr,o.testOutput.empty()?1:0,timeout);
      } catch (const std::exception &e) { failure = e.what(); stopping = true; }
    }
    // The available tail is valid even when the game/session closes early.
    if(encoder.audioFrameSize()) {
      try {
        for(unsigned n=0;n<96;n++) {
          const auto count=std::min<size_t>(source.queuedSamples(),encoder.audioFrameSize());
          if(!count)break;
          auto tail=source.samples(count,true);if(tail.samples.empty())break;
          encoder.encodeAudio(tail);
        }
      } catch(const std::exception &e) {encoder.disableAudio(false);Message("warning").s("code","audio-tail-unavailable").s("error",e.what()).send();}
    }
    try { encoder.flush(); } catch (const std::exception &e) { if (failure.empty()) failure = e.what(); }
    for (const auto &r : requests) {
      try { saver.add({r,ring.interval(r.start,r.end,r.event),encoder.parameters}); }
      catch (const std::exception &e) { Message("failed").s("id",r.id).s("error",e.what()).send(); }
    }
    Message("save-draining").n("timeoutMs",60000).n("pendingOutputs",saver.pending).send(); saver.close();
    if (!failure.empty()) { Message("fatal").s("error",failure).s("errorCode","linux-capture-interrupted").b("retryable",true).send(); return 1; }
    Message("stopped").send(); return 0;
  } catch (const std::exception &e) {
    Message("fatal").s("error",e.what()).s("errorCode","linux-recorder-unavailable").b("retryable",false).send(); return 3;
  }
}
