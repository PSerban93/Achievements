#pragma once
#include <array>
#include <atomic>
#include <cstdint>
#include <cstddef>
#include <memory>
#include <vector>

// The producer owns the pool. Published frames are immutable until all readers
// release them; PipeWire buffers themselves are never retained after requeue.
class FramePool {
  std::array<std::shared_ptr<std::vector<uint8_t>>,3> buffers;
public:
  std::atomic<uint64_t> allocations{0}, busy{0};
  std::shared_ptr<std::vector<uint8_t>> acquire(size_t bytes) {
    for(auto &buffer:buffers) {
      if(!buffer)buffer=std::make_shared<std::vector<uint8_t>>();
      if(buffer.use_count()!=1)continue;
      if(buffer->capacity()<bytes)allocations++;
      buffer->resize(bytes);return buffer;
    }
    busy++;return {};
  }
};
