"use strict";
const fs = require("fs"), path = require("path"), { spawn } = require("child_process"), { randomUUID } = require("crypto");
const { AchievementRecorderController } = require("./achievement-recorder");
const { environment } = require("./linux-recorder-environment");

function helperPath({ resourcesPath = process.resourcesPath || "", appDir = __dirname } = {}) {
  const candidates = [path.join(resourcesPath,"linux-recorder/achievements-recorder-linux"),path.join(appDir.replace(/app\.asar(?=[\\/]|$)/,"app.asar.unpacked"),"vendor/linux-recorder/achievements-recorder-linux")];
  return candidates.find(file=>{try{fs.accessSync(file,fs.constants.X_OK);return true;}catch{return false;}}) || "";
}
function linuxTimings(prefs = {}) {
  const duration = Number(prefs.recordDurationSeconds) || 20;
  const seconds = value => Math.max(0,Math.min(60,Number.isFinite(Number(value)) ? Number(value) : duration / 2));
  return { fps: prefs.linuxRecordFps === 60 ? 60 : 30, preMs: seconds(prefs.linuxRecordBeforeSeconds)*1000,
    postMs: seconds(prefs.linuxRecordAfterSeconds)*1000, maxWidth:Number(prefs.linuxRecordMaxWidth)||1920, segmentMs: 1000, hdrToneMapping: false };
}
function argsFor(base, { stateFile, getMonitor = () => null, getPreferences = () => ({}) }) {
  const monitor = getMonitor(), prefs = getPreferences();
  const args = [...base,"--portal-state",stateFile,"--max-width",String([1280,1920,2560,3840].includes(Number(prefs.linuxRecordMaxWidth)) ? Number(prefs.linuxRecordMaxWidth) : 1920)];
  if (monitor?.bounds) for(const [key,value] of Object.entries({x:monitor.bounds.x,y:monitor.bounds.y,width:monitor.bounds.width,height:monitor.bounds.height}))args.push("--monitor-"+key,String(Math.round(value)));
  return args;
}
class LinuxRecorderController extends AchievementRecorderController {
  constructor(options) {
    const stateFile = path.join(options.userDataDir,"capture-portal-token");
    fs.mkdirSync(options.userDataDir,{recursive:true});
    const launch = options.spawnProcess || spawn;
    super({...options,startTimeoutMs:75000,resolveHelper:helperPath,mapHelperArgs:args=>[...argsFor(args,{...options,stateFile}),...(options.captureOnly?["--screenshots-only"]:[])],
      spawnProcess:(file,args,spawnOptions)=>{const child=launch(file,args,{...spawnOptions,env:environment(file)}),kill=child.kill.bind(child);child.kill=signal=>kill(signal||"SIGKILL");return child;}});
    this.screenshots = new Map(); this.captureInfo = null;
    this.captureOnly = options.captureOnly === true;
    this.activeTimings = null;
    this.on("starting",()=>{this.activeTimings={...this.timings};});
    this.validateTrigger = payload => !!payload.configKey && payload.configKey === this.configKey;
    this.on("ready",details=>{this.captureInfo=details;});
    this.on("exit",()=>{for(const request of this.screenshots.values()){clearTimeout(request.timer);request.reject(Error("Linux capture source closed"));try{fs.unlinkSync(request.stage);}catch{}}this.screenshots.clear();this.captureInfo=null;});
  }
  scheduleRestart() { if(this.captureOnly){this.enabled=false;return;}super.scheduleRestart(); }
  needsTimingRestart() {
    return !!this.child && (!this.activeTimings ||
      Object.keys(this.timings).some(key=>this.timings[key]!==this.activeTimings[key]));
  }
  // Before/After support zero independently; the old Windows normalization is
  // retained by the base controller and never changed for a Linux preference.
  updateTimings(timings = {}) {
    const next={...this.timings,...timings}, changed=Object.keys(next).some(key=>next[key]!==this.timings[key]);
    if(changed){const previous=this.timings;this.timings=next;this.restartBlockedError=null;this.emit("timings-changed",{previous,current:next});}return changed;
  }
  handleMessage(message) {
    if (["screenshot-saved","screenshot-failed"].includes(message.type)) {
      const job=this.screenshots.get(message.id);if(!job)return;
      this.screenshots.delete(message.id);clearTimeout(job.timer);
      try {if(message.type!=="screenshot-saved" || path.resolve(message.outputPath||"")!==job.stage)throw Error(message.error||"Invalid screenshot response");fs.renameSync(job.stage,job.output);job.resolve(job.output);}
      catch(error){try{fs.unlinkSync(job.stage);}catch{}job.reject(error);}return;
    }
    super.handleMessage(message);
  }
  screenshot(output) {
    if(!this.ready || !this.child?.stdin?.writable)return Promise.reject(Error("Linux recorder is not ready"));
    const id=randomUUID(),stage=path.resolve(path.dirname(output),`.${path.basename(output)}.${id}.partial.png`);
    fs.closeSync(fs.openSync(stage,"wx"));
    return new Promise((resolve,reject)=>{
      const job={stage,output,resolve,reject,timer:setTimeout(()=>{this.screenshots.delete(id);try{fs.unlinkSync(stage);}catch{}reject(Error("Linux screenshot timed out"));},2500)};
      this.screenshots.set(id,job);
      try{this.child.stdin.write(JSON.stringify({type:"screenshot",id,outputPath:stage})+"\n");}catch(error){clearTimeout(job.timer);this.screenshots.delete(id);try{fs.unlinkSync(stage);}catch{}reject(error);}
    });
  }
}
async function checkRecorder(options) {
  const binary=helperPath(options);if(!binary)return {ok:false,code:"linux-recorder-missing"};
  let testFile="";
  if(options.recordTest){const directory=path.join(options.userDataDir,"cache");fs.mkdirSync(directory,{recursive:true});testFile=path.join(directory,`recording-check-${randomUUID()}.mp4`);fs.closeSync(fs.openSync(testFile,"wx"));}
  if(options.recordTest){
    const directory=path.dirname(testFile);
    for(const name of fs.readdirSync(directory).filter(name=>/^recording-check-[a-f0-9-]+\.mp4$/.test(name))){
      const file=path.join(directory,name);if(file===testFile)continue;
      try{const stat=fs.lstatSync(file);if(stat.isFile()&&Date.now()-stat.mtimeMs>7*24*60*60*1000)fs.unlinkSync(file);}catch{}
    }
  }
  const prefs=options.getPreferences?.() || {}, fps=String(linuxTimings(prefs).fps);
  const args=argsFor(options.recordTest?["--test-output",testFile,"--fps",fps]:["--check","--fps",fps],{...options,getPreferences:()=>prefs,stateFile:path.join(options.userDataDir,"capture-portal-token")});
  return new Promise(resolve=>{
    let done=false,output="",stderr="",child,timer;
    const aborted=()=>{child?.kill("SIGKILL");finish({ok:false,code:"capture-check-cancelled"});};
    const finish=result=>{if(done)return;done=true;clearTimeout(timer);options.signal?.removeEventListener("abort",aborted);if(!result.ok&&testFile){try{fs.unlinkSync(testFile);}catch{}}resolve(result);};
    if(options.signal?.aborted){finish({ok:false,code:"capture-check-cancelled"});return;}
    try{child=(options.spawnProcess||spawn)(binary,args,{env:environment(binary),stdio:["ignore","pipe","pipe"]});}
    catch(error){finish({ok:false,code:error.code||"linux-recorder-unavailable",error:error.message});return;}
    timer=setTimeout(()=>{child.kill("SIGKILL");finish({ok:false,code:"capture-permission-timeout"});},75000);
    child.stdout.on("data",chunk=>{if(done)return;output+=chunk;if(output.length>65536){child.kill("SIGKILL");finish({ok:false,code:"invalid-recorder-response"});}});
    child.stderr.on("data",chunk=>{stderr=(stderr+chunk).slice(-2000);});
    child.on("error",error=>finish({ok:false,code:error.code,error:error.message}));
    options.signal?.addEventListener("abort",aborted,{once:true});if(options.signal?.aborted)aborted();
    child.on("close",(exitCode,signal)=>{if(done)return;try{
      const messages=output.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)),ready=messages.find(row=>row.type==="ready"),error=messages.find(row=>row.type==="fatal"||row.type==="failed"),saved=messages.find(row=>row.type==="saved");
      if(exitCode!==0||signal){
        finish({ok:false,code:error?.errorCode||"linux-recorder-unavailable",exitCode,signal:signal||null,
          error:error?.error||stderr||(signal?`Recorder terminated by ${signal}`:`Recorder exited with code ${exitCode}`)});return;
      }
      let testBytes;
      if(options.recordTest&&saved&&!error){
        if(path.resolve(saved.outputPath||"")!==testFile)throw Error("Recorder returned an unexpected test recording path");
        const stat=fs.lstatSync(testFile);
        if(!stat.isFile()||stat.size<256)throw Error("Test recording file is missing or empty");
        testBytes=stat.size;
      }
      finish(ready&&!error&&(!options.recordTest||saved)?{...ready,ok:true,...(saved?{testFile,testBytes,durationMs:saved.durationMs,audio:saved.audio}:{} )}:{ok:false,code:error?.errorCode||"linux-recorder-unavailable",error:error?.error||stderr});
    }catch(error){finish({ok:false,code:"invalid-recorder-response",error:error.message});}});
  });
}
module.exports={LinuxRecorderController,helperPath,environment,linuxTimings,checkRecorder};
