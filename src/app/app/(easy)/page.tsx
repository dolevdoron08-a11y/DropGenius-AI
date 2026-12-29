import type { Metadata } from "next";
import { EasyHome } from "@/components/easy/home";
import { easy } from "@/lib/easy";
import { ago } from "@/lib/ago";
import { isOperator } from "@/lib/operator";
import { manager, needs } from "@/lib/manager/run";
import { computeMetrics } from "@/lib/metrics";
import { setupState } from "@/lib/setup";
export const metadata: Metadata = { title: "Your business" };
/** Only things worth telling an owner about, not every click. */
const NEWS = /^(manager\.(found|live|rewrote|removed|on|off)|autopilot\.(ordered|paid|shipped|held|late|backup|price|cost|limits|on|off)|ad\.made|post\.(published|inbox|failed|practice)|paid\.(started|stopped|ended)|shopify\.(price|stock|hide|problem)|integration\.|marketing\.(report|on|off)|approval\.(executed|failed)|guide\.picked)/;
export default async function Page() {
  const { state, open, auto, alerts, mkt, marketAlerts, ctx, orders, conn } = await easy(), look = mkt.enabled && mkt.ask_first ? (await ctx.db.list("ad_videos", { eq: { status: "ready", origin: "autopilot", approved_at: null }, limit: 50 })).length : 0, making = (await ctx.db.list("ad_videos", { limit: 100 })).filter((v) => ["queued", "clips", "render"].includes(v.status)).length, drafts = (await ctx.db.list("social_posts", { eq: { status: "inbox" }, limit: 20 })).length;
  const [products, logs] = await Promise.all([ctx.db.list("products"), ctx.db.list("activity_logs", { limit: 60 })]), m = computeMetrics(orders, products, []), change = m.previousRevenue ? ((m.revenue - m.previousRevenue) / m.previousRevenue) * 100 : null;
  const limits = !!auto.enabled_at || logs.some((l) => l.action === "autopilot.limits") || (!ctx.demo && (await ctx.db.list("activity_logs", { eq: { action: "autopilot.limits" }, limit: 1 })).length > 0);
  // Just switched on: give the clock half an hour before saying it's asleep.
  const since = Math.min(...[auto.enabled && auto.enabled_at, mkt.enabled && mkt.enabled_at].filter(Boolean).map((t) => Date.parse(t as string))), asleep = !ctx.demo && Number.isFinite(since) && Date.now() - since > 30 * 60_000 && !conn.clock.running;
  const boss = ctx.demo ? null : await manager(ctx), miss = boss?.enabled ? await needs(ctx) : [], run = boss && { on: boss.enabled, wait: miss[0]?.say ?? null, live: boss.enabled ? (await ctx.db.list("manager_items", { eq: { stage: "live" }, limit: 100 })).length : 0, target: boss.products_target };
  const setup = ctx.demo ? null : setupState({ store: conn.shopify.connected, seller: conn.cj.connected, limits, on: auto.enabled, clock: conn.clock.running });
  return <EasyHome run={run} setup={setup} asleep={asleep} operator={!ctx.demo && (await isOperator(ctx))} done={state.done} next={state.next} waiting={open.length} orders={state.ordersWaiting} product={state.product?.title ?? null} auto={{ on: auto.enabled, test: auto.mode === "test", help: alerts.length }} market={{ on: mkt.enabled, paid: mkt.paid_enabled, help: marketAlerts.length + look + drafts, making }} stopped={ctx.workspace.emergency_stop} shop={ctx.demo ? "ok" : conn.shopify.broken ? "broken" : conn.shopify.connected ? "ok" : "none"}
    numbers={orders.length ? { made: m.revenue, change, orders: m.orders, series: m.series.map((s) => s.value), best: m.topProducts.slice(0, 3).map(({ title, units, revenue }) => ({ title, units, revenue })), sample: m.hasSample, currency: ctx.workspace.currency } : null} latest={logs.filter((l) => NEWS.test(l.action)).slice(0, 4).map((l) => ({ id: l.id, text: l.summary, when: ago(l.created_at) }))} />;
}
