import type { AutopilotSettings, Order } from "../types";
import type { Address } from "./ports";
/** Every reason the autopilot can stop, in everyday words. `ok` is what a "do it anyway" button says; without one, the only way on is to fix it. */
export const HOLDS: Record<string, { ok?: string }> = {
  suspicious: { ok: "I trust this order" }, many: { ok: "That's right, send it" }, over: { ok: "Buy it anyway" }, loss: { ok: "Buy it anyway" }, slow: { ok: "Slow is OK" }, price_up: { ok: "Buy it anyway" },
  payment: {}, money_back: {}, address: {}, unlinked: {}, option: {}, stock: {}, nowhere: {}, rate: {}, balance: {}, refused: {}, supplier_cancelled: {}, supplier_down: {}, unclear: {}, too_big: {}, store: {}, customer_cancelled: {}, asked_refund: { ok: "Send it anyway" }, asked_change: { ok: "Send it anyway" }, test_order: {},
};
/** Every hold a person may wave through maps to the check it switches off for that one order. */
export const canAllow = (code: string | null) => !!code && !!HOLDS[code]?.ok;

export const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
export const first = (o: Pick<Order, "customer_name">) => o.customer_name?.trim().split(/\s+/)[0] || "the customer";
const NO_ZIP = new Set(["AE", "AG", "AO", "AW", "BF", "BI", "BJ", "BO", "BS", "BW", "BZ", "CD", "CF", "CG", "CI", "CM", "DJ", "DM", "ER", "FJ", "GA", "GD", "GH", "GM", "GN", "GQ", "GY", "HK", "IE", "JM", "KE", "KI", "KM", "KN", "LC", "ML", "MO", "MR", "MW", "NR", "PA", "QA", "RW", "SB", "SC", "SL", "SO", "SR", "ST", "SY", "TD", "TG", "TO", "TT", "TV", "UG", "VU", "YE", "ZW"]);
export function addressProblem(a: Address | null) {
  if (!a) return "There's no delivery address";
  const miss = [["name", a.name], ["street", a.address1], ["town", a.city], ["country", a.country_code]].filter(([, v]) => !v?.trim()).map(([k]) => k);
  if (!a.zip.trim() && !NO_ZIP.has(a.country_code)) miss.push("postcode");
  return miss.length ? `The delivery address is missing the ${miss.join(" and ")}` : null;
}
/** Customer money left after the supplier and the card fee, in US dollars. Null when it can't be worked out. */
export function leftOver(total: number, refunded: number, currency: string, cost: number, s: Pick<AutopilotSettings, "usd_rate">) {
  const rate = currency === "USD" ? 1 : Number(s.usd_rate) || null; if (!rate) return null;
  return Math.round(((total - refunded) * (1 - 0.029) / rate - 0.3 - cost) * 100) / 100;
}
