"use strict";
const fs = require("fs"), path = require("path"), net = require("net"), crypto = require("crypto"), os = require("os");
const VERSION = 1;
const METHODS = new Set(["snapshot", "pin", "open-app", "open-overlay", "notifications:ready", "notifications:poll", "notifications:ack"]);

// This is a local transport only. It never reads game sources or starts scans.
function createBridge({ userDataDir, runtimeDir = process.env.XDG_RUNTIME_DIR || os.tmpdir(), platform = process.platform,
  handlers, log = () => {} }) {
  let server, descriptor, endpoint, privateDir;
  const clients = new Set();
  const token = crypto.randomBytes(32).toString("hex");
  const authenticate = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value) && crypto.timingSafeEqual(Buffer.from(value), Buffer.from(token));
  async function start() {
    if (server) return;
    if (platform !== "linux") throw new Error("Decky integration is available on Linux only");
    privateDir = fs.mkdtempSync(path.join(runtimeDir, "achievements-decky-"));
    fs.chmodSync(privateDir, 0o700);
    // Named pipes are used only by isolated Windows transport verification.
    endpoint = process.platform === "win32" ? `\\\\.\\pipe\\achievements-decky-${crypto.randomUUID()}` : path.join(privateDir, "bridge.sock");
    server = net.createServer(socket => {
      if (clients.size >= 4) { socket.destroy(); return; }
      clients.add(socket); socket.setTimeout(15_000, () => socket.destroy());
      socket.once("close", () => clients.delete(socket)); socket.on("error", () => {});
      let buffer = Buffer.alloc(0), busy = false;
      socket.on("data", chunk => {
        if (busy || buffer.length + chunk.length > 32 * 1024) { socket.destroy(); return; }
        buffer = Buffer.concat([buffer, chunk]);
        const end = buffer.indexOf(10);
        if (end < 0) return;
        if (end !== buffer.length - 1) { socket.destroy(); return; }
        busy = true;
        void (async () => {
          let request;
          try {
            request = JSON.parse(buffer.subarray(0, end).toString("utf8"));
            if (!request || typeof request !== "object" || Array.isArray(request)) { socket.destroy(); return; }
            if (!authenticate(request.token)) { socket.destroy(); return; }
            if (request.version !== VERSION) throw new Error("bridge-version-mismatch");
            if (request.params != null && (typeof request.params !== "object" || Array.isArray(request.params))) throw new Error("invalid-parameters");
            if (!METHODS.has(request.method) || typeof handlers[request.method] !== "function") throw new Error("unsupported-command");
            const result = await handlers[request.method](request.params || {});
            const response = JSON.stringify({ ok: true, version: VERSION, result });
            if (Buffer.byteLength(response) > 2 * 1024 * 1024) throw new Error("bridge-response-too-large");
            if (!socket.destroyed) socket.end(response + "\n");
          } catch (error) {
            log("decky:request-failed", { method: request?.method, error: error.message });
            if (!socket.destroyed) socket.end(JSON.stringify({ ok: false, version: VERSION, error: String(error.message || error).slice(0, 300) }) + "\n");
          }
        })();
      });
    });
    try {
      await new Promise((resolve, reject) => { server.once("error", reject); server.listen(endpoint, resolve); });
      server.on("error", error => log("decky:transport-error", { error: error.message }));
      if (process.platform !== "win32") fs.chmodSync(endpoint, 0o600);
      const dir = path.join(userDataDir, "decky"); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700);
      descriptor = path.join(dir, "bridge.json");
      fs.writeFileSync(descriptor, JSON.stringify({ version: VERSION, pid: process.pid, endpoint, token }), { mode: 0o600 });
      fs.chmodSync(descriptor, 0o600);
      log("decky:ready", { version: VERSION });
    } catch (error) { await stop(); throw error; }
  }
  async function stop() {
    for (const client of clients) client.destroy(); clients.clear();
    const closing = server; server = null;
    const closed = closing?.listening ? new Promise(resolve => closing.close(resolve)) : Promise.resolve();
    // Remove credentials synchronously: Electron may finish will-quit before
    // an asynchronous server-close callback has a chance to run.
    if (descriptor) {
      try { if (JSON.parse(fs.readFileSync(descriptor, "utf8")).token === token) fs.unlinkSync(descriptor); } catch {}
    }
    if (privateDir) { if (process.platform !== "win32") try { fs.unlinkSync(endpoint); } catch {} try { fs.rmdirSync(privateDir); } catch {} }
    descriptor = endpoint = privateDir = null;
    await closed;
  }
  return { start, stop };
}

