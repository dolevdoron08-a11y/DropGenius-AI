"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ActionName } from "@/lib/actions";
import { STEPS, outcome, question, type StepId } from "@/lib/guide";
import type { Approval, Product } from "@/lib/types";
import { callAction, Icon, Spinner } from "../ui";
import { Drop, KindArt, StepArt } from "./art";

export const Push = ({ children, kind = "", busy, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "" | "plain" | "yes" | "stop"; busy?: boolean }) => <button type="button" {...p} disabled={p.disabled || busy} className={`push ${kind} ${p.className ?? ""}`}>{busy && <Spinner />}{children}</button>;
export const PushLink = ({ children, kind = "", href }: { children: ReactNode; kind?: "" | "plain" | "yes"; href: string }) => <Link href={href} className={`push ${kind}`}>{children}</Link>;
export function Helper({ children, mood = "hi", big }: { children: ReactNode; mood?: "hi" | "busy" | "yay" | "oops"; big?: boolean }) { return <div className="flex items-center gap-4"><Drop mood={mood} size={big ? 96 : 56} /><div className="say flex-1 min-w-0" role={mood === "hi" ? undefined : "status"}>{children}</div></div>; }

/** A page with nothing on it yet: one picture, one sentence. The button comes after it. */
export const Blank = ({ art, children }: { art: Parameters<typeof StepArt>[0]["id"]; children: ReactNode }) => <div className="card rounded-[26px] mt-5 px-6 pt-9 pb-8 grid justify-items-center text-center"><StepArt id={art} size={148} /><p className="mt-5 max-w-sm text-[1.08rem] text-[#c3cbef]">{children}</p></div>;

/** Runs one thing at a time and keeps any problem on the page, next to a way to try again. */
export function useDo() {
  const router = useRouter(), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const go = useCallback(async <T,>(work: () => Promise<T>): Promise<T | null> => { setBusy(true); setError(""); try { const r = await work(); router.refresh(); return r; } catch (e) { setError((e as Error).message); return null; } finally { setBusy(false); } }, [router]);
  return { go, busy, error, setError, router };
}
export const Oops = ({ text }: { text: string }) => text ? <div className="mt-4" role="alert"><Helper mood="oops">{text}</Helper>{text.includes("the AI isn't switched on") && <div className="mt-5"><PushLink href="/app/check?add=gemini">Switch on the AI</PushLink></div>}</div> : null;
/** Shown while real work happens. `at` moves only when a part has actually finished. */
export function Working({ jobs, at, wait }: { jobs: string[]; at: number; wait?: string }) {
  return <div className="py-6"><div className="grid place-items-center"><Drop mood="busy" size={190} /></div><h2 className="text-[1.55rem] text-center mt-4" role="status">{jobs[at]}</h2><p className="text-center mt-2 text-soft">{wait ?? "This takes a moment. I'm doing it for you."}</p>{jobs.length > 1 && <ol className="mt-7 grid gap-3 w-fit mx-auto">{jobs.map((j, i) => <li key={j} className={`flex items-center gap-3 ${i > at ? "text-soft" : ""}`}><span className={`w-8 h-8 rounded-full grid place-items-center ${i < at ? "bg-good/15 text-good" : i === at ? "bg-violet text-white" : "bg-raise"}`}>{i < at ? <Icon name="check" className="tick" /> : i === at ? <Spinner /> : i + 1}</span>{j}</li>)}</ol>}</div>;
}
/** Every step screen: where you are, one title, one thing to do. */
export function StepPage({ id, title, children }: { id: StepId; title: string; children: ReactNode }) {
  const n = STEPS.findIndex((s) => s.id === id) + 1;
  return <div className="max-w-xl mx-auto"><div className="flex items-center gap-4"><div className="flex gap-1.5 flex-1" aria-hidden="true">{STEPS.map((s, i) => <span key={s.id} className={`h-1.5 flex-1 rounded-full ${i < n ? "bg-violet-hi" : "bg-raise"}`} />)}</div><p className="text-soft text-[.95rem] num">Step {n} of 6</p></div><h1 className="text-[2rem] sm:text-[2.5rem] !leading-[1.12] mt-6 mb-5">{title}</h1>{children}</div>;
}
export const FirstPick = ({ id }: { id: StepId }) => <StepPage id={id} title="First, pick something to sell"><Blank art="find">I need to know what you're selling. Then I can do this part for you.</Blank><div className="mt-7"><PushLink href="/app/find">Find a product</PushLink></div></StepPage>;
export const Photo = ({ p, className = "" }: { p: Pick<Product, "image_urls" | "niche" | "title">; className?: string }) => p.image_urls[0] ? <img src={p.image_urls[0]} alt={p.title} referrerPolicy="no-referrer" className={`object-cover bg-raise ${className}`} /> : <KindArt k={p.niche} className={className} />;
export const Practice = () => <span className="inline-block rounded-full bg-warn/15 text-warn text-[.88rem] font-semibold px-3 py-0.5">Practice</span>;

/** One question, two buttons. Nothing outside happens unless the person presses yes here. */
export function AskOk({ a, practice, currency, canSay, stopped, onDone }: { a: Approval; practice: boolean; currency: string; canSay: boolean; stopped: boolean; onDone: (r: { good: boolean; say: string; said: "yes" | "no"; a: Approval }) => void }) {
  const q = question(a, practice, currency), { go, busy, error } = useDo(), top = useRef<HTMLHeadingElement>(null);
  useEffect(() => { top.current?.focus(); }, []);
  const say = async (yes: boolean) => { const r = await go(() => callAction<Approval>("approval.decide", { id: a.id, decision: yes ? "approve" : "reject" })); if (r) onDone(yes ? { ...outcome(r, practice), said: "yes", a: r } : { good: true, say: "OK, I didn't do it.", said: "no", a: r }); };
  return <section className="bg-panel rounded-[26px] p-6 sm:p-8 border border-violet-hi shadow-[0_0_0_5px_rgb(124_97_255/.16)]"><p className="font-medium text-soft">I need your OK</p><h2 ref={top} tabIndex={-1} className="text-[1.9rem] mt-1 outline-none">{q.ask}</h2><p className="mt-3 text-[1.15rem]">{q.tell}</p>
    {q.more && <details className="mt-3"><summary className="quiet inline-flex items-center !px-0">Read all the words</summary><div className="mt-2 grid gap-2 max-h-72 overflow-y-auto">{q.more.map((m, i) => <p key={i} className="whitespace-pre-line">{m}</p>)}</div></details>}
    {stopped ? <p className="mt-6 font-semibold">Everything is stopped right now. Press “Start again” at the top first.</p> : canSay ? <div className="grid sm:grid-cols-2 gap-5 mt-7"><Push kind="yes" busy={busy} onClick={() => say(true)}>{busy ? "Wait a moment" : q.yes}</Push><Push kind="plain" busy={busy} onClick={() => say(false)}>No, don't</Push></div> : <p className="mt-6 font-semibold">The owner of this business has to say yes.</p>}<Oops text={error} /></section>;
}
/** Asks for approval, reusing the question if it is already waiting. */
export const askFor = async (waiting: Approval | null, input: object) => waiting ?? callAction<Approval>("approval.request", input);
