#pragma once
#include <pipewire/pipewire.h>
#include <spa/param/video/format-utils.h>
#include <spa/param/audio/format-utils.h>
#include <spa/param/buffers.h>
#include <spa/buffer/meta.h>
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <pulse/pulseaudio.h>
#include <atomic>
#include <vector>
#include <deque>
#include <mutex>
#include <cstring>
#include <cmath>
#include <memory>
#include <map>
#include "portal.hpp"
#include "audio-timeline.hpp"
#include "frame-pool.hpp"
#include "frame-pacer.hpp"

inline int64_t clockMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
inline int64_t unixMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}
struct RawFrame {
  std::shared_ptr<std::vector<uint8_t>> pixels; int width = 0, height = 0; AVPixelFormat format = AV_PIX_FMT_BGRA;
  int64_t at = 0, receivedAt = 0;
  // Damage-driven portals may not send another frame for a static screen.
  // Keep that image on the presentation clock without creating a replay gap.
  int64_t presentationAt(int64_t now) const { return at + std::max<int64_t>(0,now-receivedAt); }
};
using RawAudio = recorder_audio::Block;
struct AudioTiming { const char *backend = "none", *source = "unavailable"; int64_t latencyUs = 0; bool confirmed = false; };

class Capture {
  pw_thread_loop *loop = nullptr;
  pw_context *context = nullptr;
  pw_core *core = nullptr;
  pw_stream *video = nullptr, *audio = nullptr;
  spa_hook videoListener{};
  spa_video_info_raw videoFormat{};
  std::unique_ptr<Portal> portal;
  Display *display = nullptr;
  int x = 0, y = 0, w = 0, h = 0;
  std::mutex videoLock, audioLock;
  FramePool framePool;
  std::atomic<uint64_t> copiedFrames{0},copyMicroseconds{0},copyMaximumUs{0};
  void copied(int64_t beganUs) {
    const uint64_t elapsed=uint64_t(std::max<int64_t>(0,clockUs()-beganUs));
    copiedFrames++;copyMicroseconds+=elapsed;
    if(elapsed>copyMaximumUs.load())copyMaximumUs=elapsed;
  }
  RawFrame latest;
  int64_t videoTimestamp = 0;
  recorder_audio::Queue audioQueue;
  recorder_audio::EstimatedClock estimatedAudioClock;
  AudioTiming audioTiming;
  bool audioTimelineStarted = false;
  int64_t audioTimingWaitAt = 0;
  bool videoConnected = false;
  pa_threaded_mainloop *pulseLoop = nullptr;
  pa_context *pulseContext = nullptr;
  pa_stream *pulseStream = nullptr;
  bool pulseTried = false;
  bool pulseSelected = false;
  bool pulseStarted = false, loopStarted = false;
  void appendAudio(const float *samples,size_t count,double start,AudioTiming timing,bool discontinuity = false) {
    if(!count || count%2 || count>48000*2)return;
    std::lock_guard<std::mutex> guard(audioLock);
    const bool pulse=std::strcmp(timing.backend,"pulseaudio")==0;
    if(!pulse && pulseSelected)return;
    if(pulse && !pulseSelected) {
      // Keep the working PipeWire source until PulseAudio actually delivers
      // latency-confirmed samples. Starting another backend never mixes audio.
      if(!timing.confirmed && audioSeen)return;
      pulseSelected=true;discontinuity=audioSeen;
    }
    if(!audioSeen)audioTimingWaitAt=clockMs();
    // Give initial latency negotiation a bounded grace period. Once timing is
    // known, calibrate still-buffered startup samples without losing them.
    if(timing.confirmed && !audioTiming.confirmed && !audioTimelineStarted)audioQueue.alignEnd(start);
    start=estimatedAudioClock.resolve(start,count,timing.confirmed,discontinuity);
    audioDropped+=audioQueue.push(samples,count,start,discontinuity);
    audioTiming=timing;
    audioSeen=true;
  }
  static void pulseRead(pa_stream *stream,size_t,void *p) {
    const void *data=nullptr;size_t size=0;
    if(pa_stream_peek(stream,&data,&size)<0)return;
    if(size&&size%(sizeof(float)*2)==0) {
      const auto count=size/sizeof(float);const double now=clockMs();
      pa_usec_t latency=0;int negative=0;
      const bool confirmed=pa_stream_get_latency(stream,&latency,&negative)>=0 && latency<=5000000;
      const double start=confirmed?recorder_audio::pulseStartMs(now,latency,negative):now-recorder_audio::durationMs(count);
      static_cast<Capture*>(p)->appendAudio(static_cast<const float*>(data),count,start,
        {"pulseaudio",confirmed?"stream-latency":"arrival-estimate",confirmed?(negative?-int64_t(latency):int64_t(latency)):0,confirmed});
    }
    if(size)pa_stream_drop(stream);
  }
  static void sinkInfo(pa_context *context,const pa_sink_info *info,int,void *p) {
    auto &self=*static_cast<Capture*>(p);if(!info||!info->monitor_source_name||self.pulseStream)return;
    pa_sample_spec sample{PA_SAMPLE_FLOAT32NE,48000,2};
    self.pulseStream=pa_stream_new(context,"Achievements output audio",&sample,nullptr);
    if(!self.pulseStream)return;
    pa_stream_set_read_callback(self.pulseStream,pulseRead,&self);
    pa_buffer_attr attr{};attr.maxlength=attr.tlength=attr.prebuf=attr.minreq=uint32_t(-1);
    attr.fragsize=48000*2*sizeof(float)*20/1000;
    const auto flags=static_cast<pa_stream_flags_t>(PA_STREAM_ADJUST_LATENCY|PA_STREAM_INTERPOLATE_TIMING|PA_STREAM_AUTO_TIMING_UPDATE);
    pa_stream_connect_record(self.pulseStream,info->monitor_source_name,&attr,flags);
  }
  static void serverInfo(pa_context *context,const pa_server_info *info,void *p) {
    if(info&&info->default_sink_name){auto *op=pa_context_get_sink_info_by_name(context,info->default_sink_name,sinkInfo,p);if(op)pa_operation_unref(op);}
  }
  static void pulseSubscription(pa_context *context,pa_subscription_event_type_t event,uint32_t,void *p) {
    if((event&PA_SUBSCRIPTION_EVENT_FACILITY_MASK)!=PA_SUBSCRIPTION_EVENT_SERVER)return;
    auto &self=*static_cast<Capture*>(p);
    if(self.pulseStream){pa_stream_disconnect(self.pulseStream);pa_stream_unref(self.pulseStream);self.pulseStream=nullptr;}
    auto *op=pa_context_get_server_info(context,serverInfo,p);if(op)pa_operation_unref(op);
  }
  static void pulseState(pa_context *context,void *p) {
    if(pa_context_get_state(context)==PA_CONTEXT_READY){
      pa_context_set_subscribe_callback(context,pulseSubscription,p);
      auto *sub=pa_context_subscribe(context,PA_SUBSCRIPTION_MASK_SERVER,nullptr,nullptr);if(sub)pa_operation_unref(sub);
      auto *op=pa_context_get_server_info(context,serverInfo,p);if(op)pa_operation_unref(op);
    }
  }
  struct Candidate { uint32_t id; std::string serial,pid,client; };
  struct Discovery { int sequence = -1; bool done = false; std::vector<Candidate> nodes; std::map<std::string,std::string> clients; };
  static void discovered(void *p,uint32_t id,uint32_t,const char *type,uint32_t,const spa_dict *props) {
    if(!props)return;
    auto &discovery=*static_cast<Discovery*>(p);
    if(!std::strcmp(type,PW_TYPE_INTERFACE_Client)){const char *pid=spa_dict_lookup(props,PW_KEY_APP_PROCESS_ID);if(pid)discovery.clients[std::to_string(id)]=pid;return;}
    if(std::strcmp(type,PW_TYPE_INTERFACE_Node))return;
    const char *cls=spa_dict_lookup(props,PW_KEY_MEDIA_CLASS),*name=spa_dict_lookup(props,PW_KEY_NODE_NAME),*media=spa_dict_lookup(props,PW_KEY_MEDIA_NAME),*pid=spa_dict_lookup(props,PW_KEY_APP_PROCESS_ID);
    if(!cls || std::strcmp(cls,"Video/Source") || ((!name || std::strcmp(name,"gamescope")) && (!media || std::strcmp(media,"gamescope"))))return;
    const char *serial=spa_dict_lookup(props,PW_KEY_OBJECT_SERIAL),*client=spa_dict_lookup(props,PW_KEY_CLIENT_ID);
    discovery.nodes.push_back({id,serial?serial:"",pid?pid:"",client?client:""});
  }
  static void synchronized(void *p,uint32_t id,int seq){auto &d=*static_cast<Discovery*>(p);if(id==PW_ID_CORE&&seq==d.sequence)d.done=true;}
  std::pair<uint32_t,std::string> gamescopeNode() {
    context=pw_context_new(pw_thread_loop_get_loop(loop),nullptr,0);
    if(!context)return {PW_ID_ANY,""};
    core=pw_context_connect(context,nullptr,0);
    if(!core){pw_context_destroy(context);context=nullptr;return {PW_ID_ANY,""};}
    Discovery discovery;spa_hook registryHook{},coreHook{};
    pw_registry *registry=pw_core_get_registry(core,PW_VERSION_REGISTRY,0);
    if(!registry)return {PW_ID_ANY,""};
    static const pw_registry_events registryEvents={.version=PW_VERSION_REGISTRY_EVENTS,.global=discovered};
    static const pw_core_events coreEvents={.version=PW_VERSION_CORE_EVENTS,.done=synchronized};
    pw_registry_add_listener(registry,&registryHook,&registryEvents,&discovery);pw_core_add_listener(core,&coreHook,&coreEvents,&discovery);
    discovery.sequence=pw_core_sync(core,PW_ID_CORE,0);
    const auto deadline=clockMs()+2500;
    while(!discovery.done&&clockMs()<deadline)pw_loop_iterate(pw_thread_loop_get_loop(loop),50);
    spa_hook_remove(&registryHook);spa_hook_remove(&coreHook);pw_proxy_destroy(reinterpret_cast<pw_proxy*>(registry));
    std::vector<std::pair<uint32_t,std::string>> valid;
    if(discovery.done)for(const auto &node:discovery.nodes){
      const std::string process=node.pid.empty()?discovery.clients[node.client]:node.pid;
      if(process.empty()||process.size()>12||process.find_first_not_of("0123456789")!=std::string::npos)continue;
      struct stat st{};const std::string root="/proc/"+process;
      if(stat(root.c_str(),&st)!=0||st.st_uid!=getuid())continue;
      std::ifstream file(root+"/comm");std::string command;std::getline(file,command);
      if(command=="gamescope"||command=="gamescope-wl")valid.push_back({node.id,node.serial});
    }
    return valid.size()==1?valid.front():std::pair<uint32_t,std::string>{PW_ID_ANY,""};
  }
  static void videoState(void *p, pw_stream_state, pw_stream_state state, const char *) {
    auto &self = *static_cast<Capture *>(p);
    if (state == PW_STREAM_STATE_PAUSED || state == PW_STREAM_STATE_STREAMING) self.videoConnected = true;
    if (state == PW_STREAM_STATE_ERROR || (self.videoConnected && state == PW_STREAM_STATE_UNCONNECTED)) self.sourceClosed = true;
  }
  static void formatChanged(void *p, uint32_t id, const spa_pod *param) {
    auto &self = *static_cast<Capture *>(p);
    if (id == SPA_PARAM_Format && param && spa_format_video_raw_parse(param, &self.videoFormat) >= 0) {
      uint8_t bytes[512]; spa_pod_builder builder = SPA_POD_BUILDER_INIT(bytes,sizeof(bytes));
      const spa_pod *buffers = static_cast<spa_pod *>(spa_pod_builder_add_object(&builder,SPA_TYPE_OBJECT_ParamBuffers,SPA_PARAM_Buffers,
        SPA_PARAM_BUFFERS_dataType,SPA_POD_CHOICE_FLAGS_Int((1 << SPA_DATA_MemFd) | (1 << SPA_DATA_MemPtr))));
      const spa_pod *header=static_cast<spa_pod *>(spa_pod_builder_add_object(&builder,SPA_TYPE_OBJECT_ParamMeta,SPA_PARAM_Meta,
        SPA_PARAM_META_type,SPA_POD_Id(SPA_META_Header),SPA_PARAM_META_size,SPA_POD_Int(sizeof(spa_meta_header))));
      const spa_pod *params[]={buffers,header};pw_stream_update_params(self.video,params,2);
    }
  }
  static void audioFormatChanged(void *p,uint32_t id,const spa_pod *param) {
    auto &self=*static_cast<Capture*>(p);if(id!=SPA_PARAM_Format||!param)return;
    uint8_t bytes[256];spa_pod_builder builder=SPA_POD_BUILDER_INIT(bytes,sizeof(bytes));
    const spa_pod *header=static_cast<spa_pod *>(spa_pod_builder_add_object(&builder,SPA_TYPE_OBJECT_ParamMeta,SPA_PARAM_Meta,
      SPA_PARAM_META_type,SPA_POD_Id(SPA_META_Header),SPA_PARAM_META_size,SPA_POD_Int(sizeof(spa_meta_header))));
    pw_stream_update_params(self.audio,&header,1);
  }
  static void videoProcess(void *p) {
    auto &self = *static_cast<Capture *>(p);
    pw_buffer *b = pw_stream_dequeue_buffer(self.video); if (!b) return;
    auto *buffer = b->buffer;
    if (buffer->n_datas && buffer->datas[0].data && buffer->datas[0].chunk && self.videoFormat.size.width) {
      const auto &data = buffer->datas[0]; const auto &chunk = *data.chunk;
      const int width = self.videoFormat.size.width, height = self.videoFormat.size.height;
      const int stride = chunk.stride ? chunk.stride : width * 4;
      AVPixelFormat fmt = AV_PIX_FMT_NONE;
      switch (self.videoFormat.format) {
        case SPA_VIDEO_FORMAT_BGRx: case SPA_VIDEO_FORMAT_BGRA: fmt = AV_PIX_FMT_BGRA; break;
        case SPA_VIDEO_FORMAT_RGBx: case SPA_VIDEO_FORMAT_RGBA: fmt = AV_PIX_FMT_RGBA; break;
        default: break;
      }
      const uint64_t bytes = uint64_t(width) * height * 4;
      if (fmt != AV_PIX_FMT_NONE && width > 0 && height > 0 && bytes <= 128 * 1024 * 1024 && stride >= width * 4 &&
          chunk.offset <= data.maxsize && uint64_t(height - 1) * stride + width * 4 <= data.maxsize - chunk.offset &&
          uint64_t(height - 1) * stride + width * 4 <= chunk.size) {
        const auto copyBegan=clockUs();RawFrame next;next.pixels=self.framePool.acquire(bytes);
        if(!next.pixels){pw_stream_queue_buffer(self.video,b);return;}
        for (int row = 0; row < height; row++) memcpy(next.pixels->data() + size_t(row) * width * 4, static_cast<uint8_t *>(data.data) + chunk.offset + size_t(row) * stride, width * 4);
        const double now=clockMs();
        const auto *header=static_cast<const spa_meta_header *>(spa_buffer_find_meta_data(buffer,SPA_META_Header,sizeof(spa_meta_header)));
        const double presented=header?recorder_audio::presentationMs(header->pts,now):NAN;
        next.width = width; next.height = height; next.format = fmt;
        std::lock_guard<std::mutex> guard(self.videoLock);
        // Some portals repeat an unchanged picture's timestamp. Retain its
        // presentation-clock anchor instead of moving time backwards on every copy.
        const bool repeated=header && header->pts==self.videoTimestamp && self.latest.receivedAt;
        if(!repeated) {
          next.at = std::llround(std::isfinite(presented)?presented:now);
          next.receivedAt = int64_t(now);
          self.videoTimestamp=std::isfinite(presented)?header->pts:0;
        } else {next.at=self.latest.at;next.receivedAt=self.latest.receivedAt;}
        self.latest=std::move(next);
        self.copied(copyBegan);
      }
    }
    pw_stream_queue_buffer(self.video, b);
  }
  static void audioProcess(void *p) {
    auto &self = *static_cast<Capture *>(p);
    // Process all currently queued buffers, bounded to avoid starving video.
    // A delayed callback must not leave old audio waiting for another cycle.
    for(unsigned pending=0;pending<32;pending++) {
    pw_buffer *b = pw_stream_dequeue_buffer(self.audio); if (!b) break;
    auto *buffer = b->buffer;
    if (buffer->n_datas && buffer->datas[0].chunk && (buffer->datas[0].data || (buffer->datas[0].chunk->flags&SPA_CHUNK_FLAG_EMPTY))) {
      const auto &data = buffer->datas[0]; const auto &chunk = *data.chunk;
      if (chunk.offset <= data.maxsize && chunk.size <= data.maxsize - chunk.offset && chunk.size % (sizeof(float) * 2) == 0) {
        const auto *samples = data.data?reinterpret_cast<const float *>(static_cast<uint8_t *>(data.data) + chunk.offset):nullptr;
        const size_t count = chunk.size / sizeof(float);
        if (count <= 48000 * 2) {
          const double now=clockMs();
          const auto *header=static_cast<const spa_meta_header *>(spa_buffer_find_meta_data(buffer,SPA_META_Header,sizeof(spa_meta_header)));
          const double presented=header?recorder_audio::presentationMs(header->pts,now):NAN;
          const bool confirmed=std::isfinite(presented);
          const double start=confirmed?presented:now-recorder_audio::durationMs(count);
          self.appendAudio((chunk.flags&SPA_CHUNK_FLAG_EMPTY)?nullptr:samples,count,start,{"pipewire",confirmed?"presentation-timestamp":"arrival-estimate",
            confirmed?std::llround((now-start)*1000):0,confirmed},header&&(header->flags&SPA_META_HEADER_FLAG_DISCONT));
        }
      }
    }
    pw_stream_queue_buffer(self.audio, b);
    }
  }
public:
  std::atomic<bool> sourceClosed{false}, audioSeen{false};
  std::atomic<uint64_t> audioDropped{0};
  std::string backend;
  bool monitorConfirmed = false;
  void open(const std::string &stateFile, int left, int top, int width, int height, bool selectedMonitor, bool captureAudio = true) {
    x = left; y = top; w = width; h = height;
    const bool wayland = (getenv("WAYLAND_DISPLAY") && *getenv("WAYLAND_DISPLAY")) || (getenv("XDG_SESSION_TYPE") && std::string(getenv("XDG_SESSION_TYPE")) == "wayland");
    pw_init(nullptr, nullptr);
    loop = pw_thread_loop_new("achievements-capture", nullptr);
    if (!loop) throw std::runtime_error("PipeWire loop could not be created");
    if (wayland) {
      backend = "pipewire-portal";
      std::pair<uint32_t,std::string> target{PW_ID_ANY,""};
      if((getenv("ACHIEVEMENTS_GAMESCOPE")&&std::string(getenv("ACHIEVEMENTS_GAMESCOPE"))=="1") || (getenv("XDG_CURRENT_DESKTOP")&&std::string(getenv("XDG_CURRENT_DESKTOP")).find("gamescope")!=std::string::npos))target=gamescopeNode();
      if(target.first!=PW_ID_ANY)backend="gamescope-pipewire";
      else {
        if(core){pw_core_disconnect(core);core=nullptr;}if(context){pw_context_destroy(context);context=nullptr;}
        portal = std::make_unique<Portal>(stateFile);
        const int fd = portal->open();
        if (selectedMonitor && (!portal->positioned || portal->x != x || portal->y != y)) {
          portal->forgetSelection(); close(fd);
          throw std::runtime_error("capture-monitor-unconfirmed: select the full notification monitor in the system picker, not a custom region; saved selection was reset, retry setup");
        }
        monitorConfirmed=selectedMonitor;
        context = pw_context_new(pw_thread_loop_get_loop(loop), nullptr, 0);
        if (!context) { close(fd); throw std::runtime_error("PipeWire context unavailable"); }
        core = pw_context_connect_fd(context, fd, nullptr, 0);
        if (!core) throw std::runtime_error("PipeWire portal connection failed");
        target={portal->node,portal->serial};
      }
      auto *properties=pw_properties_new(PW_KEY_MEDIA_TYPE,"Video",PW_KEY_MEDIA_CATEGORY,"Capture",PW_KEY_MEDIA_ROLE,"Screen",nullptr);
      if(!target.second.empty())pw_properties_set(properties,PW_KEY_TARGET_OBJECT,target.second.c_str());
      video = pw_stream_new(core, "Achievements screen", properties);
      if (!video) throw std::runtime_error("PipeWire video stream unavailable");
      static const pw_stream_events events = { .version = PW_VERSION_STREAM_EVENTS, .state_changed = videoState, .param_changed = formatChanged, .process = videoProcess };
      pw_stream_add_listener(video, &videoListener, &events, this);
      uint8_t bytes[1024]; spa_pod_builder builder = SPA_POD_BUILDER_INIT(bytes, sizeof(bytes));
      const spa_pod *params[] = { static_cast<spa_pod *>(spa_pod_builder_add_object(&builder, SPA_TYPE_OBJECT_Format, SPA_PARAM_EnumFormat,
        SPA_FORMAT_mediaType, SPA_POD_Id(SPA_MEDIA_TYPE_video), SPA_FORMAT_mediaSubtype, SPA_POD_Id(SPA_MEDIA_SUBTYPE_raw),
        SPA_FORMAT_VIDEO_format, SPA_POD_CHOICE_ENUM_Id(4, SPA_VIDEO_FORMAT_BGRx, SPA_VIDEO_FORMAT_BGRA, SPA_VIDEO_FORMAT_RGBx, SPA_VIDEO_FORMAT_RGBA))) };
      if (pw_stream_connect(video, PW_DIRECTION_INPUT, target.second.empty()?target.first:PW_ID_ANY, static_cast<pw_stream_flags>(PW_STREAM_FLAG_AUTOCONNECT | PW_STREAM_FLAG_MAP_BUFFERS), params, 1) < 0) throw std::runtime_error("PipeWire video negotiation failed");
    } else {
      backend = "x11"; display = XOpenDisplay(nullptr);
      if (!display) throw std::runtime_error("X11 display unavailable");
      const int sw = DisplayWidth(display, DefaultScreen(display)), sh = DisplayHeight(display, DefaultScreen(display));
      if (!selectedMonitor) { x = 0; y = 0; w = sw; h = sh; }
      if (x < 0 || y < 0 || w < 1 || h < 1 || int64_t(x) + w > sw || int64_t(y) + h > sh) throw std::runtime_error("Selected X11 monitor is outside the root window");
      monitorConfirmed=selectedMonitor;
    }
    // The portal fd exposes video only. System audio connects to the user's
    // regular PipeWire server, following its default output monitor.
    static const pw_stream_events audioEvents = { .version = PW_VERSION_STREAM_EVENTS, .param_changed = audioFormatChanged, .process = audioProcess };
    if(captureAudio)audio = pw_stream_new_simple(pw_thread_loop_get_loop(loop), "Achievements output audio", pw_properties_new(
      PW_KEY_MEDIA_TYPE, "Audio", PW_KEY_MEDIA_CATEGORY, "Capture", PW_KEY_MEDIA_ROLE, "Production", "stream.capture.sink", "true", "node.passive", "true", nullptr), &audioEvents, this);
    if (audio) {
      uint8_t bytes[1024]; spa_pod_builder builder = SPA_POD_BUILDER_INIT(bytes, sizeof(bytes));
      spa_audio_info_raw info{}; info.format = SPA_AUDIO_FORMAT_F32_LE; info.rate = 48000; info.channels = 2; info.position[0] = SPA_AUDIO_CHANNEL_FL; info.position[1] = SPA_AUDIO_CHANNEL_FR;
      const spa_pod *params[] = { spa_format_audio_raw_build(&builder, SPA_PARAM_EnumFormat, &info) };
      if (pw_stream_connect(audio, PW_DIRECTION_INPUT, PW_ID_ANY, static_cast<pw_stream_flags>(PW_STREAM_FLAG_AUTOCONNECT | PW_STREAM_FLAG_MAP_BUFFERS), params, 1) < 0) { pw_stream_destroy(audio); audio = nullptr; }
    }
    if (pw_thread_loop_start(loop) < 0) throw std::runtime_error("PipeWire loop could not be started");
    loopStarted=true;
  }
  RawFrame frame() {
    if (display) {
      const auto copyBegan=clockUs();
      XImage *image = XGetImage(display, DefaultRootWindow(display), x, y, w, h, AllPlanes, ZPixmap);
      if (!image) throw std::runtime_error("X11 screen capture failed");
      RawFrame raw;
      if (image->bits_per_pixel == 32 && image->byte_order == LSBFirst && image->red_mask == 0xff0000 && image->green_mask == 0xff00 && image->blue_mask == 0xff) {
        raw.width = w; raw.height = h; raw.at = raw.receivedAt = clockMs(); raw.pixels=framePool.acquire(size_t(w)*h*4);
        if(raw.pixels)for (int row = 0; row < h; row++) memcpy(raw.pixels->data() + size_t(row) * w * 4, image->data + size_t(row) * image->bytes_per_line, w * 4);
      }
      XDestroyImage(image);
      if (!raw.pixels) throw std::runtime_error("Unsupported X11 pixel format or all capture buffers busy");
      copied(copyBegan);
      return raw;
    }
    std::lock_guard<std::mutex> guard(videoLock); return latest;
  }
  RawAudio samples(size_t count,bool final = false) {
    std::lock_guard<std::mutex> guard(audioLock);
    if(!final && !audioTimelineStarted && !audioTiming.confirmed && clockMs()-audioTimingWaitAt<500)return {};
    auto result=audioQueue.pop(count);if(!result.samples.empty())audioTimelineStarted=true;return result;
  }
  size_t queuedSamples() {std::lock_guard<std::mutex> guard(audioLock);return audioQueue.size();}
  AudioTiming timing() {std::lock_guard<std::mutex> guard(audioLock);return audioTiming;}
  uint64_t frameAllocations() const {return framePool.allocations;}
  uint64_t busyFrames() const {return framePool.busy;}
  uint64_t sourceFrames() const {return copiedFrames;}
  uint64_t copyTimeUs() const {return copyMicroseconds;}
  uint64_t maxCopyTimeUs() const {return copyMaximumUs;}
  void setActive(bool active) { if(video&&loopStarted){pw_thread_loop_lock(loop);pw_stream_set_active(video,active);pw_thread_loop_unlock(loop);} }
  void ensureAudio() {
    bool selected=false;
    {std::lock_guard<std::mutex> guard(audioLock);selected=pulseSelected;}
    if(selected && audio){pw_thread_loop_lock(loop);pw_stream_destroy(audio);audio=nullptr;pw_thread_loop_unlock(loop);}
    if(pulseTried || (audioSeen && timing().confirmed))return;
    pulseTried=true;
    pulseLoop=pa_threaded_mainloop_new();if(!pulseLoop)return;
    pulseContext=pa_context_new(pa_threaded_mainloop_get_api(pulseLoop),"Achievements Recorder");if(!pulseContext)return;
    pa_context_set_state_callback(pulseContext,pulseState,this);
    if(pa_context_connect(pulseContext,nullptr,PA_CONTEXT_NOFLAGS,nullptr)<0)return;
    pulseStarted=pa_threaded_mainloop_start(pulseLoop)>=0;
  }
  ~Capture() {
    if(pulseStarted)pa_threaded_mainloop_stop(pulseLoop);
    if(pulseStream){pa_stream_disconnect(pulseStream);pa_stream_unref(pulseStream);}
    if(pulseContext){pa_context_disconnect(pulseContext);pa_context_unref(pulseContext);}
    if(pulseLoop)pa_threaded_mainloop_free(pulseLoop);
    if (loopStarted) pw_thread_loop_stop(loop);
    if (audio) pw_stream_destroy(audio);
    if (video) pw_stream_destroy(video);
    if (core) pw_core_disconnect(core);
    if (context) pw_context_destroy(context);
    if (loop) pw_thread_loop_destroy(loop);
    if (display) XCloseDisplay(display);
  }
};
