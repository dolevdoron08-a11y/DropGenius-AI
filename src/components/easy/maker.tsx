"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Kit } from "@/lib/marketing/phone";
import { callAction, Spinner } from "../ui";

const put = async (url: string, b: Blob, type: string) => { for (let n = 0; ; n++) { const r = await fetch(url, { method: "PUT", headers: { "Content-Type": type }, body: b }).catch(() => null); if (r?.ok) return; if (n >= 2) throw new Error("The video didn't upload. Check your internet."); await new Promise((r) => setTimeout(r, 1500 * (n + 1))); } };
/** Remembers which job this device has. If the page died in the middle, the job is given back at once instead of after ten minutes. */
const hold = (k: { id: string; lock: string } | null) => { try { if (k) sessionStorage.setItem("dg_job", JSON.stringify({ id: k.id, lock: k.lock })); else sessionStorage.removeItem("dg_job"); } catch { /* private window */ } };
const giveBack = async () => { try { const j = JSON.parse(sessionStorage.getItem("dg_job") ?? "null"); hold(null); if (j) await callAction("studio.release", { ...j, why: "The page closed before the video was finished." }); } catch { /* it was finished, or someone else has it */ } };
/** Asks for a video to be made now, also after it failed a few times. */
export const makeNow = (id: string) => dispatchEvent(new CustomEvent("dg:make", { detail: id }));
/** While the app is open, this phone makes the videos that are waiting, one at a time. It sits in the frame, so walking around the app doesn't stop it. */
export function PhoneMaker({ inApp = false }: { inApp?: boolean }) {
  const router = useRouter(), [what, setWhat] = useState(""), [at, setAt] = useState<number | null>(null), [bad, setBad] = useState("");
  useEffect(() => {
    let gone = false, busy = false, wake: { release(): Promise<void> } | null = null;
    const one = async (id: string) => {
      let kit: Kit | null = null; setBad(""); setAt(0); setWhat("");
      try {
        const m = await import("@/lib/phone-video"); kit = await callAction<Kit>("studio.claim", { id }); hold(kit); const r = await m.makeVideo(kit, (x, w) => { if (!gone) { setAt(x * 0.92); setWhat(w); dispatchEvent(new CustomEvent("dg:progress", { detail: { id, at: x * 0.92, what: w } })); } }, () => gone);
        await Promise.all([put(kit.put.full, r.full, "video/mp4"), r.clean && put(kit.put.clean, r.clean, "video/mp4"), put(kit.put.poster, r.poster, "image/jpeg")]); await callAction("studio.finish", { id, lock: kit.lock, seconds: r.seconds, voice: r.voice }); hold(null); if (!gone) router.refresh(); return true;
      } catch (e) { const why = (e as Error).message; if (kit) await callAction("studio.release", { id, lock: kit.lock, why: gone ? "" : why }).catch(() => null); hold(null); if (!gone) { setBad(why); router.refresh(); } return false; }
    };
    const look = async (want?: string) => {
      if (busy || gone || (!inApp && document.visibilityState !== "visible")) return; busy = true;
      try { const l = want ? [{ id: want }] : await callAction<{ id: string }[]>("studio.waiting").catch(() => []); if (l.length) { wake = await (navigator as any).wakeLock?.request("screen").catch(() => null); for (const v of l) if (gone || !(await one(v.id))) break; } }
      finally { busy = false; if (!gone) setAt(null); await wake?.release().catch(() => {}); wake = null; }
    };
    const ask = (e: Event) => void look((e as CustomEvent<string>).detail), t = setInterval(() => void look(), 20_000), back = () => void look(); addEventListener("dg:make", ask); document.addEventListener("visibilitychange", back); void giveBack().then(() => look());
    return () => { gone = true; clearInterval(t); removeEventListener("dg:make", ask); document.removeEventListener("visibilitychange", back); };
  }, [router, inApp]);
  if (at === null && !bad) return null;
  return <div role="status" className="fixed z-30 inset-x-4 lg:left-auto lg:right-6 lg:w-96 bottom-[calc(var(--tabs)+2.6rem)] lg:bottom-6 rounded-[20px] border border-violet-hi bg-panel px-5 py-3.5 shadow-2xl">{at !== null ? <><p className="flex items-center gap-3 font-semibold"><Spinner />{what || "Making your video"}: {Math.round(at * 100)}%</p><p className="text-soft text-[.95rem] mt-0.5">{/Mobi|Android/.test(navigator.userAgent) ? "Free, on this phone. Keep the app open." : inApp ? "Free, on this computer. You can minimise the window." : "Free, on this computer. Keep this tab open."}</p><div className="h-1.5 rounded-full bg-raise mt-2.5 overflow-hidden"><div className="h-full rounded-full bg-violet-hi transition-[width]" style={{ width: `${at * 100}%` }} /></div></> : <div className="flex items-start gap-3"><p className="flex-1">{bad}</p><button className="link flex-none" onClick={() => setBad("")}>OK</button></div>}</div>;
}
