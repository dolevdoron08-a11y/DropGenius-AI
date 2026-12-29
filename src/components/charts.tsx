"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { economics, type Costs } from "@/lib/economics";
import { date, money } from "./format";

const PARTS = [["cost", "Product"], ["ship", "Shipping"], ["fees", "Payment fees"], ["ads", "Ads"], ["keep", "You keep"]] as const;
export const PriceLegend = () => <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-soft">{PARTS.map(([k, l]) => <li key={k} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: `var(--s-${k})` }} />{l}</li>)}</ul>;
/** The signature view: where each dollar of the price goes. */
export function PriceBar({ c, currency = "USD", tall }: { c: Costs; currency?: string; tall?: boolean }) {
  const e = economics(c), v = { cost: Number(c.unit_cost), ship: Number(c.shipping_cost), fees: e.fees, ads: Number(c.ad_cost), keep: Math.max(0, e.profit) };
  const sum = Object.values(v).reduce((a, b) => a + b, 0), label = PARTS.map(([k, l]) => `${l} ${money(v[k], currency)}`).join(", ");
  if (!sum) return <div className={`${tall ? "h-9" : "h-3"} rounded bg-raise`} title="Add a price and costs" />;
  return <div className={`flex gap-[2px] w-full ${tall ? "h-9" : "h-3"}`} role="img" aria-label={e.profit < 0 ? `${label}. Costs exceed the price by ${money(-e.profit, currency)}` : label}>
    {PARTS.map(([k, l]) => v[k] > 0 && <div key={k} title={`${l}: ${money(v[k], currency)}`} style={{ flexGrow: v[k], flexBasis: 0, background: `var(--s-${k})`, minWidth: 3 }} className="first:rounded-l last:rounded-r transition-[flex-grow] duration-200" />)}</div>;
}

