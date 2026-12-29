"use client";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { ActionName } from "@/lib/actions";
import type { Source } from "@/lib/types";

// ---- toasts
type Toast = { id: number; text: string; bad?: boolean };
const ToastCtx = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toasts({ children }: { children: ReactNode }) {
  const [list, set] = useState<Toast[]>([]);
  const push = useCallback((text: string, bad?: boolean) => { const id = Date.now() + Math.random(); set((l) => [...l.slice(-2), { id, text, bad }]); setTimeout(() => set((l) => l.filter((t) => t.id !== id)), bad ? 9000 : 4500); }, []);
  return <ToastCtx.Provider value={push}>{children}
    <div className="fixed z-50 top-[calc(1rem+env(safe-area-inset-top))] inset-x-4 sm:left-auto sm:right-6 sm:w-96 grid gap-2 pointer-events-none" role="status" aria-live="polite">
      {list.map((t) => <div key={t.id} className={`toast pointer-events-auto rounded-[16px] bg-raise border border-[#33407c] px-4 py-3.5 flex gap-3 items-start shadow-[0_20px_50px_-10px_rgb(0_0_0/.7)]`}><span className={`grid place-items-center w-7 h-7 -my-0.5 rounded-full flex-none ${t.bad ? "bg-bad/15 text-bad" : "bg-good/15 text-good"}`}><Icon name={t.bad ? "alert" : "check"} className={t.bad ? "" : "tick"} /></span><p className="flex-1 text-[.95rem]">{t.text}</p><button aria-label="Dismiss" onClick={() => set((l) => l.filter((x) => x.id !== t.id))}><Icon name="x" /></button></div>)}
    </div></ToastCtx.Provider>;
}

// ---- talking to the server
/** Set by the frame: which store this page was drawn for. */
export const storeHeader = (): Record<string, string> => { const s = (globalThis as { dgStore?: string }).dgStore; return s ? { "X-Store": s } : {}; };
export async function callAction<T = any>(name: ActionName, input: unknown = {}): Promise<T> {
  let r: Response; const from = Date.now();
  try { r = await fetch(`/api/actions/${name}`, { method: "POST", headers: { "Content-Type": "application/json", ...storeHeader() }, body: JSON.stringify(input) }); }
  catch { if (Date.now() - from > 25_000 && navigator.onLine) throw new Error("This is taking long, but it may still finish by itself. Wait a minute, then open this page again."); throw new Error("You appear to be offline. Check your connection and try again."); }
  const j = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error(j?.error?.message ?? "Something went wrong. Try again.") as Error & { code?: string }; e.code = j?.error?.code; throw e; }
  return j.data;
}
/** Runs an action, shows the outcome, and refreshes the page data. `busy` names the action in flight. */
export function useAction() {
  const router = useRouter(), toast = useToast(), [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async <T = any,>(name: ActionName, input: unknown = {}, o: { done?: string | ((r: T) => string); key?: string } = {}): Promise<T | null> => {
    setBusy(o.key ?? name);
    try { const r = await callAction<T>(name, input); if (o.done) toast(typeof o.done === "function" ? o.done(r) : o.done); router.refresh(); return r; }
    catch (e) { toast((e as Error).message, true); router.refresh(); return null; }
    finally { setBusy(null); }
  }, [router, toast]);
  return { run, busy };
}

