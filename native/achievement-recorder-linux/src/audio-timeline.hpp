#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstddef>
#include <deque>
#include <limits>
#include <vector>
#include <utility>

namespace recorder_audio {
constexpr int rate = 48000, channels = 2;
inline double durationMs(size_t samples) { return double(samples) * 1000 / (rate * channels); }
inline double pulseStartMs(double now, uint64_t latencyUs, bool negative) {
  // Pulse latency is measured from the read position, including unread data.
  // Monitor samples may be captured before playback (negative latency).
  return now + (negative ? 1 : -1) * double(latencyUs) / 1000;
}
inline double presentationMs(int64_t ptsNs, double now) {
  const double at = double(ptsNs) / 1000000;
  // Reject unset/relative timestamps rather than mixing clock domains.
  return ptsNs > 0 && std::abs(at - now) <= 5000 ? at : std::numeric_limits<double>::quiet_NaN();
}
struct Block { std::vector<float> samples; double start = 0, end = 0; };
class EstimatedClock {
  double next = std::numeric_limits<double>::quiet_NaN();
public:
  double resolve(double start,size_t samples,bool confirmed,bool discontinuity) {
    const double duration=durationMs(samples);
    // Arrival times can bunch up when callbacks are delayed. Preserve the sample
    // clock through bounded jitter; genuine gaps and confirmed device clocks
    // keep their own timestamps. Correction remains limited to 0.5% per block.
    if(!confirmed && !discontinuity && std::isfinite(next) && std::abs(start-next)<=250)
      start=next+std::clamp(start-next,-duration*0.005,duration*0.005);
    next=start+duration;return start;
  }
};
class Queue {
  struct Chunk { std::vector<float> samples; size_t offset = 0; double start = 0; };
  std::deque<Chunk> chunks;
  size_t count = 0;
public:
  size_t size() const { return count; }
  uint64_t clear() { const auto removed = count; chunks.clear(); count = 0; return removed; }
  void alignEnd(double end) {
    if(chunks.empty() || !std::isfinite(end))return;
    const auto &last=chunks.back();
    const double shift=end-(last.start+durationMs(last.samples.size()));
    for(auto &chunk:chunks)chunk.start+=shift;
  }
  uint64_t push(const float *samples, size_t length, double start, bool discontinuity = false) {
    if (!length || length % channels || length > size_t(rate * channels) || !std::isfinite(start)) return 0;
    uint64_t dropped = 0;
    if (!chunks.empty()) {
      const auto &last = chunks.back();
      const double end = last.start + durationMs(last.samples.size());
      if (discontinuity || std::abs(start - end) > 250) dropped += clear();
    }
    Chunk chunk; chunk.start = start; chunk.samples.resize(length);
    if (samples) std::copy(samples, samples + length, chunk.samples.begin());
    chunks.push_back(std::move(chunk)); count += length;
    constexpr size_t capacity = rate * channels * 2;
    while (count > capacity) {
      auto &front = chunks.front();
      const auto remove = std::min(count - capacity, front.samples.size() - front.offset);
      front.offset += remove; count -= remove; dropped += remove;
      if (front.offset == front.samples.size()) chunks.pop_front();
    }
    return dropped;
  }
  Block pop(size_t length) {
    Block result;
    if (!length || length % channels || count < length) return result;
    result.start = chunks.front().start + durationMs(chunks.front().offset);
    result.samples.reserve(length);
    while (result.samples.size() < length) {
      auto &front = chunks.front();
      const auto take = std::min(length - result.samples.size(), front.samples.size() - front.offset);
      result.samples.insert(result.samples.end(), front.samples.begin() + front.offset, front.samples.begin() + front.offset + take);
      front.offset += take; count -= take;
      result.end = front.start + durationMs(front.offset);
      if (front.offset == front.samples.size()) chunks.pop_front();
    }
    return result;
  }
};
inline int compensation(int64_t errorSamples) {
  // At most 0.5% over one second; correction works in both directions.
  return std::abs(errorSamples) <= 24 ? 0 : int(std::clamp<int64_t>(errorSamples, -240, 240));
}
}
