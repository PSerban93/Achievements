"use strict";

// Utility process only. Import no application state, preferences or loggers.
const port = process.parentPort;
if (!port) throw new Error("X11 input worker requires an Electron utility process");
const { createVerifier } = require("./linux-overlay-x11");
let activeId;
const verifier = createVerifier({ stage: stage => port.postMessage({ type: "stage", id: activeId, stage }) });
process.once("exit", () => verifier.dispose());
port.on("message", ({ data }) => {
  if (data?.type !== "verify") return;
  activeId = data.id;
  try { port.postMessage({ type: "result", id: activeId, result: verifier.verify(data.request) }); }
  catch (error) { port.postMessage({ type: "result", id: activeId, error: error.message }); }
});
port.postMessage({ type: "ready" });
