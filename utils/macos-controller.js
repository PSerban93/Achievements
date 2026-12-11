"use strict";
const { spawn } = require("child_process");
const readline = require("readline");
const { helperPath } = require("./macos-native");

function createMacController({ logger = {}, spawnProcess = spawn, resolveHelper = () => helperPath("achievements-controller-macos"), now = Date.now } = {}) {
  const binary = resolveHelper();
  if (!binary) throw Error("macOS controller helper is missing; run npm run prepare:mac on this Mac");
  let child = null, reader = null, states = [], updated = 0, retryAt = 0, disposed = false;
  function start() {
    if (disposed || child || now() < retryAt) return;
    const processChild = spawnProcess(binary, [], { stdio: ["pipe", "pipe", "pipe"] });
    child = processChild;
    reader = readline.createInterface({ input: processChild.stdout });
    reader.on("line", line => {
      if (child !== processChild || line.length > 65536) return;
      try {
        const message = JSON.parse(line);
        if (message.type !== "controllers" || !Array.isArray(message.states)) return;
        states = message.states.slice(0, 4).filter(state => state && typeof state.deviceKey === "string" &&
          ["buttons", "systemButtons", "leftStickX", "leftStickY", "rightStickX", "rightStickY", "leftTrigger", "rightTrigger", "packetNumber"].every(key => Number.isFinite(state[key])));
        updated = now();
      } catch (error) { logger.warn?.("controller:macos:protocol", { error: error.message }); }
    });
    let stderr = "";
    processChild.stderr.on("data", bytes => { stderr = (stderr + bytes).slice(-2000); });
    processChild.on("error", error => logger.warn?.("controller:macos:error", { error: error.message }));
    processChild.once("close", (code, signal) => {
      if (child !== processChild) return;
      child = null; reader?.close(); reader = null; states = []; updated = 0; retryAt = now() + 5000;
      if (!disposed) logger.warn?.("controller:macos:closed", { code, signal, error: stderr });
    });
    logger.info?.("controller:macos:started", { pid: processChild.pid });
  }
  start();
  return { type: "gamecontroller", dllName: "GameController.framework", backgroundInputCapable: true,
    poll() { start(); return now() - updated < 750 ? states : []; },
    shutdown() { disposed = true; states = []; reader?.close(); reader = null; const running = child; child = null;
      if (running) { try { running.stdin.end(); running.kill("SIGTERM"); } catch {} } },
  };
}
module.exports = { createMacController };
