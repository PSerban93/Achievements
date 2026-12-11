import { useEffect, useRef } from "react";
import { addEventListener, removeEventListener, callable, toaster } from "@decky/api";

type Notice = { id: string; kind: string; title: string; body: string; game: string; icon: string; duration: number; platinum: boolean; rarity: number | null; eventAt: number };
const frontend = callable<[session: string, active?: boolean], unknown>("frontend");
const acknowledgement = callable<[session: string, id: string, stage: string], unknown>("acknowledgement");

function Body({ notice, rendered }: { notice: Notice; rendered: () => void }) {
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0, tries = 0;
    function check() {
      const element = node.current;
      // The same body also appears in the history/QAM. Only report a popup,
      // never confuse history mounting with a notification displayed in-game.
      const popup = element?.closest(".DeckyGamepadUIPopupToast");
      const rectangle = element?.getBoundingClientRect();
      let visible = !!(popup && element?.isConnected && rectangle && rectangle.width > 0 && rectangle.height > 0 && rectangle.bottom > 0 && rectangle.top < window.innerHeight && rectangle.right > 0 && rectangle.left < window.innerWidth);
      for (let parent: HTMLElement | null = element; visible && parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) <= 0.01) visible = false;
      }
      if (visible) rendered(); else if (++tries < 120) frame = requestAnimationFrame(check);
    }
    frame = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frame);
  }, [notice.id]);
  return <div ref={node} style={notice.platinum ? { borderLeft: "3px solid #a7d9f5", paddingLeft: 8 } : undefined}>
    <div>{notice.body}</div><div style={{ opacity: 0.8 }}>{notice.game}{notice.rarity !== null ? ` · ${notice.rarity}%` : ""}</div>
  </div>;
}

export function startNotifications() {
  const session = crypto.randomUUID(), seen = new Map<string, number>();
  let stopped = false, heartbeating = false;
  const ack = (id: string, stage: string) => { if (!stopped) void acknowledgement(session, id, stage).catch(() => {}); };
  const listener = addEventListener<[Notice]>("achievements_notification", notice => {
    if (stopped || !notice || typeof notice.id !== "string" || seen.has(notice.id) || Date.now() - notice.eventAt > 15000) return;
    seen.set(notice.id, Date.now());
    for (const [id, at] of seen) if (Date.now() - at > 120000 || seen.size > 512) seen.delete(id);
    let rendered = false;
    try {
      toaster.toast({ title: notice.title,
        body: <Body notice={notice} rendered={() => { if (!rendered) { rendered = true; ack(notice.id, "popup-rendered"); } }} />,
        logo: /^data:image\/(png|jpeg);base64,/.test(notice.icon) ? <img src={notice.icon} style={{ width: 48, height: 48, objectFit: "contain" }} /> : undefined,
        duration: Math.max(1000, Math.min(60000, notice.duration)), expiration: 120000,
        // Sound/mute settings belong to Achievements. Don't play a second sound.
        playSound: false, onClick: () => ack(notice.id, "clicked") });
      ack(notice.id, "submitted");
    } catch { ack(notice.id, "failed"); }
  });
  async function heartbeat() {
    if (stopped || heartbeating) return;
    heartbeating = true;
    try { await frontend(session, true); } catch {} finally { heartbeating = false; }
  }
  void heartbeat();
  const timer = setInterval(() => void heartbeat(), 2000);
  return () => { stopped = true; clearInterval(timer); removeEventListener("achievements_notification", listener); void frontend(session, false).catch(() => {}); };
}
