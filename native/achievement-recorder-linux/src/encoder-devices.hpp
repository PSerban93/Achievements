#pragma once
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

namespace recorder_gpu {
struct Device {
  std::string renderNode,vendor="unknown",driver,pci,name;
  int cudaOrdinal=-1;
};
struct Choice {std::string encoder,device;Device gpu;};
inline std::string read(const std::filesystem::path &file) {
  std::ifstream input(file);std::string value;std::getline(input,value);
  while (!value.empty() && std::isspace(static_cast<unsigned char>(value.back()))) {
    value.pop_back();
  }
  return value;
}
inline std::string pciId(const std::string &value) {
  unsigned domain,bus,device,function;char extra;
  if(std::sscanf(value.c_str(),"%x:%x:%x.%x%c",&domain,&bus,&device,&function,&extra)!=4 || domain>65535 || bus>255 || device>31 || function>7)return "";
  char normalized[32];std::snprintf(normalized,sizeof(normalized),"%04x:%02x:%02x.%x",domain,bus,device,function);return normalized;
}
inline std::vector<Device> drmDevices(const std::filesystem::path &nodes="/dev/dri",const std::filesystem::path &sys="/sys/class/drm") {
  std::vector<Device> devices;std::error_code error;
  for(std::filesystem::directory_iterator it(nodes,error),end;!error&&it!=end;it.increment(error)) {
    const auto name=it->path().filename().string();
    if(name.size()<=7 || name.rfind("renderD",0)!=0 || name.find_first_not_of("0123456789",7)!=std::string::npos)continue;
    Device gpu;gpu.renderNode=it->path().string();const auto root=sys/name/"device";
    auto vendor=read(root/"vendor");std::transform(vendor.begin(),vendor.end(),vendor.begin(),[](unsigned char c){return std::tolower(c);});
    gpu.vendor=vendor=="0x8086"?"intel":vendor=="0x1002"?"amd":vendor=="0x10de"?"nvidia":"unknown";
    const auto driver=std::filesystem::read_symlink(root/"driver",error);if(!error)gpu.driver=driver.filename().string();error.clear();
    const auto device=std::filesystem::canonical(root,error);if(!error)gpu.pci=pciId(device.filename().string());error.clear();
    if(gpu.pci.empty()) {
      std::ifstream event(root/"uevent");std::string line;
      while(std::getline(event,line))if(line.rfind("PCI_SLOT_NAME=",0)==0){gpu.pci=pciId(line.substr(14));break;}
    }
    const auto id=read(root/"device");if(!id.empty())gpu.name=gpu.vendor+" PCI "+id;
    devices.push_back(std::move(gpu));if(devices.size()==16)break;
  }
  std::sort(devices.begin(),devices.end(),[](const auto &a,const auto &b){return a.renderNode<b.renderNode;});return devices;
}
inline std::vector<Choice> choices(const std::vector<Device> &drm,const std::vector<Device> &cuda) {
  std::vector<Choice> result;
  // Prefer the native VAAPI path on Intel/AMD, then native NVENC. This is a
  // deterministic compatibility order, not an unmeasured performance ranking.
  for(const auto &gpu:drm)if(gpu.vendor=="intel"||gpu.vendor=="amd")result.push_back({"h264_vaapi",gpu.renderNode,gpu});
  for(auto gpu:cuda) {
    for(const auto &node:drm)if(!gpu.pci.empty()&&gpu.pci==node.pci) {gpu.renderNode=node.renderNode;gpu.driver=node.driver;break;}
    result.push_back({"h264_nvenc","cuda:"+std::to_string(gpu.cudaOrdinal),gpu});
  }
  // Keep automatic NVENC when enumeration is unavailable, without attributing
  // its chosen device to an arbitrary NVIDIA DRM node.
  if(cuda.empty()){Device gpu;gpu.vendor="nvidia";result.push_back({"h264_nvenc","automatic",gpu});}
  for(const auto &gpu:drm)if(gpu.vendor!="intel"&&gpu.vendor!="amd")result.push_back({"h264_vaapi",gpu.renderNode,gpu});
  result.push_back({"h264_vaapi","",{}});
  Device cpu;cpu.vendor="cpu";result.push_back({"libopenh264","",cpu});return result;
}
}
