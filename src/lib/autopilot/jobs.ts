import "server-only";
import { log, type Ctx } from "../context";
import { economics, priceForMargin, round2 } from "../economics";
import { emailConfigured } from "../env";
import { AppError } from "../errors";
import { sendEmail } from "../integrations/email";
import { myStore, syncAll } from "../integrations/shopify-sync";
import type { AutopilotSettings, DailyReport, Order } from "../types";
import { portsFor } from "./connect";
import { advance, alert, clearAlert, enqueue, settings } from "./engine";
import { usd } from "./rules";

const MIN = 60_000, HOUR = 60 * MIN, due = (t: string | null, every: number) => !t || Date.now() - Date.parse(t) >= every;
const said = (e: unknown) => (e instanceof AppError ? e.message : "Something went wrong on my side.");

async function part(ctx: Ctx, key: string, what: string, run: () => Promise<unknown>) {
  try { await run(); await clearAlert(ctx, key); return true; } catch (e) { if (!(e instanceof AppError)) console.error(key, e); await alert(ctx, { key, kind: key, message: `${what} ${said(e)}` }); return false; }
}

/** One round of work for one business. Runs every few minutes, and does only what's due. */
export async function tick(ctx: Ctx, budgetMs = 200_000) {
  const start = Date.now(), s = await settings(ctx), now = new Date().toISOString(), did = { orders: 0, checked: 0 };
  await ctx.sys.update("autopilot_settings", s.id, { last_tick_at: now });
  const w = await ctx.sys.get("workspaces", ctx.workspace.id); if (!w || w.emergency_stop) return did;
  // The store is kept up to date whether or not automatic orders are on.
  const shop = ctx.demo ? null : await myStore(ctx);
  if (shop && shop.status === "connected" && due(shop.checked_at, 10 * MIN) && (await part(ctx, "store_link", "I can't read your Shopify store.", async () => { did.checked = (await syncAll(ctx, Math.min(60_000, budgetMs / 3))).orders; }))) await ctx.sys.update("autopilot_settings", s.id, { last_store_check_at: now });
  if (s.enabled) for (const o of await ctx.sys.list("orders", { eq: { status: "new", autopilot: null }, gte: { placed_at: s.enabled_at! }, limit: 100 })) await enqueue(ctx, o);
  const ready = (await ctx.sys.list("orders", { in: { autopilot: ["queued", "watching", "held"] }, order: "next_run_at", desc: false, limit: 300 })).filter((o) => (o.next_run_at && Date.parse(o.next_run_at) <= Date.now()) || (o.autopilot === "held" && !o.next_run_at && ["cancelled", "refunded"].includes(o.status)));
  for (const o of ready) { if (Date.now() - start > budgetMs) break; await advance(ctx, o.id); did.orders++; }
  if (!s.enabled) return did;
  if (due(s.last_catalog_at, 6 * HOUR) && Date.now() - start < budgetMs) { await part(ctx, "seller_link", "I can't check your seller's stock.", () => syncCatalog(ctx, s)); await ctx.sys.update("autopilot_settings", s.id, { last_catalog_at: now }); }
  await dailyReport(ctx, s).catch((e) => console.error("report", e));
  return did;
}

/** Copies the seller's stock and prices, warns early, and tells the shop what can really be sold. */
export async function syncCatalog(ctx: Ctx, s: AutopilotSettings) {
  const { supplier, store } = portsFor(ctx), links = await ctx.sys.list("supplier_links", { eq: { provider: supplier.id }, order: "position", desc: false, limit: 1000 }), at = new Date().toISOString();
  for (const p of (await ctx.sys.list("products", { limit: 1000 })).filter((x) => x.status !== "archived" && links.some((l) => l.product_id === x.id))) {
    const mine = links.filter((l) => l.product_id === p.id), qty = new Map<string | null, number>();
    for (const l of mine) {
      const v = await supplier.item(ctx, l.supplier_variant_id), stock = v ? Object.values(v.stock).reduce((a, b) => a + b, 0) : 0;
      await ctx.sys.update("supplier_links", l.id, { stock, checked_at: at, ...(v ? { unit_cost: v.price } : {}) });
      if (!v) await alert(ctx, { key: `gone:${l.id}`, kind: "gone", message: `Your seller stopped selling “${p.title}”${mine.length > 1 ? ". I'll use your backup" : ". Pick another seller for it"}`, product_id: p.id }); else await clearAlert(ctx, `gone:${l.id}`);
      if (l.position === 0 || s.use_backups) qty.set(l.store_variant_id, Math.max(qty.get(l.store_variant_id) ?? 0, stock));
      if (v && l === mine[0] && round2(v.price) !== round2(Number(p.unit_cost))) await costChanged(ctx, s, p.id, round2(v.price));
    }
    const total = [...qty.values()].reduce((a, b) => a + b, 0), key = `stock:${p.id}`; await ctx.sys.update("products", p.id, { inventory_qty: Math.min(total, 999_999) });
    if (total === 0) await alert(ctx, { key, kind: "sold_out", message: `“${p.title}” is sold out at your seller. ${s.sync_stock ? "I stopped your store from selling it" : "People can still buy it in your store"}`, product_id: p.id });
    else if (total <= p.reorder_point) await alert(ctx, { key, kind: "low_stock", message: `Only ${total} of “${p.title}” left at your seller`, product_id: p.id }); else await clearAlert(ctx, key);
    if (s.sync_stock && p.external_id && !ctx.demo) await store.setStock(ctx, p.external_id, (v) => { const n = qty.get(v) ?? qty.get(null); return n === undefined ? null : Math.min(n, 9999); }, `stock-${p.id}-${at.slice(0, 13)}-${total}`);
  }
  if (!ctx.demo && s.mode === "live") { const b = await supplier.balance(ctx), low = Number(s.max_order); if (b < low) await alert(ctx, { key: "wallet", kind: "wallet", message: `Your ${supplier.name} wallet has ${usd(b)}. Add money so I can keep buying` }); else await clearAlert(ctx, "wallet"); }
}
async function costChanged(ctx: Ctx, s: AutopilotSettings, id: string, cost: number) {
  const { store } = portsFor(ctx), p = (await ctx.sys.get("products", id))!, was = economics(p), rate = ctx.workspace.currency === "USD" ? 1 : Number(s.usd_rate) || null; if (!rate) return;
  const n = await ctx.sys.update("products", id, { unit_cost: round2(cost * rate) }), now = economics(n!), sys = { entity_table: "products", entity_id: id, actor_type: "system" as const, is_demo: p.is_demo };
  await log({ sys: ctx.sys }, "autopilot.cost", `“${p.title}” now costs ${usd(cost)} at your seller`, sys);
  if (!(Number(p.price) > 0)) return; // made in Shopify: the price isn't known here
  if (now.beforeAds >= Number(s.min_profit) && now.profit >= was.profit) return void (await clearAlert(ctx, `cost:${id}`));
  if (s.raise_prices && was.margin > 0 && new Set((p.variants ?? []).map((v) => v.price)).size < 2) {
    const want = priceForMargin(n!, was.margin), price = want ? Math.min(want, round2(Number(p.price) * 1.2)) : null; // never more than a fifth at a time
    if (price && price > Number(p.price)) { if (p.external_id && !ctx.demo) await store.setPrice(ctx, p.external_id, price); await ctx.sys.update("products", id, { price }); await log({ sys: ctx.sys }, "autopilot.price", `Changed the price of “${p.title}” from ${p.price} to ${price}`, sys); return; }
  }
  if (now.beforeAds < Number(s.min_profit)) await alert(ctx, { key: `cost:${id}`, kind: "cost_up", message: `“${p.title}” costs more now. You'd only keep ${now.beforeAds.toFixed(2)} from each one. Raise the price`, product_id: id });
}

