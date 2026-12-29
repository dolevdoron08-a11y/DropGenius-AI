import { economics, priceForMargin, round2 } from "./economics";
import type { SupplierDetail, SupplierHit } from "./integrations/suppliers";
import type { Product } from "./types";

/** "United States", "US", "uk" and so on become the two letters a carrier needs. Null for "Europe" or "Worldwide". */
export function countryCode(market: string | null | undefined): string | null {
  const m = (market ?? "").trim(), low = m.toLowerCase().replace(/^the /, ""); if (!m) return null;
  const short: Record<string, string> = { uk: "GB", usa: "US", "u.s.": "US", "u.s.a.": "US", america: "US", "united states of america": "US", england: "GB", scotland: "GB", britain: "GB", "great britain": "GB", holland: "NL", uae: "AE" }; if (short[low]) return short[low];
  const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  if (/^[a-z]{2}$/i.test(m)) return names.of(m.toUpperCase()) && !["EU", "UN", "ZZ"].includes(m.toUpperCase()) ? m.toUpperCase() : null;
  for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) { const c = String.fromCharCode(a, b); if (names.of(c)?.toLowerCase() === low && !["EU", "UN", "ZZ"].includes(c)) return new Intl.Locale(`und-${c}`).region ?? c; } // old codes, like East Germany's DD, become today's
  return null;
}
/** Until real ads have run, this is a guess, and every screen says so. In dollars, for one sale. */
export const AD_GUESS = 5;

/** Turns what the supplier really answered into numbers for one product. Nothing here is estimated except the ads, and that is named. */
export function work(h: SupplierHit, d: SupplierDetail | null, rate: number) {
  const cost = { unit_cost: round2((d?.unit_cost ?? h.unit_cost) * rate), shipping_cost: d?.ship ? round2(d.ship.price * rate) : 0, fee_percent: 2.9, fee_fixed: 0.3, ad_cost: round2(AD_GUESS * rate) };
  return { ...cost, price: priceForMargin(cost, 30) ?? 0, ship_days_max: d?.ship?.days ?? null };
}
/** Reasons for and against, each one read straight from the supplier's answer or the sum above. Never a claim about demand. */
export function reasons(p: Pick<Product, "price" | "unit_cost" | "shipping_cost" | "fee_percent" | "fee_fixed" | "ad_cost">, h: SupplierHit, d: SupplierDetail | null, o: { market: string; cash: (n: number) => string }) {
  const good: string[] = [], bad: string[] = [], e = economics(p);
  if (d?.ship) good.push(`At ${o.cash(p.price)} you'd keep about ${o.cash(e.profit)} each. That's after the item (${o.cash(p.unit_cost)}), sending it (${o.cash(p.shipping_cost)}), card fees and ${o.cash(p.ad_cost)} for ads. The ads part is my guess.`); else bad.push(`CJdropshipping gave no price for sending this to ${o.market}, so the real cost is higher than shown.`);
  if (d?.ship?.days) (d.ship.days <= 12 ? good : bad).push(`It takes up to ${d.ship.days} days to reach ${o.market}.`);
  if (d && d.near > 0) good.push(`${d.near.toLocaleString("en-US")} are already stored in ${o.market}.`);
  if (d) (d.stock >= 100 ? good : bad).push(d.stock ? `${d.stock.toLocaleString("en-US")} in stock at the seller.` : "Sold out at the seller right now.");
  if (h.listed !== null) (h.listed <= 500 ? good : bad).push(h.listed ? `${h.listed.toLocaleString("en-US")} other shops have it on their list at CJdropshipping${h.listed > 500 ? ", so many people may already sell it" : ""}.` : "No other shop has it on their list at CJdropshipping yet.");
  if (d && d.versions > 1) bad.push(`It comes in ${d.versions} kinds. I counted with the one that costs the most.`);
  bad.push("I can't measure how many people will want it. Order one yourself before you spend money on ads.");
  return { good, bad };
}