const nice = (m: number) => { if (m <= 0) return 1; const p = 10 ** Math.floor(Math.log10(m)), s = m / p; return (s <= 1 ? 1 : s <= 2 ? 2 : s <= 4 ? 4 : s <= 5 ? 5 : 10) * p; };
/** Daily revenue. Hover, drag or use the arrow keys to read a day. */
export function RevenueChart({ data, currency }: { data: { date: string; value: number; orders: number }[]; currency: string }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(640), [at, setAt] = useState<number | null>(null), [table, setTable] = useState(false);
  useLayoutEffect(() => { const o = new ResizeObserver(([e]) => setW(e.contentRect.width)); if (box.current) { setW(box.current.clientWidth || 640); o.observe(box.current); } return () => o.disconnect(); }, [table]);
  const H = 220, L = 46, R = 10, T = 12, B = 26, top = nice(Math.max(...data.map((d) => d.value))), x = (i: number) => L + (i * (w - L - R)) / (data.length - 1), y = (v: number) => T + (1 - v / top) * (H - T - B);
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join(""), every = Math.ceil(data.length / Math.max(2, Math.floor(w / 95)));
  const point = (cx: number) => { const r = box.current!.getBoundingClientRect(); setAt(Math.max(0, Math.min(data.length - 1, Math.round(((cx - r.left - L) / (w - L - R)) * (data.length - 1))))); };
  const d = at === null ? null : data[at];
  return <div>
    <div className="flex justify-end -mt-2 mb-1"><button className="btn-text text-sm" onClick={() => { setTable(!table); setAt(null); }}>{table ? "Show chart" : "Show as table"}</button></div>
    {table ? <div className="max-h-56 overflow-y-auto"><table className="w-full text-sm num"><thead><tr className="text-soft text-left"><th className="font-medium py-1">Day</th><th className="font-medium text-right">Revenue</th><th className="font-medium text-right">Orders</th></tr></thead><tbody>{data.map((r) => <tr key={r.date} className="border-t border-line"><td className="py-1">{date(r.date)}</td><td className="text-right">{money(r.value, currency)}</td><td className="text-right">{r.orders}</td></tr>)}</tbody></table></div>
    : <div ref={box} className="relative overflow-x-clip select-none touch-pan-y" tabIndex={0} role="img" aria-label={`Daily revenue, ${date(data[0].date)} to ${date(data[data.length - 1].date)}. Use the arrow keys to read each day, or show it as a table.`} onPointerMove={(e) => point(e.clientX)} onPointerDown={(e) => point(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={(e) => { const m = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (m) { e.preventDefault(); setAt((a) => Math.max(0, Math.min(data.length - 1, (a ?? data.length - (m === 1 ? 1 : 0)) + m))); } }}>
      <svg width={w} height={H} className="block">
        {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={w - R} y1={y(top * f)} y2={y(top * f)} stroke="var(--color-line)" /><text x={L - 8} y={y(top * f) + 4} textAnchor="end" fontSize="12" fill="var(--color-soft)">{money(top * f, currency, true).replace(/\.0+(?=\D|$)/, "")}</text></g>)}
        {data.map((r, i) => i % every === 0 && <text key={r.date} x={x(i)} y={H - 6} fontSize="12" fill="var(--color-soft)" textAnchor={i === 0 ? "start" : i > data.length - every * 0.6 ? "end" : "middle"}>{date(r.date)}</text>)}
        <path d={`${line}L${x(data.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill="var(--s-fees)" opacity=".16" /><path d={line} fill="none" stroke="var(--s-fees)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {d && at !== null && <><line x1={x(at)} x2={x(at)} y1={T} y2={y(0)} stroke="var(--color-soft)" /><circle cx={x(at)} cy={y(d.value)} r="5" fill="var(--s-fees)" stroke="var(--color-panel)" strokeWidth="2" /></>}
      </svg>
      {d && at !== null && <div className="absolute top-0 panel !bg-raise px-3 py-2 text-sm pointer-events-none whitespace-nowrap" style={x(at) > w / 2 ? { right: w - x(at) + 12 } : { left: x(at) + 12 }}><p className="font-semibold num">{money(d.value, currency)}</p><p className="text-soft">{date(d.date)}, {d.orders} order{d.orders === 1 ? "" : "s"}</p></div>}
    </div>}
  </div>;
}
export function BarList({ rows, currency }: { rows: { id: string | null; title: string; revenue: number; units: number }[]; currency: string }) {
  const max = Math.max(...rows.map((r) => r.revenue), 1);
  return <ul className="grid gap-4">{rows.map((r) => <li key={r.id ?? r.title} title={`${r.units} sold`}><div className="flex justify-between gap-3 mb-1.5"><span className="truncate">{r.title}</span><span className="num">{money(r.revenue, currency)}</span></div><div className="h-2 rounded-full" style={{ width: `${Math.max(1, (r.revenue / max) * 100)}%`, background: "var(--s-cost)" }} /></li>)}</ul>;
}
/** The shape of the month, without numbers. The figures next to it carry the meaning. */
export function Spark({ data, className = "" }: { data: number[]; className?: string }) {
  const W = 600, H = 120, top = Math.max(...data, 1), x = (i: number) => (i * W) / Math.max(1, data.length - 1), y = (v: number) => H - 6 - (v / top) * (H - 16);
  const line = data.map((v, i) => { if (!i) return `M0,${y(v).toFixed(1)}`; const m = (x(i - 1) + x(i)) / 2; return `C${m.toFixed(1)},${y(data[i - 1]).toFixed(1)} ${m.toFixed(1)},${y(v).toFixed(1)} ${x(i).toFixed(1)},${y(v).toFixed(1)}`; }).join("");
  return <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={`block w-full ${className}`} aria-hidden="true"><defs><linearGradient id="sp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7c61ff" stopOpacity=".38" /><stop offset="1" stopColor="#7c61ff" stopOpacity="0" /></linearGradient></defs><path d={`${line}L${W},${H}L0,${H}Z`} fill="url(#sp)" /><path d={line} fill="none" stroke="#a594ff" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}
