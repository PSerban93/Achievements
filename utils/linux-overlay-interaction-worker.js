"use strict";
// A native fault can terminate this helper, never the main Electron process.
const port = process.parentPort;
if (!port || process.platform !== "linux") throw new Error("Linux overlay worker requires a Linux utility process");
const native = require("./linux-overlay-native").openNative();
let closed = false, timer = null;
const runtime = require("./linux-overlay-interaction-runtime").createRuntime({ native, send: message => {
  if (message.type === "stopped") { clearInterval(timer); timer = null; }
  port.postMessage(message);
} });
function dispose() { if (!closed) { closed = true; clearInterval(timer); runtime.dispose(); } }
function tick() {
  try { runtime.tick(); }
  catch (error) { try { runtime.stop("native-error"); port.postMessage({ type: "fatal", error: error.message }); } finally { dispose(); process.exit(1); } }
}
port.on("message", ({ data }) => {
  if (closed || !data) return;
  try {
    if (data.type === "configure") port.postMessage({ type: "configured", result: native.configure(data.request) });
    if (data.type === "start") { runtime.start(data); if (!timer) timer = setInterval(tick, 25); }
    if (data.type === "activity") runtime.activity(data.token);
    if (data.type === "resize-pointer-start") runtime.startResizePointer(data);
    if (data.type === "resize-pointer-stop") runtime.stopResizePointer(data);
    if (data.type === "stop") runtime.stop(data.reason);
    if (data.type === "dispose") { dispose(); process.exit(0); }
  } catch (error) {
    try { runtime.stop("native-error"); port.postMessage({ type: "fatal", error: error.message }); }
    finally { dispose(); process.exit(1); }
  }
});
port.on("close", () => { dispose(); process.exit(0); });
process.once("exit", dispose);
port.postMessage({ type: "ready" });
