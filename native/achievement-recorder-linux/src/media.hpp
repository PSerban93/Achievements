#pragma once
#include <deque>
#include <vector>
#include <memory>
#include <mutex>
#include <atomic>
#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <functional>
#include <filesystem>
#include <thread>
#include <condition_variable>
#include <sstream>
#include <cerrno>
#include <cstdarg>
#include "frame-pacer.hpp"
#include "encoder-devices.hpp"
#include "cuda-devices.hpp"

inline thread_local bool collectingEncoderLog=false;
inline thread_local std::string encoderLog;
inline void recorderAvLog(void *context,int level,const char *format,va_list args) {
  if(collectingEncoderLog && level<=AV_LOG_ERROR) {
    char line[1024];va_list copy;va_copy(copy,args);vsnprintf(line,sizeof(line),format,copy);va_end(copy);
    if(encoderLog.size()<2000)encoderLog.append(line, std::min<size_t>(std::strlen(line),2000-encoderLog.size()));
  }
  av_log_default_callback(context,level,format,args);
}

inline std::string avError(int code) { char text[AV_ERROR_MAX_STRING_SIZE]{}; av_strerror(code, text, sizeof(text)); return text; }
inline void checked(int code, const char *what) { if (code < 0) throw std::runtime_error(std::string(what) + ": " + avError(code)); }
struct Packet {
  AVPacket *data = nullptr;
  bool video = false;
  AVRational base{};
  int64_t at = 0;
  std::shared_ptr<std::atomic<int64_t>> charged;
  ~Packet() { if (data) { if (charged) *charged -= data->size; av_packet_free(&data); } }
};
using Encoded = std::shared_ptr<Packet>;
struct Parameters {
  AVCodecParameters *video = avcodec_parameters_alloc(), *audio = avcodec_parameters_alloc();
  ~Parameters() { avcodec_parameters_free(&video); avcodec_parameters_free(&audio); }
};
class Ring {
  std::deque<Encoded> packets;
  std::shared_ptr<std::atomic<int64_t>> used = std::make_shared<std::atomic<int64_t>>(0);
  int64_t retain;
public:
  explicit Ring(int64_t retention) : retain(retention) {}
  std::atomic<int64_t> oldestWanted{0};
  uint64_t dropped = 0;
  void push(AVPacket *packet, bool video, AVRational base, int64_t origin) {
    const int64_t at = origin + av_rescale_q(packet->pts == AV_NOPTS_VALUE ? packet->dts : packet->pts, base, AVRational{1,1000});
    const int64_t oldest = oldestWanted ? std::min(clockMs() - retain, oldestWanted.load() - 1200) : clockMs() - retain;
    while (!packets.empty() && packets.front()->at < oldest) packets.pop_front();
    while (!packets.empty() && used->load() + packet->size > 256LL * 1024 * 1024) packets.pop_front();
    if (used->load() + packet->size > 256LL * 1024 * 1024) { dropped++; return; }
    auto item = std::make_shared<Packet>(); item->data = av_packet_clone(packet);
    if (!item->data) throw std::bad_alloc();
    item->video = video; item->base = base; item->at = at; item->charged = used;
    *used += packet->size; packets.push_back(std::move(item));
  }
  int64_t bytes() const { return used->load(); }
  std::vector<Encoded> interval(int64_t start, int64_t end, int64_t event) const {
    const int64_t requestedDuration = std::max<int64_t>(1, end - start);
    std::vector<Encoded> sorted(packets.begin(), packets.end());
    std::stable_sort(sorted.begin(), sorted.end(), [](auto &a, auto &b) { return a->at < b->at; });
    // One ring belongs to one encoder/source session. A slow frame is a hold
    // on that timeline, not a new session: preserve later video and audio at
    // their real timestamps rather than truncating After at a 250ms stall.
    int64_t a = 0, b = 0; bool found=false;
    for (const auto &p : sorted) if (p->video) {
      if(!found){a=p->at;found=true;}b=p->at;
    }
    if (!found) throw std::runtime_error("No encoded video is available");
    const std::pair<int64_t,int64_t> available{a,b};
    (void)event;
    start = std::max(start, available.first); end = std::min(end, available.second + 1);
    if (end <= start) { end = available.second + 1; start = std::max(available.first, end - requestedDuration); }
    Encoded first;
    for (const auto &p : sorted) if (p->video && (p->data->flags & AV_PKT_FLAG_KEY) && p->at >= available.first && p->at <= start) first = p;
    if (!first) for (const auto &p : sorted) if (p->video && (p->data->flags & AV_PKT_FLAG_KEY) && p->at >= start && p->at < end) { first = p; break; }
    if (!first) throw std::runtime_error("No decodable video keyframe in available interval");
    std::vector<Encoded> result;
    for (const auto &p : sorted) if (p->at >= first->at && p->at < end) result.push_back(p);
    return result;
  }
};

