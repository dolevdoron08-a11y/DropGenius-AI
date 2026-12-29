import type { Order, Product } from "../types";
/** Sales for a stretch of days, next to the stretch just before it. Pure sums over real orders. What can't be known is listed, never guessed. */
export const PERIODS = ["today", "yesterday", "last_7_days", "last_30_days", "this_month", "last_month", "last_90_days", "this_year"] as const;
export type Period = (typeof PERIODS)[number];
const DAY = 864e5, two = (n: number) => String(n).padStart(2, "0"), r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const dayIn = (tz: string, d: Date) => { const f = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d).map((p) => [p.type, p.value])); return `${f.year}-${f.month}-${f.day}`; };
const add = (day: string, n: number) => new Date(Date.parse(day + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10), span = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / DAY) + 1;

/** First and last day of a period, and of the fair comparison before it (the same number of days). */
export function range(p: Period | { from: string; to: string }, today: string) {
  const [y, m] = today.split("-").map(Number), first = `${y}-${two(m)}-01`, prevFirst = m === 1 ? `${y - 1}-12-01` : `${y}-${two(m - 1)}-01`;
  if (p === "this_month") { const n = span(first, today), end = add(prevFirst, n - 1), cap = add(first, -1); return { from: first, to: today, prevFrom: prevFirst, prevTo: end > cap ? cap : end }; }
  if (p === "last_month") { const to = add(first, -1), before = m <= 2 ? `${y - 1}-${two(m + 10)}-01` : `${y}-${two(m - 2)}-01`; return { from: prevFirst, to, prevFrom: before, prevTo: add(prevFirst, -1) }; }
  if (p === "this_year") return { from: `${y}-01-01`, to: today, prevFrom: `${y - 1}-01-01`, prevTo: today.slice(5) === "02-29" ? `${y - 1}-02-28` : `${y - 1}${today.slice(4)}` };
  const back = { today: 1, yesterday: 1, last_7_days: 7, last_30_days: 30, last_90_days: 90 }, to = typeof p === "object" ? p.to : p === "yesterday" ? add(today, -1) : today, from = typeof p === "object" ? p.from : add(to, 1 - back[p as keyof typeof back]), n = span(from, to);
  return { from, to, prevFrom: add(from, -n), prevTo: add(from, -1) };
}
function sum(l: Order[]) {
  const sales = l.reduce((a, o) => a + Number(o.total) - Number(o.refunded_total), 0), costed = l.filter((o) => o.cost_total !== null);
  return {
    orders: l.length, sales: r2(sales), refunds: r2(l.reduce((a, o) => a + Number(o.refunded_total), 0)), average_order: l.length ? r2(sales / l.length) : null,
    /** After product, delivery and an estimated card fee. Only orders whose cost is known are counted. */
    profit_before_ads: costed.length ? r2(costed.reduce((a, o) => a + (Number(o.total) - Number(o.refunded_total)) - Number(o.total) * 0.029 - 0.3 - Number(o.cost_total), 0)) : null,
    orders_without_a_known_cost: l.length - costed.length,
  };
}
export function salesReport(all: Order[], products: Product[], opts: { period: Period | { from: string; to: string }; tz: string; currency: string; now?: Date }) {
  const day = (o: Order) => dayIn(opts.tz, new Date(o.placed_at)), today = dayIn(opts.tz, opts.now ?? new Date()), r = range(opts.period, today), live = all.filter((o) => o.status !== "cancelled"), mine = live.filter((o) => o.currency === opts.currency);
  const within = (a: string, b: string) => mine.filter((o) => { const d = day(o); return d >= a && d <= b; }), cur = within(r.from, r.to), prev = within(r.prevFrom, r.prevTo), oldest = mine.reduce((a, o) => { const d = day(o); return !a || d < a ? d : a; }, "");
  const byProduct = (l: Order[]) => { const m = new Map<string, { product: string; units: number; sales: number }>(); for (const o of l) for (const i of o.line_items) { const k = i.product_id ?? i.title, e = m.get(k) ?? { product: products.find((p) => p.id === i.product_id)?.title ?? i.title, units: 0, sales: 0 }; e.units += i.quantity; e.sales = r2(e.sales + i.quantity * i.unit_price); m.set(k, e); } return m; };
  const a = byProduct(cur), b = byProduct(prev), n = span(r.from, r.to), step = n <= 14 ? 1 : n <= 100 ? 7 : 30, series: { from: string; to: string; orders: number; sales: number }[] = [];
  for (let d = r.from; d <= r.to; d = add(d, step)) { const e = add(d, step - 1) > r.to ? r.to : add(d, step - 1), l = cur.filter((o) => { const x = day(o); return x >= d && x <= e; }); series.push({ from: d, to: e, orders: l.length, sales: r2(l.reduce((q, o) => q + Number(o.total) - Number(o.refunded_total), 0)) }); }
  const countries = new Map<string, number>(); for (const o of cur) countries.set(o.shipping_country ?? "unknown", (countries.get(o.shipping_country ?? "unknown") ?? 0) + 1);
  return {
    currency: opts.currency, from: r.from, to: r.to, now: sum(cur), before: oldest && oldest <= r.prevFrom ? { from: r.prevFrom, to: r.prevTo, ...sum(prev) } : null, comparison_note: oldest && oldest <= r.prevFrom ? null : "There aren't enough older orders for a fair comparison.",
    by_product: [...new Set([...a.keys(), ...b.keys()])].map((k) => ({ product: (a.get(k) ?? b.get(k))!.product, units: a.get(k)?.units ?? 0, sales: a.get(k)?.sales ?? 0, units_before: b.get(k)?.units ?? 0, sales_before: b.get(k)?.sales ?? 0 })).sort((x, y) => y.sales - x.sales).slice(0, 15),
    by_country: Object.fromEntries([...countries].sort((x, y) => y[1] - x[1]).slice(0, 10)), over_time: series, cancelled: all.length - live.length, orders_in_other_currencies: live.length - mine.length, includes_practice_orders: cur.some((o) => o.is_demo),
  };
}
