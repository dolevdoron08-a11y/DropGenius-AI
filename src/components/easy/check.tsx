"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Check } from "@/lib/checks";
import { KEY_FORMS } from "@/lib/keys";
import { callAction, Icon } from "../ui";
import { Helper, Oops, Push, PushLink, useDo, Working } from "./parts";

const LOOK = { works: ["check", "bg-good/15 text-good", "Works"], part: ["alert", "bg-warn/15 text-warn", "Almost"], problem: ["x", "bg-bad/15 text-bad", "Doesn't work"], off: ["plus", "border border-edge text-soft", "Not set up"] } as const;
/** Paste a key, and it's tested right away. What was saved is never shown again. */
function Keys({ c, onNew, start }: { c: Check; onNew: (c: Check) => void; start: boolean }) {
  const { go, busy, error } = useDo(), form = KEY_FORMS[c.id], [open, set] = useState(start && c.state !== "works"), here = useRef<HTMLFormElement>(null); useEffect(() => { if (start) here.current?.scrollIntoView({ block: "center" }); }, [start]); if (!form) return null;
  const save = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const values = Object.fromEntries(new FormData(e.currentTarget)); go(() => callAction<{ check: Check }>("keys.save", { id: c.id, values })).then((r) => { if (r) { set(false); onNew(r.check); } }); };
  if (!open) return <button type="button" className="link inline-flex items-center min-h-11 font-semibold" onClick={() => set(true)}>{c.state === "off" ? `Add ${form.site}` : "Change the key"}</button>;
  return <form ref={here} onSubmit={save} className="mt-3 grid gap-4"><ol className="grid gap-1.5">{form.steps.map((s, i) => <li key={s}><strong>{i + 1}.</strong> {s}</li>)}{c.back && <li><strong>{form.steps.length + 1}.</strong> Give {form.site} this address to send people back to: <code className="block mt-1 text-[.86rem] break-all select-all bg-raise rounded-[10px] px-3 py-2">{c.back}</code></li>}</ol><a href={form.url} target="_blank" rel="noopener noreferrer" className="btn btn-line w-fit">Open {form.site}</a>
    {form.fields.map((f) => <label key={f.name} className="font-medium">{f.label}<input name={f.name} type={f.secret ? "password" : "text"} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={400} className="bigfield mt-1" />{f.hint && <span className="block text-soft text-[.9rem] font-normal mt-1">{f.hint}</span>}</label>)}
    <Push type="submit" busy={busy}>{busy ? "Testing it" : "Save and test"}</Push><div className="flex flex-wrap gap-x-5"><button type="button" className="quiet" onClick={() => set(false)}>Cancel</button>{c.saved && <button type="button" className="quiet" disabled={busy} onClick={() => go(() => callAction<{ check: Check }>("keys.forget", { id: c.id })).then((r) => { if (r) { set(false); onNew(r.check); } })}>Remove these keys</button>}</div><Oops text={error} /></form>;
}
const One = ({ c, onNew, add }: { c: Check; onNew: (c: Check) => void; add?: string }) => { const [icon, tone, word] = LOOK[c.state], fix = c.state === "works" ? null : c.fix; return <li className="p-5 flex gap-4"><span className={`w-10 h-10 rounded-full grid place-items-center flex-none ${tone}`}><Icon name={icon} /></span><div className="flex-1 min-w-0"><div className="flex flex-wrap items-baseline justify-between gap-x-3"><h3 className="text-[1.12rem]">{c.name}</h3><span className="text-[.9rem] font-semibold text-soft">{word}</span></div>{c.say !== "Not set up yet." && <p className="mt-0.5">{c.say}</p>}{fix && (c.href ? <Link href={c.href} className="link inline-flex items-center min-h-10">{fix}</Link> : <p className="mt-1.5 text-soft break-words">{fix}</p>)}<p className="mt-1.5 text-soft text-[.9rem]">{c.what}. {c.cost}.</p><Keys c={c} onNew={onNew} start={add === c.id} /></div></li>; };
const List = ({ title, items, onNew, add }: { add?: string; title: string; items: Check[]; onNew: (c: Check) => void }) => items.length ? <section className="mt-9"><h2 className="text-[1.35rem]">{title}</h2><ul className="card rounded-[24px] mt-4 divide-y divide-line">{items.map((c) => <One key={c.id} c={c} onNew={onNew} add={add} />)}</ul></section> : null;

/** Every line here is a real answer from the real service, asked a moment ago. */
export function CheckSetup({ demo, canSay, add }: { demo: boolean; canSay: boolean; add?: string }) {
  const { go, busy, error } = useDo(), [r, set] = useState<{ mine: Check[]; app: Check[] } | null>(null), ran = useRef(false);
  const look = useCallback(() => go(() => callAction<{ mine: Check[]; app: Check[] }>("setup.check", {})).then((x) => x && set(x)), [go]);
  useEffect(() => { if (!demo && canSay && !ran.current) { ran.current = true; look(); } }, [demo, canSay, look]);
  const fresh = (c: Check) => set((o) => o && { ...o, app: o.app.map((x) => (x.id === c.id ? c : x)) });
  const all = r ? [...r.app, ...r.mine] : [], needed = all.filter((c) => c.must && ["problem", "off"].includes(c.state)), rest = all.filter((c) => !c.must), broken = rest.filter((c) => c.state === "problem");
  return <div className="max-w-xl mx-auto"><h1 className="text-[2rem] sm:text-[2.5rem] !leading-[1.12] mt-3 mb-5">Check my setup</h1>
    {demo ? <><Helper>There is nothing to check here.</Helper><div className="mt-7"><PushLink href="/app">Go back</PushLink></div></> : !canSay ? <Helper>Only the owner of this business can check this.</Helper>
      : busy && !r ? <Working jobs={["I'm asking every service if it works"]} at={0} /> : r ? <><Helper mood={needed.length || broken.length ? "oops" : "yay"}>{needed.length ? `${needed.length} needed ${needed.length === 1 ? "thing isn't" : "things aren't"} ready yet. Start with the first one.` : broken.length ? "Everything you need works. Something extra has a problem." : "Everything you need works."}</Helper>
        <List title="Do these first" onNew={fresh} add={add} items={needed} /><List title="Ready" onNew={fresh} add={add} items={all.filter((c) => c.must && !needed.includes(c))} /><List title="Extras" onNew={fresh} add={add} items={rest} />
        <div className="mt-8"><Push kind="plain" busy={busy} onClick={look}>Check again</Push></div></> : !error && <Push onClick={look}>Check now</Push>}
    <Oops text={error} />{error && !r && <div className="mt-6"><Push kind="plain" busy={busy} onClick={look}>Try again</Push></div>}</div>;
}