class Encoder {
  AVCodecContext *video = nullptr, *audio = nullptr;
  AVBufferRef *device = nullptr;
  AVFrame *software = nullptr, *sound = nullptr;
  SwsContext *scale = nullptr;
  SwrContext *resample = nullptr;
  AVAudioFifo *audioFifo = nullptr;
  std::vector<float> convertedAudio[2];
  AVPixelFormat inputFormat = AV_PIX_FMT_BGRA;
  int inputWidth = 0, inputHeight = 0;
  int64_t videoPts = -1, audioPts = -1, origin = 0;
  bool probingVideo=false,stagingVideo=false,probedKeyframe=false;
  uint64_t probedPackets=0;
  const char *videoStage="initialization";
  std::vector<Encoded> startupPackets;
  Ring &ring;
  void releaseVideo() { av_frame_free(&software); avcodec_free_context(&video); av_buffer_unref(&device);if(scale)sws_freeContext(scale);scale=nullptr; }
  void receive(AVCodecContext *ctx, bool isVideo) {
    AVPacket *packet = av_packet_alloc(); if (!packet) throw std::bad_alloc();
    int code;
    try {
      while ((code = avcodec_receive_packet(ctx, packet)) >= 0) {
        if(isVideo && probingVideo) {
          if(packet->size>0 && (packet->pts!=AV_NOPTS_VALUE||packet->dts!=AV_NOPTS_VALUE)) {probedPackets++;probedKeyframe|=(packet->flags&AV_PKT_FLAG_KEY)!=0;}
        } else if(isVideo && stagingVideo) {
          auto item=std::make_shared<Packet>();item->data=av_packet_clone(packet);if(!item->data)throw std::bad_alloc();
          item->video=true;item->base=ctx->time_base;startupPackets.push_back(std::move(item));
        } else ring.push(packet,isVideo,ctx->time_base,origin);
        av_packet_unref(packet);
      }
    }catch(...){av_packet_free(&packet);throw;}
    av_packet_free(&packet);
    if (code != AVERROR(EAGAIN) && code != AVERROR_EOF) checked(code, "Receive encoded packet");
  }
  void convertAudio(const uint8_t **input,int frames) {
    const int capacity=swr_get_out_samples(resample,frames);checked(capacity,"Audio conversion capacity");
    if(!capacity)return;
    if(capacity>8192)throw std::runtime_error("Audio conversion exceeded its bounded buffer");
    for(auto &plane:convertedAudio)plane.resize(capacity);
    uint8_t *output[]={reinterpret_cast<uint8_t *>(convertedAudio[0].data()),reinterpret_cast<uint8_t *>(convertedAudio[1].data())};
    const int count=swr_convert(resample,output,capacity,input,frames);checked(count,"Audio samples");
    if(!count)return;
    checked(av_audio_fifo_realloc(audioFifo,av_audio_fifo_size(audioFifo)+count),"Audio queue capacity");
    if(av_audio_fifo_write(audioFifo,reinterpret_cast<void **>(output),count)!=count)throw std::runtime_error("Audio queue write failed");
  }
  void writeAudioFrames(bool padTail=false) {
    while(av_audio_fifo_size(audioFifo)>=audio->frame_size || (padTail && av_audio_fifo_size(audioFifo)>0)) {
      const int count=std::min(av_audio_fifo_size(audioFifo),audio->frame_size);
      checked(av_frame_make_writable(sound),"Audio frame writable");
      if(count<audio->frame_size)checked(av_samples_set_silence(sound->data,count,audio->frame_size-count,2,audio->sample_fmt),"Final audio padding");
      if(av_audio_fifo_read(audioFifo,reinterpret_cast<void **>(sound->data),count)!=count)throw std::runtime_error("Audio queue read failed");
      sound->pts=audioPts;audioPts+=audio->frame_size;
      checked(avcodec_send_frame(audio,sound),"Encode audio frame");receive(audio,false);audioFrames++;
    }
  }
public:
  struct Attempt {std::string encoder,device,error,stage;recorder_gpu::Device gpu;int64_t durationMs=0;};
  std::vector<Attempt> attempts;
  std::string selectedDevice;
  recorder_gpu::Device selectedGpu;
  std::string gpuDiscoveryError;
  bool validated=false;
  int64_t validationMs=0;
  PhaseCost conversionCost,encodeCost;
  std::shared_ptr<Parameters> parameters = std::make_shared<Parameters>();
  std::string name;
  int fps = 30, width = 0, height = 0;
  uint64_t frames = 0, audioFrames = 0;
  int64_t audioClockErrorUs = 0, audioCompensationSamples = 0;
  uint64_t audioClockDiscontinuities = 0, audioOverlapDroppedSamples = 0;
  explicit Encoder(Ring &r) : ring(r) {}
  void open(const RawFrame &frame, int rate, int maxWidth, int64_t start) {
    if(!frame.pixels || frame.pixels->empty() || frame.width<1 || frame.height<1)throw std::runtime_error("No captured frame for encoder validation");
    fps = rate; origin = start;
    inputWidth = frame.width; inputHeight = frame.height; inputFormat = frame.format;
    const double ratio = std::min(1.0, double(maxWidth) / inputWidth);
    width = std::max(2, int(inputWidth * ratio) & ~1); height = std::max(2, int(inputHeight * ratio) & ~1);
    const auto candidates=recorder_gpu::choices(recorder_gpu::drmDevices(),recorder_gpu::cudaDevices(gpuDiscoveryError));
    auto initialize=[&](const recorder_gpu::Choice &choice) {
      videoStage="initialization";
      const char *candidate=choice.encoder.c_str();
      const std::string renderNode=choice.encoder=="h264_vaapi"?choice.device:"";
        const AVCodec *codec = avcodec_find_encoder_by_name(candidate);
        if (!codec) throw std::runtime_error("encoder not included");
        video = avcodec_alloc_context3(codec); if (!video) throw std::bad_alloc();
        video->width = width; video->height = height; video->time_base = {1,fps}; video->framerate = {fps,1};
        video->bit_rate = std::clamp<int64_t>(int64_t(width) * height * fps / 8, 2000000, 18000000);
        video->gop_size = fps; video->max_b_frames = 0; video->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
        video->thread_count = std::max(1u,std::min(4u,std::thread::hardware_concurrency()));
        video->color_primaries = AVCOL_PRI_BT709; video->color_trc = AVCOL_TRC_BT709; video->colorspace = AVCOL_SPC_BT709; video->color_range = AVCOL_RANGE_MPEG;
        const bool vaapi = std::string(candidate) == "h264_vaapi";
        const AVPixelFormat pixel = std::string(candidate) == "libopenh264" ? AV_PIX_FMT_YUV420P : AV_PIX_FMT_NV12;
        video->pix_fmt = vaapi ? AV_PIX_FMT_VAAPI : pixel;
        if (vaapi) {
          if(!renderNode.empty() && access(renderNode.c_str(),R_OK|W_OK)!=0)
            throw std::runtime_error("DRM render node is not readable/writable: "+std::string(std::strerror(errno)));
          checked(av_hwdevice_ctx_create(&device, AV_HWDEVICE_TYPE_VAAPI, renderNode.empty()?nullptr:renderNode.c_str(), nullptr, 0), "VAAPI device");
          video->hw_frames_ctx = av_hwframe_ctx_alloc(device); if (!video->hw_frames_ctx) throw std::bad_alloc();
          auto *ctx = reinterpret_cast<AVHWFramesContext *>(video->hw_frames_ctx->data);
          ctx->format = AV_PIX_FMT_VAAPI; ctx->sw_format = pixel; ctx->width = width; ctx->height = height; ctx->initial_pool_size = 6;
          checked(av_hwframe_ctx_init(video->hw_frames_ctx), "VAAPI frames");
        }
        AVDictionary *options = nullptr;
        if (std::string(candidate) == "h264_nvenc") { av_dict_set(&options, "preset", "p2", 0); av_dict_set(&options, "tune", "ll", 0); if(choice.gpu.cudaOrdinal>=0)av_dict_set(&options,"gpu",std::to_string(choice.gpu.cudaOrdinal).c_str(),0); }
        const int code = avcodec_open2(video, codec, &options); av_dict_free(&options); checked(code, "Open video encoder");
        software = av_frame_alloc(); if (!software) throw std::bad_alloc();
        software->format = pixel; software->width = width; software->height = height;
        checked(av_frame_get_buffer(software, 32), "Video frame allocation");
        scale = sws_getContext(inputWidth, inputHeight, inputFormat, width, height, pixel, SWS_FAST_BILINEAR, nullptr, nullptr, nullptr);
        if (!scale) throw std::runtime_error("Video conversion unavailable");
        const int *matrix=sws_getCoefficients(SWS_CS_ITU709);
        checked(sws_setColorspaceDetails(scale,matrix,1,matrix,0,0,1<<16,1<<16),"SDR conversion");
        checked(avcodec_parameters_from_context(parameters->video, video), "Video parameters");
    };
    std::string failures;
    for(const auto &choice:candidates) {
      const auto began=clockMs();std::string phase="probe";
      encoderLog.clear();collectingEncoderLog=true;probedPackets=0;probedKeyframe=false;
      videoPts=-1;frames=0;conversionCost.clear();encodeCost.clear();
      try {
        initialize(choice);
        // Use the real captured pixels, conversion and hardware upload path.
        // Drain the disposable session to verify an actual compressed keyframe,
        // including encoders which buffer their first frames asynchronously.
        probingVideo=true;encodeVideo(frame,origin);
        videoStage="drain";checked(avcodec_send_frame(video,nullptr),"Drain encoder validation");receive(video,true);
        videoStage="packet-validation";
        if(!probedPackets || !probedKeyframe)throw std::runtime_error("Encoder did not produce a compressed keyframe");
        probingVideo=false;releaseVideo();
        // A drained codec cannot resume. Reopen it, protect the first real frame
        // with the same fallback boundary and publish only accepted packets.
        phase="session";videoPts=-1;frames=0;conversionCost.clear();encodeCost.clear();
        initialize(choice);stagingVideo=true;encodeVideo(frame,origin);
        videoStage="parameters";checked(avcodec_parameters_from_context(parameters->video,video),"Validated video parameters");
        collectingEncoderLog=false;stagingVideo=false;
        name=choice.encoder;selectedDevice=choice.device;selectedGpu=choice.gpu;validationMs=clockMs()-began;
        attempts.push_back({choice.encoder,choice.device,"","validated",choice.gpu,validationMs});validated=true;break;
      } catch(const std::exception &e) {
        collectingEncoderLog=false;probingVideo=stagingVideo=false;startupPackets.clear();
        const std::string error=std::string(e.what())+(encoderLog.empty()?"":"; "+encoderLog);
        const std::string stage=phase+"-"+videoStage;
        attempts.push_back({choice.encoder,choice.device,error,stage,choice.gpu,clockMs()-began});
        failures+=choice.encoder+" ["+choice.device+", "+stage+"]: "+error+"; ";releaseVideo();
      }
    }
    if(!validated)throw std::runtime_error("No H.264 encoder passed frame validation: "+failures);
    if(std::none_of(attempts.begin(),attempts.end(),[](const auto &attempt){return attempt.encoder=="h264_nvenc";}))gpuDiscoveryError.clear();
    // This commit is outside fallback: an allocation failure must not mix packets
    // from two codecs in the active ring. Probe packets never enter the ring.
    for(const auto &packet:startupPackets)ring.push(packet->data,true,packet->base,origin);
    startupPackets.clear();
  }
  void openAudio() {
    const AVCodec *codec = avcodec_find_encoder(AV_CODEC_ID_AAC);
    if (!codec) throw std::runtime_error("AAC encoder not included");
    audio = avcodec_alloc_context3(codec); if (!audio) throw std::bad_alloc();
    audio->sample_rate = 48000; audio->sample_fmt = AV_SAMPLE_FMT_FLTP; audio->time_base = {1,48000}; audio->bit_rate = 192000;
    av_channel_layout_default(&audio->ch_layout, 2); audio->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
    checked(avcodec_open2(audio, codec, nullptr), "Open audio encoder");
    sound = av_frame_alloc(); if (!sound) throw std::bad_alloc();
    sound->format = audio->sample_fmt; sound->sample_rate = 48000; sound->nb_samples = audio->frame_size;
    checked(av_channel_layout_copy(&sound->ch_layout, &audio->ch_layout), "Audio channel layout");
    checked(av_frame_get_buffer(sound, 0), "Audio buffer allocation");
    AVChannelLayout stereo = AV_CHANNEL_LAYOUT_STEREO;
    checked(swr_alloc_set_opts2(&resample, &audio->ch_layout, audio->sample_fmt, 48000, &stereo, AV_SAMPLE_FMT_FLT, 48000, 0, nullptr), "Audio conversion setup");
    checked(swr_init(resample), "Audio conversion");
    checked(swr_set_compensation(resample,0,48000), "Audio clock resampling");
    audioFifo=av_audio_fifo_alloc(audio->sample_fmt,2,audio->frame_size*2);
    if(!audioFifo)throw std::bad_alloc();
    checked(avcodec_parameters_from_context(parameters->audio, audio), "Audio parameters");
  }
  int audioFrameSize() const { return audio ? audio->frame_size * 2 : 0; }
  void disableAudio(bool clearParameters = true) { av_frame_free(&sound); avcodec_free_context(&audio); swr_free(&resample); if(audioFifo)av_audio_fifo_free(audioFifo);audioFifo=nullptr; if(clearParameters){avcodec_parameters_free(&parameters->audio); parameters->audio=avcodec_parameters_alloc();} }
  void encodeVideo(const RawFrame &frame, int64_t at) {
    videoStage="source-format";
    if (frame.width != inputWidth || frame.height != inputHeight || frame.format != inputFormat) throw std::runtime_error("capture-source-format-changed");
    const int64_t pts = av_rescale_q(at - origin, AVRational{1,1000}, video->time_base);
    if (pts <= videoPts) return;
    const auto began=clockUs();
    videoStage="conversion";
    checked(av_frame_make_writable(software), "Video frame writable");
    const uint8_t *src[] = {frame.pixels->data()}; const int stride[] = {inputWidth * 4};
    const int convertedHeight=sws_scale(scale,src,stride,0,inputHeight,software->data,software->linesize);
    checked(convertedHeight,"Convert captured video frame");
    if(convertedHeight!=height)throw std::runtime_error("Video conversion produced an incomplete frame");
    const auto converted=clockUs();conversionCost.add(converted-began);
    software->pts = pts; software->pict_type = pts / fps != videoPts / fps ? AV_PICTURE_TYPE_I : AV_PICTURE_TYPE_NONE;
    if (device) {
      videoStage="hardware-upload";
      AVFrame *hw = av_frame_alloc(); if (!hw) throw std::bad_alloc();
      int result = av_hwframe_get_buffer(video->hw_frames_ctx, hw, 0);
      if (result >= 0) result = av_hwframe_transfer_data(hw, software, 0);
      hw->pts = pts; hw->pict_type = software->pict_type;
      if (result >= 0) {videoStage="encode";result = avcodec_send_frame(video, hw);}
      av_frame_free(&hw); checked(result, "Encode hardware frame");
    } else {videoStage="encode";checked(avcodec_send_frame(video, software), "Encode video frame");}
    videoStage="packets";
    receive(video, true);encodeCost.add(clockUs()-converted);videoPts = pts; frames++;
  }
  void encodeAudio(const RawAudio &block) {
    if (!audio || block.samples.empty() || block.samples.size()%2) return;
    size_t skip=0;int64_t acquired=std::llround((block.start-origin)*48);
    if(acquired<0)skip=std::min<size_t>(block.samples.size()/2,size_t(-acquired));
    acquired+=skip;if(skip==block.samples.size()/2)return;
    if(audioPts<0)audioPts=acquired;
    const int64_t expected=audioPts+av_audio_fifo_size(audioFifo)+swr_get_delay(resample,48000);
    const int64_t error=acquired-expected;audioClockErrorUs=error*1000000/48000;
    if(std::abs(error)>12000) {
      // An xrun/device change is a real discontinuity. Never move already
      // encoded timestamps backwards or overlap old and new audio.
      audioClockDiscontinuities++;
      // Finish samples already accepted by the resampler/FIFO before changing
      // clocks. Repeated corrections must not discard each buffered AAC tail.
      convertAudio(nullptr,0);writeAudioFrames(true);
      av_audio_fifo_reset(audioFifo);swr_close(resample);checked(swr_init(resample),"Reset audio clock");
      checked(swr_set_compensation(resample,0,48000),"Reset audio resampling");
      if(acquired<audioPts) {
        const size_t overlap=std::min<size_t>(block.samples.size()/2-skip,size_t(audioPts-acquired));
        skip+=overlap;acquired+=overlap;audioOverlapDroppedSamples+=overlap;
        if(skip==block.samples.size()/2)return;
      }
      audioPts=std::max(audioPts,acquired);audioCompensationSamples=0;
    } else audioCompensationSamples=recorder_audio::compensation(error);
    checked(swr_set_compensation(resample,int(audioCompensationSamples),48000),"Synchronize audio clock");
    const int inputFrames=int(block.samples.size()/2-skip);
    const uint8_t *input[]={reinterpret_cast<const uint8_t *>(block.samples.data()+skip*2)};
    convertAudio(input,inputFrames);writeAudioFrames();
  }
  void flush() { if (video) { avcodec_send_frame(video, nullptr); receive(video, true); } if (audio) {
    // Drain the resampler as well as the final partial AAC frame on shutdown.
    convertAudio(nullptr,0);writeAudioFrames(true);
    avcodec_send_frame(audio, nullptr); receive(audio, false);
  } }
  ~Encoder() { releaseVideo(); av_frame_free(&sound); avcodec_free_context(&audio); if (scale) sws_freeContext(scale); swr_free(&resample); if(audioFifo)av_audio_fifo_free(audioFifo); }
};

