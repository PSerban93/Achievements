"use strict";

// Read-only metadata extraction; no progress/cache/config writes or Electron API.
const { parentPort, workerData } = require("worker_threads");
require("./psn-achievement-groups").loadSource(workerData.config, workerData.schema)
  .then(data => parentPort.postMessage({ data }))
  .catch(error => parentPort.postMessage({ error: error?.message || String(error) }));
