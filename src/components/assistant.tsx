"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AiTask, Step } from "@/lib/types";
import { dateTime } from "./format";
import { Btn, callAction, Icon, PageHead, Panel, Spinner, Tag, useToast } from "./ui";

const EXAMPLES = ["Find 10 profitable pet products for the US market, compare suppliers, create product pages and prepare three advertising videos.", "Write 4 social posts and draft a campaign with $25 a day", "How is my business doing?"];
const LINKS: Partial<Record<Step["kind"], [string, string]>> = { find_products: ["/app/advanced/hunter", "See products"], compare_suppliers: ["/app/advanced/hunter", "See costs"], create_product_pages: ["/app/advanced/store", "Open pages"], create_video_ads: ["/app/advanced/video", "Open videos"], create_social_posts: ["/app/advanced/marketing?tab=posts", "Open posts"], draft_campaign: ["/app/advanced/marketing", "Open campaign"], request_publish: ["/app/advanced/approvals", "Review"], request_campaign_launch: ["/app/advanced/approvals", "Review"] };

export function Assistant({ initial, ai, open, stopped }: { initial: AiTask[]; ai: boolean; open?: string; stopped: boolean }) {
  const router = useRouter(), toast = useToast(), [tasks, setTasks] = useState(initial), [text, setText] = useState(""), [thinking, setThinking] = useState(false), [running, setRunning] = useState<string | null>(null), halt = useRef(false);
  useEffect(() => () => { halt.current = true; }, []);
  useEffect(() => { if (open) document.getElementById(`task-${open}`)?.scrollIntoView({ block: "center" }); }, [open]);
  const put = (t: AiTask) => setTasks((l) => (l.some((x) => x.id === t.id) ? l.map((x) => (x.id === t.id ? t : x)) : [t, ...l]));
  const send = async (command: string) => { if (!command.trim()) return; setThinking(true); try { put(await callAction<AiTask>("task.plan", { command })); setText(""); router.refresh(); } catch (e) { toast((e as Error).message, true); } finally { setThinking(false); } };
  /** Each call does one real unit of work, so the progress shown is what has actually finished. */
  const start = async (id: string, retry = false) => {
    halt.current = false; setRunning(id);
    try { if (retry) put(await callAction<AiTask>("task.retry", { id })); for (let i = 0; i < 80 && !halt.current; i++) { const t = await callAction<AiTask>("task.run", { id }); put(t); if (t.status !== "running" && t.status !== "planned") break; } }
    catch (e) { toast((e as Error).message, true); } finally { setRunning(null); router.refresh(); }
  };
  const cancel = async (id: string) => { halt.current = true; try { put(await callAction<AiTask>("task.cancel", { id })); router.refresh(); } catch (e) { toast((e as Error).message, true); } };
  return <>
    <PageHead title="Assistant">Say what you want done. You'll see the plan before anything runs, and publishing or spending always waits for your approval.</PageHead>
    <Panel className="mb-6"><form onSubmit={(e) => { e.preventDefault(); send(text); }}><label htmlFor="cmd" className="sr-only">Your request</label><textarea id="cmd" className="field !min-h-24" maxLength={1000} placeholder="Find 5 kitchen products and write their pages" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!thinking) send(text); } }} /><div className="flex flex-wrap items-center justify-between gap-3 mt-3"><p className="text-soft text-sm">{ai ? "Planned by Claude" : "Claude isn't connected, so only simple requests like the ones below are understood."}</p><Btn kind="main" type="submit" busy={thinking} disabled={!text.trim()}>{thinking ? "Planning" : "Make a plan"}</Btn></div></form>
      <div className="mt-4 pt-4 border-t border-line grid gap-1"><p className="text-soft text-sm">Try one</p>{EXAMPLES.map((x) => <button key={x} className="text-left text-sky hover:underline py-1" onClick={() => setText(x)}>{x}</button>)}</div></Panel>
    <div className="grid gap-5">{tasks.map((t) => <Task key={t.id} t={t} active={running === t.id} blocked={stopped || (!!running && running !== t.id)} onStart={() => start(t.id)} onRetry={() => start(t.id, true)} onCancel={() => cancel(t.id)} />)}</div>
  </>;
}
function Task({ t, active, blocked, onStart, onRetry, onCancel }: { t: AiTask; active: boolean; blocked: boolean; onStart: () => void; onRetry: () => void; onCancel: () => void }) {
  const done = t.steps.filter((s) => s.status === "done").length;
  return <section id={`task-${t.id}`} className="panel p-4 sm:p-5"><div className="flex flex-wrap justify-between gap-2"><p className="font-semibold max-w-3xl">{t.command}</p><span className="text-soft text-sm">{dateTime(t.created_at)}</span></div>{t.reply && <p className="text-soft mt-2 whitespace-pre-line">{t.reply}</p>}
    {t.steps.length > 0 && <><ol className="mt-4 grid gap-3">{t.steps.map((s, i) => { const link = LINKS[s.kind], now = active && s.status !== "done" && t.steps.slice(0, i).every((x) => x.status === "done"); return <li key={i} className="flex gap-3"><span className={`mt-0.5 w-7 h-7 flex-none rounded-full grid place-items-center text-sm num ${s.status === "done" ? "bg-good/20 text-good" : s.status === "failed" ? "bg-bad/20 text-bad" : "bg-raise text-soft"}`}>{s.status === "done" ? <Icon name="check" className="!w-4 !h-4" /> : s.status === "failed" ? <Icon name="alert" className="!w-4 !h-4" /> : now ? <Spinner /> : i + 1}</span>
      <div className="flex-1 min-w-0"><div className="flex flex-wrap items-baseline gap-x-3"><span className="font-medium">{s.title}</span>{s.total !== null && s.total > 1 && <span className="text-soft text-sm num">{s.done} of {s.total}</span>}{link && s.done > 0 && <Link href={link[0]} className="link text-sm">{link[1]}</Link>}</div>{s.total !== null && s.total > 1 && s.status !== "done" && <div className="h-1.5 bg-raise rounded mt-2 max-w-sm"><div className="h-full bg-lilac rounded transition-[width]" style={{ width: `${(s.done / s.total) * 100}%` }} /></div>}{s.notes.length > 0 && (s.notes.length > 3 ? <details className="text-soft text-sm mt-1"><summary>{s.notes.length} finished</summary><ul className="list-disc pl-5 mt-1">{s.notes.map((x, j) => <li key={j}>{x}</li>)}</ul></details> : <div className="text-soft text-sm mt-1 whitespace-pre-line">{s.notes.join("\n")}</div>)}{s.error && <p className="text-bad mt-1">{s.error}</p>}</div></li>; })}</ol>
      <div className="flex flex-wrap items-center gap-2 mt-5">{t.status === "completed" && <Tag tone="good">All {t.steps.length} steps done</Tag>}{t.status === "cancelled" && <Tag>Cancelled after {done} of {t.steps.length} steps</Tag>}{t.provider === "demo" && <Tag tone="warn" title="Planned by keyword matching because no Claude key is set">Keyword plan</Tag>}
        {active ? <Btn onClick={onCancel}>Cancel task</Btn> : <>{t.status === "planned" && <Btn kind="main" onClick={onStart} disabled={blocked}><Icon name="play" />Start</Btn>}{t.status === "running" && <Btn kind="main" onClick={onStart} disabled={blocked}><Icon name="play" />Continue</Btn>}{t.status === "failed" && <Btn kind="main" onClick={onRetry} disabled={blocked}>Try that step again</Btn>}{["planned", "running", "failed"].includes(t.status) && <Btn kind="text" onClick={onCancel}>Cancel</Btn>}</>}</div></>}
  </section>;
}
