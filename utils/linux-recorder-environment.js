"use strict";
const fs = require("fs"), path = require("path").posix, { spawnSync } = require("child_process");

// VA/DRM loader libraries must match the installed graphics driver. They are
// staged separately as a fallback, never placed ahead of the host GPU stack.
function environment(binary, { io = fs, run = spawnSync, inherited = process.env } = {}) {
  const root = path.dirname(binary), env = { ...inherited };
  delete env.LD_PRELOAD;
  const fallback = path.join(root, "lib/gpu-fallback");
  let gpuFiles = [];
  try { gpuFiles = io.readdirSync(fallback).filter(name => /^lib(?:va(?:-[a-z0-9]+)?|drm(?:_[a-z0-9]+)?|stdc\+\+|gcc_s)\.so(?:\.\d+)*$/.test(name)); } catch {}
  const host = new Map();
  if (gpuFiles.length) {
    const probeEnv = { ...inherited }; delete probeEnv.LD_PRELOAD; delete probeEnv.LD_LIBRARY_PATH;
    for (const file of ["/sbin/ldconfig", "/usr/sbin/ldconfig"]) {
      const result = run(file, ["-p"], { encoding: "utf8", env: probeEnv, timeout: 1500, maxBuffer: 2 * 1024 * 1024, shell: false });
      if (result.error || result.status !== 0) continue;
      for (const line of String(result.stdout).split("\n")) {
        const match = /^\s*(\S+)\s+\([^)]*x86-64[^)]*\)\s+=>\s+(\/[^\r\n]+)/.exec(line);
        if (match && !host.has(match[1])) { try { if (io.statSync(match[2]).isFile()) host.set(match[1], match[2]); } catch {} }
      }
      break;
    }
  }
  let useFallback = gpuFiles.length > 0 && gpuFiles.some(name => !host.has(name));
  // A host graphics driver can require a newer C++ runtime than the build
  // container's. Prefer that host runtime, but retain the bundled one on older
  // systems whose exported GLIBCXX versions cannot satisfy the helper.
  if (!useFallback && gpuFiles.includes("libstdc++.so.6")) {
    const version = file => {
      const values = [...io.readFileSync(file).toString("latin1").matchAll(/GLIBCXX_3\.4(?:\.(\d+))?\x00/g)].map(match => Number(match[1] || 0));
      if (!values.length) throw Error("C++ runtime version unavailable");
      return Math.max(...values);
    };
    try { useFallback = version(host.get("libstdc++.so.6")) < version(path.join(fallback, "libstdc++.so.6")); }
    catch { useFallback = true; }
  }
  env.LD_LIBRARY_PATH = [path.join(root, "lib"), ...(useFallback ? [fallback] : [])].join(":");
  env.ACHIEVEMENTS_RECORDER_GPU_LIBRARIES = gpuFiles.length ? useFallback ? "bundled-fallback" : "host" : "legacy-bundle";
  if (!env.LIBVA_DRIVERS_PATH) {
    const candidates = [...new Set([...host.values()].map(file => path.join(path.dirname(file), "dri")).concat(
      ["/usr/lib64/dri", "/usr/lib/x86_64-linux-gnu/dri", "/usr/lib/dri"]))];
    const drivers = candidates.filter(directory => { try { return io.readdirSync(directory).some(name => /_drv_video\.so$/.test(name)); } catch { return false; } });
    if (drivers.length) env.LIBVA_DRIVERS_PATH = drivers.join(":");
  }
  env.PIPEWIRE_MODULE_DIR = path.join(root, "lib/pipewire-0.3");
  env.SPA_PLUGIN_DIR = path.join(root, "lib/spa-0.2");
  env.PIPEWIRE_CONFIG_DIR = path.join(root, "share/pipewire");
  return env;
}
module.exports = { environment };