// ---- small pieces
const paths: Record<string, string> = {
  link: "M10 14a4 4 0 005.700 0l3-3a4 4 0 00-5.700-5.700l-1 1M14 10a4 4 0 00-5.700 0l-3 3a4 4 0 005.700 5.700l1-1", user: "M12 4a4 4 0 100 8 4 4 0 000-8zM5 20c.6-3.6 3.4-5.5 7-5.5s6.400 1.900 7 5.500", grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z", tag: "M4 4h8l8 8-8 8-8-8zM8.500 8.500v.01", film: "M4 5h16v14H4zM10 9l5 3-5 3z", coin: "M12 4a8 8 0 100 16 8 8 0 000-16zM14.500 9.500c-.5-.8-1.400-1.200-2.500-1.200-1.400 0-2.500.7-2.500 1.800 0 2.600 5 1.200 5 3.800 0 1.100-1.100 1.800-2.500 1.800-1.100 0-2-.4-2.500-1.200M12 7v10",
  mic: "M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3zM6 11a6 6 0 0012 0M12 17v4", send: "M12 19V5M6 11l6-6 6 6", talk: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4", clock: "M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4.5l3 2", left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z", search: "M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l4.5 4.5", chat: "M4 5h16v11H9l-5 4z", shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5",
  store: "M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9c0 3 4 3 4 0 0 3 4 3 4 0 0 3 4 3 4 0 0 3 4 3 4 0M10 20v-5h4v5", video: "M3 6h12v12H3zM15 10l6-3v10l-6-3", megaphone: "M4 10v4h3l9 5V5L7 10zM19 9a4 4 0 010 6", box: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  gear: "M4 7h10M18 7h2M4 17h2M10 17h10M16 4.5v5M8 14.5v5", menu: "M4 7h16M4 12h16M4 17h16", x: "M6 6l12 12M18 6L6 18", check: "M5 12.5l4.5 4.5L19 7.5", alert: "M12 4l9 16H3zM12 10v4M12 17v.5", stop: "M8 3h8l5 5v8l-5 5H8l-5-5V8zM9.5 9.5h5v5h-5z", plus: "M12 5v14M5 12h14", play: "M7 5l11 7-11 7z", up: "M7 14l5-5 5 5", down: "M7 10l5 5 5-5", out: "M14 4h6v6M20 4l-9 9M10 5H4v15h15v-6", trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
};
export const Icon = ({ name, className = "" }: { name: string; className?: string }) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`flex-none ${className}`} aria-hidden="true"><path d={paths[name]} /></svg>;
export const Spinner = () => <svg viewBox="0 0 24 24" width="18" height="18" className="spin flex-none" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="3" opacity=".3" /><path d="M21 12a9 9 0 00-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>;
export function Btn({ kind = "line", busy, children, className = "", ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "main" | "line" | "text" | "stop"; busy?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy || undefined} className={`btn btn-${kind} ${className}`}>{busy && <Spinner />}{children}</button>;
}
export function PageHead({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 mb-7"><div className="max-w-2xl"><h1 className="text-[1.8rem] sm:text-[2.2rem]">{title}</h1>{children && <p className="text-soft mt-1.5">{children}</p>}</div>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</header>;
}
export function Panel({ title, note, actions, children, className = "", flush }: { title?: string; note?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return <section className={`panel min-w-0 ${flush ? "overflow-hidden" : "p-5 sm:p-6"} ${className}`}>{(title || actions) && <div className={`flex flex-wrap items-start justify-between gap-3 ${flush ? "p-5 sm:px-6 border-b border-line" : "mb-4"}`}><div>{title && <h2 className="text-[1.12rem]">{title}</h2>}{note && <p className="text-soft text-sm mt-0.5">{note}</p>}</div>{actions}</div>}{children}</section>;
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) { return <div className="px-5 py-14 text-center"><img src={(globalThis as { dgArt?: Record<string, string> }).dgArt?.any ?? "/art/any.webp"} alt="" width={84} height={84} className="mx-auto mb-4 opacity-90" /><h3 className="text-lg">{title}</h3>{children && <p className="text-soft mt-1.5 max-w-md mx-auto">{children}</p>}{action && <div className="mt-5 flex justify-center gap-2 flex-wrap">{action}</div>}</div>; }
const tones = { plain: "bg-raise text-soft", violet: "bg-violet/25 text-lilac", good: "bg-good/15 text-good", warn: "bg-warn/15 text-warn", bad: "bg-bad/15 text-bad", info: "bg-sky/15 text-sky" };
export const Tag = ({ tone = "plain", children, title }: { tone?: keyof typeof tones; children: ReactNode; title?: string }) => <span title={title} className={`inline-block rounded-full px-2.5 py-0.5 text-[.82rem] font-medium whitespace-nowrap ${tones[tone]}`}>{children}</span>;
/** Says where a number came from. Shown wherever the data might be mistaken for verified fact. */
export function SourceTag({ source }: { source: Source | string }) {
  const m: Record<string, [string, keyof typeof tones, string]> = { demo: ["Sample", "warn", "Invented example. Not real market data."], ai_estimate: ["Estimate", "violet", "Gathered by AI from web pages. Confirm before relying on it."], supplier_api: ["Supplier data", "good", "Cost read from the supplier's own system."], shopify: ["From Shopify", "good", "Synced from your store."], manual: ["Entered by you", "plain", "Typed in by someone in this workspace."] };
  const [l, t, h] = m[source] ?? m.manual; return <Tag tone={t} title={h}>{l}</Tag>;
}
export const ByTag = ({ provider }: { provider?: string }) => provider && provider !== "demo" ? <Tag tone="violet">Written by AI</Tag> : <Tag tone="warn" title="Filled from a fixed template because no AI key is set.">Demo template</Tag>;

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) { const id = useId(); return <div className="min-w-0"><label htmlFor={id} className="block text-[.92rem] font-medium mb-1.5">{label}</label>{children(id)}{hint && <p className="text-soft text-sm mt-1">{hint}</p>}</div>; }
export const Input = ({ label, hint, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode }) => <Field label={label} hint={hint}>{(id) => <input id={id} className="field" {...p} />}</Field>;
/** A password box with a "Show" button, because typing blind on a phone is hard. */
export function Password({ label, hint, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode }) { const [show, set] = useState(false); return <Field label={label} hint={hint}>{(id) => <div className="relative"><input id={id} className="field !pr-20" required maxLength={72} {...p} type={show ? "text" : "password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} /><button type="button" className="absolute right-1.5 inset-y-0 px-3 text-soft hover:text-ink text-[.92rem]" aria-pressed={show} aria-label={show ? "Hide password" : "Show password"} onClick={() => set(!show)}>{show ? "Hide" : "Show"}</button></div>}</Field>; }
export const Area = ({ label, hint, ...p }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: ReactNode }) => <Field label={label} hint={hint}>{(id) => <textarea id={id} className="field" {...p} />}</Field>;
export const Select = ({ label, hint, children, ...p }: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: ReactNode }) => <Field label={label} hint={hint}>{(id) => <select id={id} className="field" {...p}>{children}</select>}</Field>;
/** Saves when the picker closes. iPhones report a date as soon as the wheel opens, before one is chosen. */
export function DateInput({ value, onSave, ...p }: { label: string; value: string; min?: string; onSave: (v: string) => void }) {
  const [v, set] = useState(value), [was, setWas] = useState(value); if (was !== value) { setWas(value); set(value); }
  return <Input {...p} type="date" value={v} onChange={(e) => set(e.target.value)} onBlur={() => v !== value && onSave(v)} />;
}
export const formData = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current!; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} onClose={onClose} aria-labelledby={id} onClick={(e) => e.target === ref.current && onClose()} className={`panel w-[calc(100vw-2rem)] ${wide ? "max-w-3xl" : "max-w-lg"} max-h-[88dvh] overflow-y-auto`}>
    {open && <div className="p-6 sm:p-7"><div className="flex justify-between items-start gap-4 mb-4"><h2 id={id} className="text-[1.45rem]">{title}</h2><button onClick={onClose} aria-label="Close" className="grid place-items-center w-10 h-10 -m-1.5 rounded-full bg-raise text-soft hover:text-ink flex-none"><Icon name="x" /></button></div>{children}</div>}</dialog>;
}
/** A button that asks first. Used for anything that deletes. */
export function ConfirmBtn({ children, title, body, confirm, onConfirm, kind = "text", busy }: { children: ReactNode; title: string; body: string; confirm: string; onConfirm: () => unknown; kind?: "text" | "line" | "stop"; busy?: boolean }) {
  const [open, set] = useState(false);
  return <><Btn kind={kind} busy={busy} onClick={() => set(true)}>{children}</Btn><Modal open={open} onClose={() => set(false)} title={title}><p className="text-soft">{body}</p><div className="flex justify-end gap-2 mt-6"><Btn onClick={() => set(false)}>Keep it</Btn><Btn kind="stop" onClick={async () => { set(false); await onConfirm(); }}>{confirm}</Btn></div></Modal></>;
}
export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: [T, string][]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const b = box.current, on = b?.querySelector<HTMLElement>("[aria-pressed=true]"); if (b && on) b.scrollLeft = on.offsetLeft - b.offsetLeft - (b.clientWidth - on.offsetWidth) / 2; }, [value]);
  return <div ref={box} role="group" aria-label={label} className="flex gap-1 overflow-x-auto mb-6 p-1 rounded-[14px] bg-panel border border-line w-fit max-w-full">{items.map(([k, l]) => <button key={k} aria-pressed={value === k} onClick={() => onChange(k)} className={`px-4 min-h-10 rounded-[10px] whitespace-nowrap font-medium transition-colors ${value === k ? "bg-raise text-ink shadow-[inset_0_0_0_1px_#33407c]" : "text-soft hover:text-ink"}`}>{l}</button>)}</div>;
}
export function CopyBtn({ text }: { text: string }) { const toast = useToast(); return <Btn kind="text" onClick={() => navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("Your browser blocked copying. Select the text instead.", true))}>Copy</Btn>; }

