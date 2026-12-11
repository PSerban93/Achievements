"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const { spawnSync } = require("child_process");
const project = path.resolve(__dirname, ".."), sourceInfo = require("./linux-recorder-sources.json");
const output = path.join(project, "utils/vendor/linux-recorder");
const hash = data => crypto.createHash("sha256").update(data).digest("hex");
function sourceFingerprint() {
  return hash(Buffer.concat([Buffer.from(JSON.stringify(sourceInfo)),fs.readFileSync(__filename),fs.readFileSync(path.join(__dirname,"linux-recorder-container.js")), ...["CMakeLists.txt", "src/main.cpp", "src/media.hpp", "src/capture.hpp", "src/audio-timeline.hpp", "src/frame-pool.hpp", "src/frame-pacer.hpp", "src/encoder-devices.hpp", "src/cuda-devices.hpp", "src/portal.hpp"].map(file => fs.readFileSync(path.join(project,"native/achievement-recorder-linux",file)))]));
}
function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { cwd: project, stdio: "inherit", timeout: 15 * 60_000, ...options });
  if (result.error || result.status !== 0) throw new Error(`Linux recorder build failed: ${cmd}: ${result.error?.message || result.status}`);
}
function verify(directory = output, { fingerprint = true } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(directory,"runtime.json"),"utf8"));
  if (manifest.platform !== "linux" || manifest.arch !== "x64" || manifest.protocol !== 1 || fingerprint && manifest.sourceFingerprint !== sourceFingerprint()) throw Error("Linux recorder runtime must be rebuilt for these sources");
  for (const [file, expected] of Object.entries(manifest.files)) {
    if (file.includes("..") || path.isAbsolute(file) || hash(fs.readFileSync(path.join(directory,file))) !== expected) throw Error(`Linux recorder integrity check failed: ${file}`);
  }
  const executable = path.join(directory,"achievements-recorder-linux"), bytes = fs.readFileSync(executable);
  if (!bytes.subarray(0,4).equals(Buffer.from([127,69,76,70])) || bytes[4] !== 2) throw Error("Linux recorder is not an ELF64 binary");
  if (process.platform === "linux") {
    fs.accessSync(executable, fs.constants.X_OK);
    const result = spawnSync(executable,["--probe"],{encoding:"utf8",timeout:10000,env:require("../utils/linux-recorder-environment").environment(executable)});
    if (result.error || result.status !== 0) throw Error("Linux recorder cannot load its bundled libraries: " + (result.error?.message || result.stderr));
    const value = result.stdout.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)).find(row=>row.type==="capabilities");
    if (!value?.softwareEncoder || !value.pngEncoder) throw Error("Linux recorder software H.264 or PNG encoder is missing");
  }
  return executable;
}
async function prepare() {
  if (process.platform !== "linux" || process.arch !== "x64") throw Error("Build the Linux x64 recorder on Linux x64");
  try { const file = verify(); console.log("Linux recorder runtime verified."); return file; } catch {}
  if (require("./linux-recorder-container").prepareInContainer(project)) return verify();
  require("./linux-recorder-dependencies").ensureLinuxRecorderDependencies();
  const cache = path.join(project,process.env.ACHIEVEMENTS_LINUX_RECORDER_CONTAINER_CACHE === "1" ? "dist/.cache/linux-recorder-container" : "dist/.cache/linux-recorder"), prefix = path.join(cache,"media"), nativeBuild = path.join(cache,"helper");
  fs.mkdirSync(cache,{recursive:true}); fs.mkdirSync(prefix,{recursive:true});
  const env = { ...process.env, PKG_CONFIG_PATH: [path.join(prefix,"lib/pkgconfig"), process.env.PKG_CONFIG_PATH].filter(Boolean).join(":"),
    LD_LIBRARY_PATH: [path.join(prefix,"lib"), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") };
  const jobs = String(Math.max(1,Math.min(4,os.availableParallelism?.() || os.cpus().length)));
  for (const source of sourceInfo.sources) {
    const archive = path.join(cache,source.name + ".tar.gz");
    if (!fs.existsSync(archive) || hash(fs.readFileSync(archive)) !== source.sha256) {
      const download=archive+".download";
      run("curl",["--fail","--location","--retry","3","--retry-all-errors","--connect-timeout","20","--max-time","180","--output",download,source.url]);
      if(fs.statSync(download).size>150*1024*1024)throw Error(`Unexpected source archive size: ${source.name}`);
      const bytes = fs.readFileSync(download);
      if (hash(bytes) !== source.sha256) throw Error(`Source checksum mismatch: ${source.name}`);
      fs.writeFileSync(archive,bytes);
      fs.unlinkSync(download);
    }
    if (!fs.existsSync(path.join(cache,source.directory))) run("tar",["-xf",archive,"-C",cache]);
  }
  const dir = name => path.join(cache,sourceInfo.sources.find(row=>row.name===name).directory);
  const config = ["--prefix="+prefix,"--libdir="+path.join(prefix,"lib"),"--enable-shared","--disable-static","--enable-pic","--disable-programs","--disable-doc","--disable-network","--disable-autodetect","--disable-everything",
    "--enable-avcodec","--enable-avformat","--enable-avutil","--enable-swscale","--enable-swresample","--enable-libopenh264","--enable-zlib","--enable-vaapi","--enable-ffnvcodec","--enable-nvenc",
    "--enable-encoder=libopenh264,h264_vaapi,h264_nvenc,aac,png","--enable-muxer=mp4","--enable-protocol=file","--enable-parser=h264,aac",
    "--extra-cflags=-I"+path.join(prefix,"include"),"--extra-ldflags=-L"+path.join(prefix,"lib")];
  const mediaFingerprint=hash(Buffer.from(JSON.stringify({sourceInfo,config}))),mediaStamp=path.join(prefix,".sources");
  if (!fs.existsSync(mediaStamp) || fs.readFileSync(mediaStamp,"utf8")!==mediaFingerprint) {
  run("make",["-j"+jobs,"BUILDTYPE=Release","PREFIX="+prefix,"install-shared"],{cwd:dir("openh264"),env});
  run("make",["PREFIX="+prefix,"install"],{cwd:dir("nv-codec-headers"),env});
  run("./configure",config,{cwd:dir("ffmpeg"),env}); run("make",["-j"+jobs],{cwd:dir("ffmpeg"),env}); run("make",["install"],{cwd:dir("ffmpeg"),env});
  fs.writeFileSync(mediaStamp,mediaFingerprint);
  }
  run("cmake",["-S",path.join(project,"native/achievement-recorder-linux"),"-B",nativeBuild,"-DCMAKE_BUILD_TYPE=Release"],{env});
  run("cmake",["--build",nativeBuild,"--parallel",jobs],{env});
  // Stage a complete runtime before replacing the previous developer bundle.
  const stage = output + ".staging";
  fs.rmSync(stage,{recursive:true,force:true}); fs.mkdirSync(path.join(stage,"lib"),{recursive:true}); fs.mkdirSync(path.join(stage,"licenses"),{recursive:true});
  const binary = path.join(nativeBuild,"achievements-recorder-linux");
  fs.copyFileSync(binary,path.join(stage,"achievements-recorder-linux")); fs.chmodSync(path.join(stage,"achievements-recorder-linux"),0o755);
  const pending = [binary], copied = new Set(), systemFiles = [];
  const dependencies = () => { while (pending.length) {
    const file = pending.shift(), result = spawnSync("ldd",[file],{env,encoding:"utf8",timeout:10000});
    if (result.status !== 0 || /not found/.test(result.stdout)) throw Error("Unresolved Linux recorder runtime dependency: " + result.stdout);
    for (const line of result.stdout.split("\n")) {
      const match = /^\s*(\S+)\s+=>\s+(\/\S+)/.exec(line); if (!match) continue;
      const [,name,resolved] = match;
      // Drivers and the C runtime come from the host. Do not replace its libc
      // or GPU stack. Media/desktop client libraries are bundled transitively.
      if (/^(?:libc\.so|libm\.so|libpthread\.so|libdl\.so|librt\.so|libresolv\.so|libnss_|libcuda\.so|libnvidia-)/.test(name) || copied.has(name)) continue;
      const destination=path.join(stage,"lib",/^lib(?:va(?:-[a-z0-9]+)?|drm(?:_[a-z0-9]+)?|stdc\+\+|gcc_s)\.so/.test(name)?"gpu-fallback":"",name);
      fs.mkdirSync(path.dirname(destination),{recursive:true});
      copied.add(name); fs.copyFileSync(fs.realpathSync(resolved),destination); pending.push(resolved);
      if (!resolved.startsWith(prefix + path.sep)) systemFiles.push({name,file:resolved});
    }
  } }; dependencies();
  for (const [from,to] of [[path.join(dir("ffmpeg"),"COPYING.LGPLv2.1"),"FFmpeg-LGPL-2.1.txt"],[path.join(dir("openh264"),"LICENSE"),"OpenH264-LICENSE.txt"],[path.join(dir("nv-codec-headers"),"README"),"nv-codec-headers-README.txt"]]) if (fs.existsSync(from)) fs.copyFileSync(from,path.join(stage,"licenses",to));
  // Client PipeWire modules must match the bundled client library, not an
  // absolute plugin directory from the build distribution.
  const pwLib = systemFiles.find(row=>/^libpipewire-0\.3\.so/.test(row.name));
  if (!pwLib) throw Error("PipeWire client library was not resolved");
  const libRoot = path.dirname(pwLib.file);
  const plugins = [
    [path.join(libRoot,"pipewire-0.3/libpipewire-module-protocol-native.so"),"lib/pipewire-0.3/libpipewire-module-protocol-native.so"],
    [path.join(libRoot,"pipewire-0.3/libpipewire-module-client-node.so"),"lib/pipewire-0.3/libpipewire-module-client-node.so"],
    ...["client-device","adapter","metadata","session-manager"].map(name=>[path.join(libRoot,`pipewire-0.3/libpipewire-module-${name}.so`),`lib/pipewire-0.3/libpipewire-module-${name}.so`]),
    [path.join(libRoot,"spa-0.2/support/libspa-support.so"),"lib/spa-0.2/support/libspa-support.so"],
    [path.join(libRoot,"spa-0.2/audioconvert/libspa-audioconvert.so"),"lib/spa-0.2/audioconvert/libspa-audioconvert.so"],
  ];
  for (const [from,to] of plugins) { fs.mkdirSync(path.dirname(path.join(stage,to)),{recursive:true}); fs.copyFileSync(from,path.join(stage,to)); systemFiles.push({name:path.basename(from),file:from}); pending.push(from); }
  dependencies();
  fs.mkdirSync(path.join(stage,"share/pipewire"),{recursive:true});
  fs.writeFileSync(path.join(stage,"share/pipewire/client.conf"),`context.spa-libs = { support.* = support/libspa-support audio.convert.* = audioconvert/libspa-audioconvert }\ncontext.modules = [ { name = libpipewire-module-protocol-native } { name = libpipewire-module-client-node } { name = libpipewire-module-client-device } { name = libpipewire-module-adapter } { name = libpipewire-module-metadata } { name = libpipewire-module-session-manager } ]\n`);
  const packages = new Map();
  for (const entry of systemFiles) {
    let query = spawnSync("dpkg-query",["-S",entry.file],{encoding:"utf8"});
    let pkg = query.status === 0 ? query.stdout.split(": ")[0] : "";
    if (!pkg && entry.file.startsWith("/lib/")) { query = spawnSync("dpkg-query",["-S","/usr"+entry.file],{encoding:"utf8"}); if(query.status===0)pkg=query.stdout.split(": ")[0]; }
    if (pkg) {
      const name = pkg.split(":")[0];
      const notice = path.join("/usr/share/doc",name,"copyright");
      if (!fs.existsSync(notice)) throw Error(`Missing distribution license notice for ${pkg}`);
      fs.copyFileSync(notice,path.join(stage,"licenses",name+"-copyright.txt"));
      packages.set(pkg,spawnSync("dpkg-query",["-W","-f=${Package} ${Version} ${Source}",pkg],{encoding:"utf8"}).stdout);
    } else {
      const rpm = spawnSync("rpm",["-qf","--qf","%{NAME} %{VERSION}-%{RELEASE} %{SOURCERPM}",entry.file],{encoding:"utf8"});
      if (rpm.status !== 0) throw Error(`Cannot document the source package for ${entry.file}`);
      const name = rpm.stdout.split(" ")[0]; packages.set(name,rpm.stdout);
      const list = spawnSync("rpm",["-ql",name],{encoding:"utf8"});
      const notices = list.stdout.split("\n").filter(file=>/^\/usr\/share\/(licenses|doc)\//.test(file) && /(?:license|copying|copyright)/i.test(path.basename(file)) && fs.existsSync(file) && fs.statSync(file).isFile());
      if (!notices.length) throw Error(`Missing distribution license notice for ${name}`);
      for(const file of notices)fs.copyFileSync(file,path.join(stage,"licenses",name+"-"+path.basename(file)));
    }
  }
  fs.writeFileSync(path.join(stage,"BUILD.json"),JSON.stringify({sources:sourceInfo.sources,ffmpegConfigure:config,systemPackages:[...packages.values()].sort(),builtOn:process.platform},null,2));
  const files = {};
  const inventory = dir => { for (const row of fs.readdirSync(dir,{withFileTypes:true})) { const file=path.join(dir,row.name); if(row.isDirectory())inventory(file); else files[path.relative(stage,file).split(path.sep).join("/")]=hash(fs.readFileSync(file)); } }; inventory(stage);
  fs.writeFileSync(path.join(stage,"runtime.json"),JSON.stringify({platform:"linux",arch:"x64",protocol:1,sourceFingerprint:sourceFingerprint(),files},null,2));
  // All resolved helper libraries use the adjacent bundle, including indirect
  // dependencies. patchelf is a build prerequisite, never needed by users.
  for (const name of Object.keys(files).filter(name=>name==="achievements-recorder-linux" || name.startsWith("lib/"))) {
    const file=path.join(stage,name),relative=path.relative(path.dirname(file),path.join(stage,"lib")).split(path.sep).join("/");
    run("patchelf",["--set-rpath",relative?"$ORIGIN/"+relative:"$ORIGIN",file]);
  }
  // Patching changes hashes; seal the final bytes, not the pre-patch artifacts.
  for (const name of Object.keys(files)) files[name]=hash(fs.readFileSync(path.join(stage,name)));
  fs.writeFileSync(path.join(stage,"runtime.json"),JSON.stringify({platform:"linux",arch:"x64",protocol:1,sourceFingerprint:sourceFingerprint(),files},null,2));
  verify(stage);
  fs.rmSync(output,{recursive:true,force:true}); fs.renameSync(stage,output);
  return verify();
}
if (require.main === module) prepare().catch(error=>{console.error(error.message);process.exitCode=error.exitCode||1;});
module.exports = { prepare, verify, sourceFingerprint, output };
