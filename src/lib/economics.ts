/** Unit economics. Pure functions: used by the server, the UI and the tests. */
export interface Costs { price: number; unit_cost: number; shipping_cost: number; fee_percent: number; fee_fixed: number; ad_cost: number }
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function economics(c: Costs) {
  const fees = c.price > 0 ? round2((c.price * c.fee_percent) / 100 + c.fee_fixed) : 0;
  const landed = round2(c.unit_cost + c.shipping_cost);
  const beforeAds = round2(c.price - landed - fees);
  const profit = round2(beforeAds - c.ad_cost);
  return {
    fees, landed, beforeAds, profit,
    margin: c.price > 0 ? (profit / c.price) * 100 : 0,
    /** Ad revenue needed per ad dollar just to break even. */
    breakEvenRoas: beforeAds > 0 ? c.price / beforeAds : null,
  };
}

/** Lowest price that reaches the target margin after every cost, ending in .99. Null when impossible. */
export function priceForMargin(c: Omit<Costs, "price">, targetMargin: number): number | null {
  const share = 1 - c.fee_percent / 100 - targetMargin / 100;
  if (share <= 0) return null;
  const raw = (c.unit_cost + c.shipping_cost + c.fee_fixed + c.ad_cost) / share;
  const p = Math.ceil(raw - 0.99) + 0.99;
  return round2(Math.max(p, 0.99));
}

const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
export interface ScoreInput extends Costs { ship_days_max: number | null; competitors: { price: number }[]; quotes: number }

/**
 * Opportunity score, 0-100. It rates economics and logistics from the numbers on file.
 * It does NOT measure demand: no data source here can verify that.
 */
export function opportunityScore(p: ScoreInput) {
  const e = economics(p);
  const prices = p.competitors.map((c) => c.price).filter((n) => n > 0);
  const avg = prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null;
  const known = p.price > 0 && p.unit_cost > 0;
  const parts = [
    { label: "Profit margin", max: 40, points: known ? clamp(e.margin / 35) * 40 : 0, why: known ? `${e.margin.toFixed(0)}% after ads (35% or more earns full points)` : "Add a price and unit cost" },
    { label: "Profit per order", max: 20, points: known ? clamp(e.profit / 15) * 20 : 0, why: known ? `$${e.profit.toFixed(2)} per order ($15 or more earns full points)` : "Add a price and unit cost" },
    { label: "Delivery speed", max: 15, points: p.ship_days_max ? clamp((30 - p.ship_days_max) / 23) * 15 : 0, why: p.ship_days_max ? `Up to ${p.ship_days_max} days (7 or fewer earns full points)` : "No delivery time on file" },
    { label: "Price position", max: 15, points: avg && p.price ? clamp((avg * 1.3 - p.price) / (avg * 0.4)) * 15 : 0, why: avg ? `Competitors average $${avg.toFixed(2)}` : "No competitor prices on file" },
    { label: "Supplier choice", max: 10, points: clamp(p.quotes / 3) * 10, why: `${p.quotes} supplier quote${p.quotes === 1 ? "" : "s"} (3 earns full points)` },
  ].map((x) => ({ ...x, points: Math.round(x.points) }));
  return { total: parts.reduce((a, b) => a + b.points, 0), parts };
}