function projectSnapshot({ context, configName, activeConfigName, pins = [], language = "english", playtime = {}, query = {}, rarity = new Map(), labels = {}, resolveImage = () => "", gameIcon = "", translate }) {
  if (!context) return { connected: true, activeConfigName: activeConfigName || null, config: null, achievements: [], total: 0, labels };
  const localize = (value, fallback = "") => value == null ? fallback : require("./achievement-data").getSafeLocalizedText(value, language);
  const all = (Array.isArray(context.schema) ? context.schema : []).map(achievement => {
    const id = String(achievement.name), state = context.snapshot?.[id] || {};
    const progress = require("./notification-progress").getProgressValues(state);
    return { id, title: localize(achievement.displayName, id).slice(0,1000), description: localize(achievement.description).slice(0,4000),
      unlocked: state.earned === true || state.earned === 1 || state.manual === true, unlockTime: Number(state.earned_time || 0),
      progress: progress.ratio === null ? null : { current: progress.current, maximum: progress.maximum, percent: progress.percent },
      rarity: rarity.get(id) ?? achievement.rarityPct ?? null, trophyType: String(achievement.trophyType || achievement.trophy_type || "").toLowerCase(), pinned: pins.includes(id) };
  });
  const term = String(query.search || "").slice(0, 200).toLocaleLowerCase();
  const rows = all.filter(row => (!term || (row.title + " " + row.description).toLocaleLowerCase().includes(term)) &&
    (query.filter !== "locked" || !row.unlocked) && (query.filter !== "unlocked" || row.unlocked) && (query.filter !== "pinned" || row.pinned && !row.unlocked));
  // Group before pagination so pages continue through Unlocked, then Locked.
  // Pins retain priority within the locked section.
  rows.sort((a, b) => Number(b.unlocked) - Number(a.unlocked) || Number(b.pinned && !b.unlocked) - Number(a.pinned && !a.unlocked));
  const offset = Math.max(0, Math.min(rows.length, Number.isSafeInteger(query.offset) ? query.offset : 0));
  const limit = Math.max(1, Math.min(100, Number.isSafeInteger(query.limit) ? query.limit : 30));
  let budget = 512 * 1024;
  const schemas = new Map((Array.isArray(context.schema)?context.schema:[]).map(row => [String(row.name), row]));
  const image = value => { if (typeof value !== "string" || !/^data:image\/(png|jpeg);base64,/.test(value) || value.length > 24 * 1024 || value.length > budget) return ""; budget -= value.length; return value; };
  const icon = image(gameIcon);
  const page = rows.slice(offset, offset + limit).map(row => { let value = ""; try { value = resolveImage(schemas.get(row.id), row.unlocked); } catch {} return { ...row, icon: image(value) }; });
  const names = {
    steam: "Steam", "steam-official": "Steam Official", uplay: "Ubisoft Connect", "ubisoft-official": "Ubisoft Official",
    epic: "Epic Games", "epic-official": "Epic Official", gog: "GOG", "gog-official": "GOG Official", ea: "EA", "ea-official": "EA Official",
    "xbox-pc": "Xbox PC", xboxpc: "Xbox PC", retroachievements: "RetroAchievements",
    xenia: "Xenia", x360recomp: "Xbox 360 Recomp", rpcs3: "RPCS3", ps3recomp: "PS3 Recomp", ps4recomp: "PS4 Recomp",
    shadps4: "shadPS4", kytyps5: "KytyPS5", pcports: "PC Ports", markerpatch: "PC Ports", madnesspatch: "PC Ports",
    xlivelessness: "XLiveLessNess", "xlive-steamworks": "XLiveLessNess", xlive_steamworks: "XLiveLessNess",
  };
  const platform = String(context.config.platform || "").trim().toLowerCase();
  return { connected: true, activeConfigName: activeConfigName || null, labels,
    config: { name: configName, title: localize(context.config.displayName) || context.config.name || configName, platform: Object.hasOwn(names,platform)?names[platform]:String(context.config.platform || ""), appid: String(context.config.appid || ""), icon },
    progress: { unlocked: all.filter(row => row.unlocked).length, total: all.length }, playtimeMs: Number(playtime.totalMs) || 0,
    playtimeLabel: require("./playtime-duration").formatMinutes(playtime.totalMs, translate),
    achievements: page, total: rows.length, offset, limit };
}
module.exports = { createBridge, projectSnapshot, VERSION };
