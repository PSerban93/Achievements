#pragma once
#include <ffnvcodec/dynlink_loader.h>
#include "encoder-devices.hpp"

namespace recorder_gpu {
inline std::vector<Device> cudaDevices(std::string &diagnostic) {
  // Enumeration creates no CUDA context or NVENC session. The same driver API
  // ordinal is passed explicitly to FFmpeg's gpu option; DRM numbering is not
  // assumed to match CUDA numbering (including CUDA_VISIBLE_DEVICES changes).
  struct Functions {CudaFunctions *value=nullptr;~Functions(){cuda_free_functions(&value);}} api;
  if(cuda_load_functions(&api.value,nullptr)<0){diagnostic="CUDA driver API could not be loaded";return {};}
  int count=0;auto &cuda=*api.value;
  if(cuda.cuInit(0)!=CUDA_SUCCESS || cuda.cuDeviceGetCount(&count)!=CUDA_SUCCESS) {diagnostic="CUDA device enumeration failed";return {};}
  std::vector<Device> devices;
  for(int ordinal=0;ordinal<std::min(count,16);ordinal++) {
    CUdevice device;if(cuda.cuDeviceGet(&device,ordinal)!=CUDA_SUCCESS)continue;
    Device gpu;gpu.vendor="nvidia";gpu.cudaOrdinal=ordinal;
    char name[256]{},pci[32]{};
    if(cuda.cuDeviceGetName(name,sizeof(name),device)==CUDA_SUCCESS){name[sizeof(name)-1]=0;gpu.name=name;}
    if(cuda.cuDeviceGetPCIBusId(pci,sizeof(pci),device)==CUDA_SUCCESS){pci[sizeof(pci)-1]=0;gpu.pci=pciId(pci);}
    devices.push_back(std::move(gpu));
  }
  if(devices.empty())diagnostic="No CUDA device identity was available";
  return devices;
}
}
