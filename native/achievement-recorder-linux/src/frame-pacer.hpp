#pragma once
#include <algorithm>
#include <cstdint>
#include <chrono>

inline int64_t clockUs() {return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();}
struct PhaseCost {
  int64_t total=0,maximum=0,count=0;
  void add(int64_t us){total+=us;maximum=std::max(maximum,us);count++;}
  int64_t average() const{return count?total/count:0;}
  void clear(){total=maximum=count=0;}
};

// Absolute fractional deadlines avoid both 60 -> 62.5 FPS rounding and a busy
// catch-up loop after a slow frame. Encoding always keeps its real timestamps.
class FramePacer {
  int64_t origin, tick=1;
  int rate;
public:
  uint64_t missed=0;
  FramePacer(int fps,int64_t beganUs):origin(beganUs),rate(fps) {}
  int64_t deadline() const {return origin+tick*1000000/rate;}
  void advance(int64_t nowUs) {
    const int64_t next=std::max(tick+1,(nowUs-origin)*rate/1000000+1);
    missed+=next-tick-1;tick=next;
  }
};
