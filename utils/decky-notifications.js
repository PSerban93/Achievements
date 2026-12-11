"use strict";
const { randomUUID } = require("crypto");

// Delivery only. The desktop application owns unlocks, localization and mute
// rules. A frontend lease is required even while the Quick Access panel is shut.
function createDeckyNotifications({ now = Date.now, log = () => {}, localize = String, icon = () => "", onClick = () => {} } = {}) {
  const jobs = new Map();
  const routes = new Map();
  let frontend = "", until = 0, disposed = false;
  const ready = () => !disposed && !!frontend && until > now();
  function finish(job, reason) {
    if (!jobs.delete(job.id)) return;
    clearTimeout(job.timer); clearTimeout(job.deliveryTimer);
    log("decky:notification:finished", { id: job.id, kind: job.payload.kind, reason });
    job.onFinished?.();
  }
  function heartbeat({ session, active = true } = {}) {
    if (disposed || typeof session !== "string" || !/^[a-zA-Z0-9-]{8,80}$/.test(session)) throw Error("Invalid Decky frontend session");
    if (!active) { if (session === frontend) { frontend = ""; until = 0; } return { ready: false }; }
    if (frontend && frontend !== session && ready()) throw Error("Another Decky frontend is active");
    frontend = session; until = now() + 8000;
    return { ready: true, session };
  }
  function poll({ session } = {}) {
    if (!ready() || session !== frontend) return [];
    const batch = [];
    let bytes = 0;
    for (const job of jobs.values()) {
      if (job.sent || job.expires <= now()) continue;
      const size = Buffer.byteLength(JSON.stringify(job.payload), "utf8") + 1;
      // Keep the whole UTF-8 response below the bridge's 2 MiB line limit.
      // Do not mark an event sent until it actually fits in this batch.
      if (batch.length && bytes + size > 1024 * 1024) break;
      bytes += size;
      job.sent = true; job.session = frontend;
      routes.set(job.id,{data:job.data,session:frontend,expires:now()+120000,clicked:false});
      log("decky:notification:dispatched", { id: job.id, kind: job.payload.kind });
      batch.push(job.payload);
      if (batch.length >= 8) break;
    }
    return batch;
  }
  function acknowledge({ session, id, stage } = {}) {
    if(stage==="clicked"){
      const route=routes.get(id);
      if(!route||route.session!==session||session!==frontend||route.expires<now()){routes.delete(id);return {accepted:false};}
      if(!route.clicked){route.clicked=true;onClick(route.data);}return {accepted:true};
    }
    const job = jobs.get(id);
    if (!job || !job.sent || session !== job.session || session !== frontend) return { accepted: false };
    if (!["submitted", "popup-rendered", "failed"].includes(stage)) throw Error("Invalid notification acknowledgement");
    log("decky:notification:" + stage, { id, kind: job.payload.kind, visibility: stage === "popup-rendered" ? "renderer-reported" : "unconfirmed" });
    if (stage === "popup-rendered" && !job.rendered) {
      job.rendered = true; clearTimeout(job.deliveryTimer);
      job.onRendered?.({ id, at: now(), visibility: "renderer-reported" });
    }
    // Once handed to Steam, don't generate a second notification on an
    // ambiguous acknowledgement. Capture can still use the original event.
    return { accepted: true };
  }
  function show(data, { kind = "achievement", durationMs = 5000, onFinished, onRendered, onUnconfirmed, fallback } = {}) {
    if (!ready()) return false;
    if (jobs.size >= 64) return false;
    for(const [id,route]of routes)if(route.expires<now()||routes.size>256)routes.delete(id);
    const id = randomUUID(), duration = Math.max(1000, Math.min(60000, Number(durationMs) || 5000));
    const text = value => value == null ? "" : String(localize(value)).slice(0, 2000);
    const progress = kind === "progress" ? require("./notification-progress").getProgressValues(data) : null;
    let logo = ""; try { logo = icon(data); } catch {}
    if (typeof logo !== "string" || !/^data:image\/(png|jpeg);base64,/.test(logo) || logo.length > 256 * 1024) logo = "";
    const payload = { id, kind, title: text(data.displayName || data.name || "Achievements"),
      body: kind === "progress" ? [progress.count, progress.ratio === null ? "" : `(${progress.percent})`].filter(Boolean).join(" ") : text(data.description || data.message),
      game: text(data.gameName || data.configName), icon: logo, duration, platinum: data.isPlatinum === true,
      rarity: data.showRarityPercentage === false ? null : Number.isFinite(Number(data.rarityPct)) && data.rarityPct != null ? Number(data.rarityPct) : null,
      eventAt: now() };
    const job = { id, data, payload, expires: now() + 2500, sent: false, rendered: false, onFinished, onRendered };
    jobs.set(id, job);
    job.deliveryTimer = setTimeout(() => {
      if (!jobs.has(id) || job.rendered) return;
      if (!job.sent && fallback) {
        jobs.delete(id); clearTimeout(job.timer);
        log("decky:notification:fallback", { id, reason: "not-submitted" }); fallback();
      } else { log("decky:notification:unconfirmed", { id }); onUnconfirmed?.({ id, at: payload.eventAt }); }
    }, 2500);
    job.timer = setTimeout(() => finish(job, "duration"), duration + 3000);
    job.deliveryTimer.unref?.(); job.timer.unref?.();
    log("decky:notification:queued", { id, kind });
    return true;
  }
  function dispose() { disposed = true; until = 0; frontend = ""; routes.clear(); for (const job of [...jobs.values()]) finish(job, "shutdown"); }
  return { ready, heartbeat, poll, acknowledge, show, dispose };
}
module.exports = { createDeckyNotifications };