struct SavedClip { int64_t start = 0, end = 0, maxVideoGap = 0; bool audio = false; };
inline SavedClip saveMp4(const std::string &file, const std::vector<Encoded> &packets, const Parameters &parameters) {
  if (packets.empty()) throw std::runtime_error("Recording buffer is empty");
  AVFormatContext *out = nullptr;
  checked(avformat_alloc_output_context2(&out, nullptr, "mp4", file.c_str()), "MP4 context");
  SavedClip result; result.start = packets.front()->at; result.end = packets.back()->at;
  try {
    AVStream *video = avformat_new_stream(out, nullptr), *audio = nullptr;
    if (!video) throw std::bad_alloc();
    checked(avcodec_parameters_copy(video->codecpar, parameters.video), "MP4 video parameters"); video->time_base = {1,90000};
    const bool hasAudio = parameters.audio->codec_id != AV_CODEC_ID_NONE && std::any_of(packets.begin(), packets.end(), [](auto &p) { return !p->video; });
    if (hasAudio) { audio = avformat_new_stream(out, nullptr); if (!audio) throw std::bad_alloc(); checked(avcodec_parameters_copy(audio->codecpar, parameters.audio), "MP4 audio parameters"); audio->time_base = {1,48000}; result.audio = true; }
    checked(avio_open(&out->pb, file.c_str(), AVIO_FLAG_WRITE), "Open MP4");
    AVDictionary *options = nullptr; av_dict_set(&options, "movflags", "+faststart", 0);
    const int header = avformat_write_header(out, &options); av_dict_free(&options); checked(header, "MP4 header");
    int64_t lastVideo = AV_NOPTS_VALUE, lastAudio = AV_NOPTS_VALUE, priorVideoAt = AV_NOPTS_VALUE;
    for (const auto &packet : packets) {
      if(packet->video) {if(priorVideoAt!=AV_NOPTS_VALUE)result.maxVideoGap=std::max(result.maxVideoGap,packet->at-priorVideoAt);priorVideoAt=packet->at;}
      AVStream *stream = packet->video ? video : audio; if (!stream) continue;
      AVPacket *copy = av_packet_clone(packet->data); if (!copy) throw std::bad_alloc();
      const int64_t base = av_rescale_q(result.start, AVRational{1,1000}, packet->base);
      // Original packet timestamps are session-relative, whereas at is a
      // monotonic capture timestamp. Infer their shared session origin.
      const int64_t origin = packet->at - av_rescale_q(packet->data->pts, packet->base, AVRational{1,1000});
      const int64_t offset = base - av_rescale_q(origin, AVRational{1,1000}, packet->base);
      copy->pts -= offset; copy->dts -= offset;
      av_packet_rescale_ts(copy, packet->base, stream->time_base); copy->stream_index = stream->index; copy->pos = -1;
      auto &last = packet->video ? lastVideo : lastAudio;
      if (last != AV_NOPTS_VALUE && copy->dts <= last) { const int64_t delta = last + 1 - copy->dts; copy->dts += delta; copy->pts += delta; }
      last = copy->dts;
      const int code = av_interleaved_write_frame(out, copy); av_packet_free(&copy); checked(code, "MP4 packet");
    }
    checked(av_write_trailer(out), "MP4 trailer"); avio_closep(&out->pb); avformat_free_context(out); out = nullptr;
    if (std::filesystem::file_size(file) < 256) throw std::runtime_error("Final MP4 is empty");
    return result;
  } catch (...) { if (out) { if (out->pb) avio_closep(&out->pb); avformat_free_context(out); } throw; }
}
