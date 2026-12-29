import "server-only";
import { settings } from "./autopilot/engine";
import { log, type Ctx } from "./context";
import { round2 } from "./economics";
import { AppError } from "./errors";
import { callExternal } from "./http";
import type { AutopilotSettings } from "./types";

/** What one US dollar is worth, from the central banks' daily rates (Frankfurter, free, no key). */
export async function dollarRate(currency: string): Promise<number> {
  if (currency === "USD") return 1; const r = await callExternal("The exchange rate service", `https://api.frankfurter.dev/v1/latest?${new URLSearchParams({ base: "USD", symbols: currency })}`, { safeToRepeat: true, timeoutMs: 10_000 }), n = Number(r?.rates?.[currency]);
  if (!(n > 0)) throw new AppError(`I couldn't find the exchange rate for ${currency}.`, 502, "rate"); return n;
}
/** The rate to count with. A number the owner typed is never changed; otherwise it's refreshed once a day, and yesterday's is kept if the service is down. */
export async function rateFor(ctx: Ctx): Promise<number> {
  if (ctx.workspace.currency === "USD") return 1; const s: AutopilotSettings = await settings(ctx), old = Number(s.usd_rate) || 0; if (ctx.demo) { if (old) return old; throw new AppError("Fill in the dollar rate first.", 409, "rate"); }
  if (old && (!s.usd_rate_auto || (s.usd_rate_at && Date.now() - Date.parse(s.usd_rate_at) < 24 * 3600_000))) return old;
  try { const n = await dollarRate(ctx.workspace.currency); await ctx.sys.update("autopilot_settings", s.id, { usd_rate: n, usd_rate_at: new Date().toISOString(), usd_rate_auto: true }); return n; }
  catch (e) { if (old && e instanceof AppError) return old; throw new AppError(`Your shop uses ${ctx.workspace.currency}, but sellers charge in US dollars, and I couldn't look up the rate. Try again, or open Orders, then “More rules”, and fill in how much one dollar is.`, 409, "rate"); }
}
/** Starts counting in the store's own currency, and changes the numbers that are already here. Products already in Shopify have the store's prices, so those stay. */
export async function switchCurrency(ctx: Ctx, to: string): Promise<{ changed: number }> {
  const from = ctx.workspace.currency; if (from === to) return { changed: 0 };
  const products = (await ctx.sys.list("products", { eq: { is_demo: false }, limit: 1000 })).filter((p) => !p.external_id && (Number(p.price) > 0 || Number(p.unit_cost) > 0));
  const a = await dollarRate(from), b = to === "USD" ? 1 : await dollarRate(to), k = b / a, x = (n: unknown) => round2(Number(n) * k);
  await ctx.sys.update("workspaces", ctx.workspace.id, { currency: to }); ctx.workspace.currency = to; const s = await settings(ctx); await ctx.sys.update("autopilot_settings", s.id, { usd_rate: to === "USD" ? null : b, usd_rate_at: new Date().toISOString(), usd_rate_auto: true, min_profit: x(s.min_profit) });
  // The owner's limits were typed in the old currency: 40 dollars must not turn into 40 shekels.
  for (const m of await ctx.sys.list("manager_settings", { limit: 1 })) await ctx.sys.update("manager_settings", m.id, { max_price: Math.max(1, Math.round(Number(m.max_price) * k)), min_profit: Math.max(k < 1 ? 0.5 : 1, x(m.min_profit)) });
  for (const p of products) { await ctx.sys.update("products", p.id, { price: x(p.price), unit_cost: x(p.unit_cost), shipping_cost: x(p.shipping_cost), ad_cost: x(p.ad_cost), fee_fixed: x(p.fee_fixed) }); for (const q of await ctx.sys.list("supplier_quotes", { eq: { product_id: p.id } })) await ctx.sys.update("supplier_quotes", q.id, { unit_cost: x(q.unit_cost), shipping_cost: x(q.shipping_cost) }); }
  await log({ sys: ctx.sys }, "workspace.currency", `Now counting in ${to}, like the store${products.length ? `. ${products.length} ${products.length === 1 ? "product was" : "products were"} changed from ${from} at ${k.toFixed(4)}` : ""}`, { actor_type: "system" }); return { changed: products.length };
}