const local = (s: Pick<AutopilotSettings, "time_zone">, d: Date) => { const f = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: s.time_zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).map((p) => [p.type, p.value])); return { day: `${f.year}-${f.month}-${f.day}`, hour: Number(f.hour) }; };
export async function facts(ctx: Ctx, s: AutopilotSettings, day = local(s, new Date()).day): Promise<DailyReport["facts"]> {
  const since = new Date(Date.now() - 48 * HOUR).toISOString(), on = (t: string | null) => !!t && local(s, new Date(t)).day === day;
  const [orders, bought, watch] = await Promise.all([ctx.sys.list("orders", { gte: { placed_at: since }, order: "placed_at", limit: 1000 }), ctx.sys.list("supplier_orders", { gte: { reserved_at: since }, limit: 1000 }), ctx.sys.list("orders", { in: { autopilot: ["held", "watching", "done"] }, order: "updated_at", limit: 1000 })]);
  const today = orders.filter((o) => on(o.placed_at) && o.status !== "cancelled"), paid = bought.filter((p) => on(p.paid_at)), sales = round2(today.reduce((a, o) => a + Number(o.total) - Number(o.refunded_total), 0)), sent = today.filter((o) => ["supplier_ordered", "shipped", "delivered"].includes(o.status) && o.cost_total !== null);
  return { orders: today.length, sales, currency: ctx.workspace.currency, bought: paid.length, spent: round2(paid.reduce((a, p) => a + Number(p.amount), 0)), shipped: watch.filter((o) => on(o.shipped_at)).length, delivered: watch.filter((o) => on(o.delivered_at)).length, waiting: watch.filter((o) => o.autopilot === "held").length, kept: sent.length ? round2(sent.reduce((a, o) => a + (Number(o.total) - Number(o.refunded_total)) * 0.971 - 0.3 - Number(o.cost_total), 0)) : null, test: s.mode === "test" };
}
export const reportText = (f: DailyReport["facts"]) => `${f.orders} ${f.orders === 1 ? "person" : "people"} bought something (${f.currency} ${f.sales.toFixed(2)}).\nI bought ${f.bought} from your seller for ${usd(f.spent)}${f.test ? " in test mode, so no real money moved" : ""}.\n${f.shipped} sent, ${f.delivered} arrived.${f.kept === null ? "" : `\nFrom the ones I bought, you keep about ${f.currency} ${f.kept.toFixed(2)}, before ads.`}\n${f.waiting ? `${f.waiting} need you. Open DropGenius AI to help.` : "Nothing needs you."}`;
async function dailyReport(ctx: Ctx, s: AutopilotSettings) {
  const t = local(s, new Date()); if (t.hour < s.report_hour || (await ctx.sys.list("daily_reports", { eq: { day: t.day }, limit: 1 })).length) return;
  const f = await facts(ctx, s, t.day); try { await ctx.sys.insert("daily_reports", { day: t.day, facts: f, is_demo: ctx.demo }); } catch (e) { if (e instanceof AppError && e.code === "duplicate") return; throw e; }
  if (!ctx.demo && emailConfigured() && ctx.user.email) await sendEmail(ctx.user.email, "Your store today", reportText(f), `report-${ctx.workspace.id}-${t.day}`).catch((e) => console.error("report email", e));
}
export type { Order };