// ---- table: sort, search, page
export interface Col<R> { key: string; label: string; right?: boolean; sort?: (r: R) => string | number; cell: (r: R) => ReactNode }
export function DataTable<R extends { id: string }>({ rows, cols, search, empty, filters, initialSort, caption }: { rows: R[]; cols: Col<R>[]; search?: (r: R) => string; empty: ReactNode; filters?: ReactNode; initialSort?: [string, 1 | -1]; caption: string }) {
  const [q, setQ] = useState(""), [s, setS] = useState<[string, 1 | -1] | null>(initialSort ?? null), [n, setN] = useState(25);
  const shown = useMemo(() => {
    let r = q && search ? rows.filter((x) => search(x).toLowerCase().includes(q.toLowerCase())) : rows; const f = s && cols.find((c) => c.key === s[0])?.sort;
    if (f && s) r = [...r].sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * s[1]; }); return r;
  }, [rows, q, s, cols, search]);
  const sortable = cols.filter((c) => c.sort);
  return <div>{(search || filters) && <div className="flex flex-wrap gap-2 p-3 sm:px-4 border-b border-line">{search && <input type="search" aria-label={`Search ${caption}`} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className="field !w-auto flex-1 min-w-40 max-w-sm" />}{filters}
    {sortable.length > 0 && <select aria-label="Sort by" className="field !w-auto min-[761px]:hidden" value={s ? `${s[0]}|${s[1]}` : ""} onChange={(e) => { const [k, d] = e.target.value.split("|"); setS(k ? [k, Number(d) as 1 | -1] : null); }}><option value="">Sort by</option>{sortable.flatMap((c) => [<option key={c.key + 1} value={`${c.key}|-1`}>{c.label}, high to low</option>, <option key={c.key + 2} value={`${c.key}|1`}>{c.label}, low to high</option>])}</select>}</div>}
    {shown.length === 0 ? (rows.length ? <Empty title="No matches">Try a different search or filter.</Empty> : empty) : <table className="table"><caption className="sr-only">{caption}</caption><thead><tr>{cols.map((c) => <th key={c.key} scope="col" className={c.right ? "r" : ""} aria-sort={s?.[0] === c.key ? (s[1] === 1 ? "ascending" : "descending") : undefined}>{c.sort ? <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setS([c.key, s?.[0] === c.key ? ((s[1] * -1) as 1 | -1) : -1])}>{c.label}{s?.[0] === c.key && <Icon name={s[1] === 1 ? "up" : "down"} className="!w-4 !h-4" />}</button> : c.label || <span className="sr-only">Actions</span>}</th>)}</tr></thead>
      <tbody>{shown.slice(0, n).map((r) => <tr key={r.id}>{cols.map((c, i) => <td key={c.key} data-label={c.label} className={`${c.right ? "r num" : ""} ${i === 0 ? "lead" : ""}`}>{c.cell(r)}</td>)}</tr>)}</tbody></table>}
    {shown.length > n && <div className="p-3 text-center border-t border-line"><Btn kind="text" onClick={() => setN(n + 50)}>Show more ({shown.length - n} left)</Btn></div>}</div>;
}
