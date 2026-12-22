"use strict";
const fs = require("fs"), path = require("path");
const { watchGenerationProcess } = require("./generation-process-timeout");
const IDENTIFICATION_MS = 180000, SCHEMA_MS = 600000;
function normalizeAppId(value) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,20}$/.test(text)) return "";
  const number = BigInt(text);
  return number > 0n && number <= 4294967295n ? String(number) : "";
}
function watchSchemaParseProcess(child, runtime, appids, options = {}) {
  const ids = [...new Set(appids.map(normalizeAppId).filter(Boolean))];
  const identifyMs = options.identificationTimeoutMs || IDENTIFICATION_MS, schemaMs = options.schemaTimeoutMs || SCHEMA_MS;
  const deadline = watchGenerationProcess(child, identifyMs, { signal: options.signal });
  const initial = new Map(), inspected = new Map(), identities = new Map(), completed = new Set();
  let active = "", stage = "identifying", closed = false;
  const files = id => ["output", "_OUTPUT"].flatMap(root => [
    path.join(runtime, root, id, "info", "product_info.json"),
    path.join(runtime, root, id, "steam_misc", "app_info", "app_product_info.json"),
    path.join(runtime, root, id, "steam_settings", "steam_appid.txt")]);
  const stamp = file => { try { const s = fs.statSync(file); return s.isFile() ? `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}` : ""; } catch { return ""; } };
  for (const id of ids) for (const file of files(id)) initial.set(file, stamp(file));
  function phase(nextId, nextStage) {
    if (active === nextId && stage === nextStage) return;
    active = nextId; stage = nextStage;
    deadline.restart(stage === "schema" ? schemaMs : identifyMs);
    const remaining = ids.filter(id => !completed.has(id));
    try { options.onPhase?.({ appid: active || (remaining.length === 1 ? remaining[0] : ""), stage, timeoutMs: stage === "schema" ? schemaMs : identifyMs }); } catch {}
  }
  function poll() {
    if (closed || deadline.error) return;
    for (const id of ids) for (const file of files(id)) {
      const signature = stamp(file);
      if (!signature || signature === initial.get(file) || inspected.get(file) === signature) continue;
      inspected.set(file, signature);
      try {
        if (fs.statSync(file).size > 4 * 1024 * 1024) continue;
        if (path.basename(file) === "steam_appid.txt") {
          if (normalizeAppId(fs.readFileSync(file, "utf8")) === id) completed.add(id);
        } else {
          const value = JSON.parse(fs.readFileSync(file, "utf8"));
          if (typeof value?.common?.name === "string" && value.common.name.trim() &&
              (!value.appid || normalizeAppId(value.appid) === id)) identities.set(id, fs.statSync(file).mtimeMs);
        }
      } catch { inspected.delete(file); } // A writer may still be publishing this file.
    }
    // The generator may use a set and process AppIDs in a different order.
    // Fresh files establish the active game; command-line position does not.
    const latest = [...identities].filter(([id]) => !completed.has(id)).sort((a, b) => b[1] - a[1])[0];
    if (latest) phase(latest[0], "schema");
    else if (active && completed.has(active)) phase("", completed.size === ids.length ? "finalizing" : "identifying");
  }
  const timer = setInterval(poll, options.pollIntervalMs || 250); timer.unref?.();
  const clear = () => { if (closed) return; closed = true; clearInterval(timer); deadline.clear(); child.removeListener("close", clear); child.removeListener("error", clear); };
  child.once("close", clear); child.once("error", clear);
  return { touch: poll, clear, get error() { return deadline.error; } };
}
module.exports = { normalizeAppId, watchSchemaParseProcess, IDENTIFICATION_MS, SCHEMA_MS };
