"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ActionName } from "@/lib/actions";
import type { ChatEvent } from "@/lib/agent/run";
import { outcome } from "@/lib/guide";
import type { Approval, ChatCard, ChatMessage, ChatStep } from "@/lib/types";
import { date, money } from "../format";
import { callAction, Icon, Modal, Spinner, storeHeader } from "../ui";
import { Drop, KindArt } from "./art";
import { AskOk, Oops, Push, useDo } from "./parts";
import { getVoice, reader, VoiceError, type Ears, type Mouth } from "./voice";

// ---- words: a small, safe subset of formatting. Nothing from a reply is ever treated as HTML.
function inline(t: string): ReactNode[] { return t.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https:\/\/[^)\s]+\)|https:\/\/[^\s)]+)/g).map((p, i) => { const l = p.match(/^\[([^\]]+)\]\((https:\/\/[^)]+)\)$/), u = l?.[2] ?? (/^https:\/\//.test(p) ? p.replace(/[.,;:!?]+$/, "") : null); return p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong> : u ? <a key={i} className="link break-all" href={u} target="_blank" rel="noopener noreferrer nofollow">{l?.[1] ?? u}</a> : p; }); }
export function Words({ text }: { text: string }) {
  const out: ReactNode[] = []; let list: { n: boolean; items: string[] } | null = null; const flush = () => { if (!list) return; const L = list.n ? "ol" : "ul"; out.push(<L key={out.length} className={`${list.n ? "list-decimal" : "list-disc"} pl-6 grid gap-1`}>{list.items.map((x, i) => <li key={i}>{inline(x)}</li>)}</L>); list = null; };
  for (const line of text.split("\n")) { const b = line.match(/^\s*[-*•]\s+(.*)/), n = line.match(/^\s*\d+[.)]\s+(.*)/), m = b ?? n; if (m) { if (!list || list.n !== !!n) { flush(); list = { n: !!n, items: [] }; } list.items.push(m[1]); } else if (line.trim()) { flush(); out.push(<p key={out.length}>{inline(line.replace(/^#+\s+/, ""))}</p>); } } flush();
  return <div className="grid gap-2.5 break-words">{out}</div>;
}
export const Steps = ({ steps }: { steps: ChatStep[] }) => steps.length ? <ul className="grid gap-1.5 mb-3" aria-label="What I did">{steps.map((s) => <li key={s.id} className="flex items-start gap-2 text-[.98rem] text-soft"><span className={`mt-0.5 ${s.state === "done" ? "text-good" : s.state === "failed" ? "text-bad" : "text-violet"}`}>{s.state === "working" ? <Spinner /> : <Icon name={s.state === "done" ? "check" : "x"} />}</span><span>{s.label}{s.state === "failed" && <span className="text-bad">: {s.detail || "didn't work"}</span>}<span className="sr-only">{s.state === "done" ? ", done" : s.state === "working" ? ", working on it" : ""}</span></span></li>)}</ul> : null;

interface CardCtx { currency: string; practice: boolean; canSay: boolean; stopped: boolean }
function Confirm({ c, message, index, ...x }: { c: Extract<ChatCard, { type: "confirm" }>; message: string | null; index: number } & CardCtx) {
  const { go, busy, error } = useDo(), [done, set] = useState(c.done ?? null), tell = (d: "yes" | "no" | "failed", say?: string) => { set(d); if (message) callAction("chat.answered", { message_id: message, card: index, done: d, say: say?.slice(0, 300) }).catch(() => {}); };
  if (done && done !== "failed") return <p className="card rounded-[20px] p-4 flex gap-2.5"><Icon name={done === "yes" ? "check" : "x"} className="mt-1" /><span><strong>{c.ask}</strong> {done === "yes" ? "You said yes. It's done." : "You said no. Nothing changed."}</span></p>;
  const yes = async () => { const r = await go(async () => { try { await callAction(c.action as ActionName, c.input); return true; } catch (e) { tell("failed", (e as Error).message); throw e; } }); if (r && c.action === "store.switch") { location.href = "/app"; return; } if (r) tell("yes"); };
  return <section className="card rounded-[24px] p-5 !border-violet-hi shadow-[0_0_0_5px_rgb(124_97_255/.16)]" aria-label="I need your OK"><p className="font-medium text-soft">I need your OK</p><h3 className="text-[1.45rem] mt-0.5">{c.ask}</h3><p className="mt-1.5">{c.tell}</p>{x.canSay ? <div className="grid sm:grid-cols-2 gap-4 mt-5"><Push kind="yes" busy={busy || !message} onClick={yes}>{busy ? "Wait a moment" : c.yes}</Push><Push kind="plain" busy={busy || !message} onClick={() => tell("no")}>No, don't</Push></div> : <p className="mt-4 font-semibold">The owner of this business has to say yes.</p>}<Oops text={error} /></section>;
}
function ApprovalCard({ a: first, ...x }: { a: Approval } & CardCtx) {
  const [a, set] = useState(first), practice = x.practice || a.is_demo;
  if (a.status === "pending") return <AskOk a={a} {...x} practice={practice} onDone={(r) => set(r.a)} />; const said = a.status === "rejected" || a.status === "cancelled" ? { good: true, say: "You said no. Nothing changed." } : a.status === "expired" ? { good: false, say: "This question ran out of time. Ask me again." } : outcome(a, practice);
  return <p className="card rounded-[20px] p-4 flex gap-2.5"><Icon name={said.good ? "check" : "alert"} className={`mt-1 ${said.good ? "text-good" : "text-bad"}`} /><span><strong>{a.title}.</strong> {said.say}</span></p>;
}
function Card({ c, message, index, ...x }: { c: ChatCard; message: string | null; index: number } & CardCtx) {
  const { go, busy, error, router } = useDo();
  switch (c.type) {
    case "approval": return c.approval ? <ApprovalCard a={c.approval} {...x} /> : null;
    case "confirm": return <Confirm c={c} message={message} index={index} {...x} />;
    case "link": return c.href.startsWith("/app") ? <Link href={c.href} className="push plain !min-h-[56px] !text-[1.12rem]">{c.label}<Icon name="right" /></Link> : null;
    case "numbers": return <section className="card rounded-[24px] p-4" aria-label={c.title}><dl className="grid grid-cols-3 gap-2 text-center">{c.items.map((i) => <div key={i.label} className="flex flex-col-reverse justify-end min-w-0"><dt className="text-[.92rem] leading-tight">{i.label}</dt><dd className="font-head font-semibold text-[1.25rem] num break-words">{i.value}</dd></div>)}</dl><p className="text-soft text-[.92rem] text-center mt-2">{c.title}{c.note ? `. ${c.note}` : ""}</p></section>;
    case "bars": { const max = Math.max(1, ...c.items.map((i) => i.value)); return <figure className="card rounded-[24px] p-4"><figcaption className="text-[.95rem] text-soft mb-2">{c.title} by {c.items.length > 14 ? "month" : "date"}</figcaption><ul className="grid gap-1.5">{c.items.slice(-14).map((i, k) => <li key={k} className="grid grid-cols-[3.4rem_1fr_auto] items-center gap-2 text-[.92rem]"><span className="num">{i.label}</span><span className="h-4 rounded" style={{ width: `${Math.max(0, (i.value / max) * 100)}%`, background: "var(--s-fees)" }} /><span className="num">{money(i.value, c.currency)}</span></li>)}</ul></figure>; }
    case "sources": return <section className="card rounded-[20px] p-4 text-[.95rem]" aria-label="Where I read this"><p className="text-soft">Where I read this</p><ul className="mt-1 grid gap-1">{c.items.filter((s) => /^https?:\/\//.test(s.url)).map((s) => <li key={s.url}><a className="link" href={s.url} target="_blank" rel="noopener noreferrer nofollow">{s.title}</a></li>)}</ul></section>;
    case "products": return <div><ul className="grid gap-3">{c.items.map((p) => <li key={p.id} className="card rounded-[22px] p-3.5 flex items-center gap-3.5">{p.image ? <img src={p.image} alt="" referrerPolicy="no-referrer" className="w-16 h-16 rounded-2xl object-cover flex-none" /> : <KindArt k={p.niche} className="w-16 h-16 rounded-2xl flex-none" />}<div className="flex-1 min-w-0"><p className="font-semibold leading-tight">{p.title}</p><p className="text-[.95rem] text-soft">{p.price > 0 ? money(p.price, c.currency) : "No price yet"}{p.keep !== null && `, you keep ${money(p.keep, c.currency)}`}{p.sample && ", practice"}</p></div><button className="push !w-auto !min-h-[50px] !text-[1.05rem] !px-4" disabled={busy} aria-label={`Sell ${p.title}`} onClick={() => go(() => callAction("guide.pick", { product_id: p.id })).then((r) => r && router.push("/app/money"))}>Sell it</button></li>)}</ul><Oops text={error} /></div>;
  }
}

/** Sends one message and reads the reply as it's written. */
export async function send(input: { chat_id: string | null; text: string; voice?: boolean; from?: string }, on: (e: ChatEvent) => void, signal: AbortSignal) {
  let r: Response; try { r = await fetch("/api/assistant", { method: "POST", headers: { "Content-Type": "application/json", ...storeHeader() }, body: JSON.stringify(input), signal }); } catch (e) { if (signal.aborted) return; throw new Error("You seem to be offline. Try again."); }
  if (!r.ok || !r.body) { const j = await r.json().catch(() => null); throw new Error(j?.error?.message ?? "Something went wrong. Try again."); }
  const rd = r.body.getReader(), dec = new TextDecoder(); let left = "", ended = false;
  try { for (;;) { const { value, done } = await rd.read(); left += dec.decode(value, { stream: !done }); const lines = left.split("\n"); left = lines.pop()!; for (const l of lines) if (l.trim()) { const e = JSON.parse(l) as ChatEvent; if (e.t === "done" || e.t === "error") ended = true; on(e); } if (done) break; } } catch (e) { if (!signal.aborted) throw new Error("The connection broke. Look at what I finished, then ask again."); }
  if (!ended && !signal.aborted) throw new Error("The connection broke. Look at what I finished, then ask again.");
}
const TRY: [string, string][] = [["What should I do today?", "home"], ["How much money did I make?", "coin"], ["Check my orders", "box"], ["Fix any problems", "shield"], ["Find me 3 things to sell", "search"], ["Make me an ad", "megaphone"], ["Make my store look better", "store"], ["How can I get more customers?", "user"]];
type Live = { text: string; steps: ChatStep[]; cards: ChatCard[] };
type Mic = "off" | "getting ready" | "listening" | "thinking" | "speaking" | "waiting";

export function Chat({ first, from, smart: smartServer, voice, demo, selling, talkNow, ...x }: { first?: string; talkNow?: boolean; from?: string; smart: boolean; voice: boolean; demo: boolean; currency: string; canSay: boolean; stopped: boolean; selling: string | null }) {
  const router = useRouter(), [id, setId] = useState<string | null>(null), [rows, setRows] = useState<ChatMessage[]>([]), [mine, setMine] = useState<string | null>(null), [live, setLive] = useState<Live | null>(null), [error, setError] = useState(""), [text, setText] = useState(""), [old, setOld] = useState<{ id: string; title: string; updated_at: string }[] | null>(null), [mic, setMic] = useState<Mic>("off"), [heard, setHeard] = useState(""), [smart, setSmart] = useState(smartServer);
  const stop = useRef<AbortController | null>(null), started = useRef(false), end = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null), chat = useRef<string | null>(null), talk = useRef<{ ears: Ears | null; mouth: Mouth | null; on: boolean; hear?: AbortController; enough?: AbortController; read?: ReturnType<typeof reader> }>({ ears: null, mouth: null, on: false }), near = useRef(true), ctx: CardCtx = { ...x, practice: demo };
  const ask = useCallback(async (t: string, spoken = false): Promise<void> => {
    if (stop.current || !t.trim()) return; const c = new AbortController(); stop.current = c; near.current = true; setError(""); setMine(t); setLive({ text: "", steps: [], cards: [] }); const read = spoken && talk.current.mouth ? reader(talk.current.mouth) : null; talk.current.read = read ?? undefined; let any = false;
    try {
      await send({ chat_id: chat.current, text: t, voice: spoken, from: chat.current ? undefined : from }, (e) => {
        if (e.t === "chat") { chat.current = e.id; setId(e.id); } else if (e.t === "text") { read?.add(e.d); if (read) setMic("speaking"); setLive((l) => l && { ...l, text: l.text + e.d }); } else if (e.t === "step") setLive((l) => l && { ...l, steps: l.steps.some((s) => s.id === e.step.id) ? l.steps.map((s) => (s.id === e.step.id ? e.step : s)) : [...l.steps, e.step] }); else if (e.t === "card") setLive((l) => l && { ...l, cards: [...l.cards, e.card] });
        else if (e.t === "done") { any = true; const now = new Date().toISOString(); setRows((r) => [...r, { id: `me-${e.message.id}`, role: "user", text: t, steps: [], cards: [], created_at: now } as unknown as ChatMessage, e.message]); setMine(null); setLive(null); if (e.message.engine) setSmart(e.message.engine === "claude"); } else setError(e.message);
      }, c.signal);
      if (any) router.refresh(); if (read && !c.signal.aborted) await read.finish();
    } catch (e) { setError((e as Error).message); }
    finally {
      if (!any) { if (chat.current) { const r = await callAction("chat.open", { id: chat.current }).catch(() => null); if (r) { setRows(r.messages); setMine(null); } } else setText(t); setLive(null); if (!chat.current) setMine(null); }
      stop.current = null;
    }
  }, [from, router]);
  useEffect(() => { (window as unknown as { dgSmart?: Promise<boolean> }).dgSmart?.then((v) => v && setSmart(true)); }, []);
  useEffect(() => { if (first && !started.current) { started.current = true; try { window.history.replaceState(null, "", "/app/chat"); } catch { /* framed */ } void ask(first); } }, [first, ask]);
  useEffect(() => { const f = () => { near.current = window.innerHeight + window.scrollY > document.documentElement.scrollHeight - 220; }; window.addEventListener("scroll", f, { passive: true }); return () => window.removeEventListener("scroll", f); }, []);
  useEffect(() => { if (near.current && (rows.length || live)) end.current?.scrollIntoView({ block: "end" }); }, [rows, live, mic]);
  useEffect(() => { const b = box.current; if (b) { b.style.height = "auto"; b.style.height = `${Math.min(160, b.scrollHeight)}px`; } }, [text]);
  const hangUp = useCallback(() => { const t = talk.current; t.on = false; t.hear?.abort(); t.read?.stop(); t.mouth?.stop(); t.ears?.close(); setMic("off"); setHeard(""); }, []);
  useEffect(() => () => { stop.current?.abort(); hangUp(); }, [hangUp]);
  const listen = async () => { // one spoken turn after another, until the person hangs up
    const t = talk.current; let quiet = 0;
    while (t.on) {
      setHeard(""); setMic("listening"); const c = new AbortController(); t.hear = c; const enough = new AbortController(); t.enough = enough; let said = ""; try { said = await t.ears!.listen(setHeard, c.signal, enough.signal); } catch (e) { setError(e instanceof VoiceError ? e.message : "I couldn't hear you. Try again."); hangUp(); return; }
      if (!t.on) return; if (!said) { if (++quiet >= 2 || !t.ears!.handsFree) { setMic("waiting"); return; } continue; } quiet = 0;
      if (/^(bye|goodbye|that'?s all|stop talking|hang up)[.!]?$/i.test(said)) { hangUp(); return; }
      setHeard(said); setMic("thinking"); await ask(said, true); if (!t.on) return; if (!t.ears!.handsFree) { setMic("waiting"); return; }
    }
  };
  const call = async () => { const t = talk.current; if (stop.current) return; setError(""); setMic("getting ready"); if (!t.ears && !t.mouth) Object.assign(t, await getVoice(voice)); t.mouth?.unlock(); if (!t.ears) { setMic("off"); setError(t.mouth ? "This browser can't listen. Use the microphone on your phone's keyboard, or type." : "Voice doesn't work in this browser. Try Safari or Chrome, or type."); return; } t.on = true; void listen(); };
  useEffect(() => { if (talkNow && !started.current) { started.current = true; try { window.history.replaceState(null, "", "/app/chat"); } catch { /* framed */ } void call(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const cutIn = () => { const t = talk.current; if (mic === "listening") { t.enough?.abort(); return; } if (mic === "speaking") { t.read?.stop(); stop.current?.abort(); return; } if (mic === "thinking") { stop.current?.abort(); return; } if (mic === "waiting") void listen(); };
  const open = async (c: string) => { stop.current?.abort(); hangUp(); setOld(null); setError(""); try { const r = await callAction("chat.open", { id: c }); chat.current = c; setId(c); setRows(r.messages); near.current = true; } catch (e) { setError((e as Error).message); } };
  const fresh = () => { stop.current?.abort(); hangUp(); chat.current = null; setId(null); setRows([]); setMine(null); setLive(null); setError(""); setOld(null); box.current?.focus(); };
  const go = () => { const t = text.trim(); if (!t || live) return; setText(""); void ask(t); }, empty = !rows.length && !mine;
  const status = { off: "", "getting ready": "Getting ready", listening: heard && heard !== "…" ? heard : heard ? "I hear you" : "I'm listening", thinking: "Let me think", speaking: "Tap me to interrupt", waiting: "Tap me and talk" }[mic];
  return <div className="max-w-2xl mx-auto flex flex-col min-h-[calc(100dvh-1rem)] lg:min-h-[calc(100dvh-1.5rem)]">
    <div className="flex items-center justify-between gap-2"><Link href="/app" className="inline-flex items-center gap-1.5 min-h-12 pr-2 font-medium text-soft hover:text-ink lg:invisible"><Icon name="left" />Home</Link><div className="flex">{!empty && <button className="quiet inline-flex items-center gap-1.5" onClick={fresh}><Icon name="plus" />New chat</button>}<button className="quiet inline-flex items-center gap-1.5" onClick={async () => { setOld([]); setOld(await callAction("chat.list").catch(() => [])); }}><Icon name="clock" />Old chats</button></div></div>
    <div className="flex-1" role="log" aria-live="polite" aria-label="Our chat">
      {empty ? <div className="py-1 sm:py-4"><div className="grid place-items-center text-center"><Drop size={150} /><h1 className="text-[2.1rem] sm:text-[2.6rem] mt-2">Ask me anything</h1><p className="mt-2 text-soft">{selling ? <>I know your store. You&apos;re selling <strong>{selling}</strong>.</> : "I can run your store with you, or just answer questions."}</p>{!smart && <p className="mt-4 attn rounded-full px-4 py-1.5 text-[.92rem] text-warn">Simple mode: I understand common requests only.</p>}</div><ul className="grid sm:grid-cols-2 gap-2.5 mt-8">{TRY.map(([t, i]) => <li key={t}><button className="card w-full flex items-center gap-3.5 text-left rounded-[18px] px-4 min-h-[58px] font-medium" onClick={() => ask(t)}><Icon name={i} className="text-lilac" />{t}</button></li>)}</ul></div>
        : <ol className="grid gap-6 py-4">{rows.map((m) => <li key={m.id}>{m.role === "user" ? <Mine t={m.text} /> : <Theirs text={m.text} steps={m.steps} cards={m.cards} id={m.id} ctx={ctx} />}</li>)}{mine && <li><Mine t={mine} /></li>}{live && <li><Theirs {...live} id={null} ctx={ctx} busy /></li>}</ol>}
      <Oops text={error} />
    </div>
    <div className="sticky bottom-0 -mx-5 px-5 pt-6 pb-[calc(.7rem+env(safe-area-inset-bottom))] bg-[linear-gradient(#070b1d00,#070b1d_1.4rem)] mt-2 z-10">
      {mic !== "off" ? <div className="grid justify-items-center gap-3" role="group" aria-label="Talking"><button className={`talker ${mic}`} onClick={cutIn} aria-label={{ listening: "Done talking", speaking: "Interrupt", thinking: "Stop", waiting: "Talk", "getting ready": "Getting ready" }[mic]}><Drop mood={mic === "thinking" ? "busy" : mic === "speaking" ? "talk" : mic === "listening" ? "listen" : "hi"} size={170} /></button><p className="font-head font-medium text-[1.2rem] text-center line-clamp-3" role="status">{status}</p><div className="w-full max-w-xs"><Push kind="stop" className="!min-h-[52px]" onClick={() => { stop.current?.abort(); hangUp(); }}>Stop talking</Push></div></div>
        : <form className="askbar many" onSubmit={(e) => { e.preventDefault(); go(); }}><label className="flex-1 min-w-0 self-center"><span className="sr-only">Write to me</span><textarea ref={box} rows={1} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !matchMedia("(pointer: coarse)").matches) { e.preventDefault(); go(); } }} placeholder="Ask or tell me something" className="block w-full resize-none" /></label>
          {live ? <button type="button" className="round" aria-label="Stop" onClick={() => stop.current?.abort()}><Icon name="stop" /></button> : text.trim() ? <button className="round" aria-label="Send"><Icon name="send" /></button> : <button type="button" className="round" onClick={call} aria-label="Talk to me"><Icon name="mic" /></button>}</form>}
      <p className="text-center text-soft text-[.86rem] mt-2">I can be wrong. Check important things.</p></div><div ref={end} />
    <Modal open={!!old} onClose={() => setOld(null)} title="Old chats">{old?.length ? <ul className="grid gap-2">{old.map((c) => <li key={c.id} className={`flex items-center gap-1 rounded-[16px] ${c.id === id ? "bg-raise" : ""}`}><button className="flex-1 min-w-0 text-left p-3" onClick={() => open(c.id)}><span className="block truncate font-medium">{c.title}</span><span className="text-soft text-[.92rem]">{date(c.updated_at)}</span></button><button className="p-3.5" aria-label={`Delete ${c.title}`} onClick={async () => { await callAction("chat.delete", { id: c.id }).catch(() => {}); setOld((l) => l?.filter((y) => y.id !== c.id) ?? null); if (c.id === chat.current) { chat.current = null; setId(null); setRows([]); } }}><Icon name="trash" /></button></li>)}</ul> : <p>Your chats show up here.</p>}</Modal></div>;
}
const Mine = ({ t }: { t: string }) => <p className="w-fit ml-auto bg-raise border border-[#2b3769] rounded-[22px] rounded-br-[8px] px-5 py-3 max-w-[85%] break-words whitespace-pre-wrap">{t}</p>;
function Theirs({ text, steps, cards, id, ctx, busy }: Live & { id: string | null; ctx: CardCtx; busy?: boolean }) {
  return <div className="grid gap-3.5"><div className="flex items-start gap-3"><Drop mood={busy ? "busy" : "hi"} size={40} /><div className="say flex-1 min-w-0 pt-1.5"><Steps steps={steps} />{text ? <Words text={text} /> : busy ? <p className="text-soft">{steps.length ? "Working on it" : "Let me think"}</p> : null}</div></div>{cards.map((c, i) => <Card key={i} c={c} message={id} index={i} {...ctx} />)}</div>;
}
