import type { Campaign, Order, Product } from "./types";
const DAY = 864e5;
export type Metrics = ReturnType<typeof computeMetrics>;
/** All dashboard numbers come from the orders and campaigns on file. Nothing is projected. */
export function computeMetrics(orders: Order[], products: Product[], campaigns: Campaign[], days = 30, now = Date.now()) {
  const today = Math.floor(now / DAY), start = today - days + 1;
  const dayOf = (o: Order) => Math.floor(Date.parse(o.placed_at) / DAY);
  const live = orders.filter((o) => o.status !== "cancelled");
  const cur = live.filter((o) => dayOf(o) >= start && dayOf(o) <= today), prev = live.filter((o) => dayOf(o) >= start - days && dayOf(o) < start);
  const net = (l: Order[]) => l.reduce((a, o) => a + Number(o.total) - Number(o.refunded_total), 0);
  const series = Array.from({ length: days }, (_, i) => ({ date: new Date((start + i) * DAY).toISOString().slice(0, 10), value: 0, orders: 0 }));
  for (const o of cur) { const s = series[dayOf(o) - start]; s.value += Number(o.total) - Number(o.refunded_total); s.orders++; }
  const costed = cur.filter((o) => o.cost_total !== null);
  const by = new Map<string, { id: string | null; title: string; revenue: number; units: number }>();
  for (const o of cur) for (const l of o.line_items.length ? o.line_items : [{ title: products.find((p) => p.id === o.product_id)?.title ?? "Unlisted item", quantity: o.quantity, unit_price: Number(o.total) / o.quantity, product_id: o.product_id }]) {
    const k = l.product_id ?? l.title, e = by.get(k) ?? { id: l.product_id ?? null, title: l.title, revenue: 0, units: 0 };
    e.revenue += l.unit_price * l.quantity; e.units += l.quantity; by.set(k, e);
  }
  return {
    days, revenue: net(cur), previousRevenue: prev.length ? net(prev) : null, orders: cur.length,
    /** Revenue minus product and shipping cost, only for orders whose cost is known. Payment fees and ads are not included. */
    grossProfit: costed.length ? costed.reduce((a, o) => a + Number(o.total) - Number(o.refunded_total) - Number(o.cost_total), 0) : null, uncosted: cur.length - costed.length,
    averageOrder: cur.length ? net(cur) / cur.length : null,
    adSpend: campaigns.reduce((a, c) => a + Number(c.spend), 0), adRevenue: campaigns.reduce((a, c) => a + Number(c.revenue), 0),
    toFulfil: live.filter((o) => ["new", "supplier_approved"].includes(o.status)).length, exceptions: live.filter((o) => o.exception).length,
    lowStock: products.filter((p) => p.status !== "archived" && p.inventory_qty !== null && p.inventory_qty <= p.reorder_point).length,
    series, topProducts: [...by.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5), hasSample: [...orders, ...campaigns].some((x) => x.is_demo),
  };
}
