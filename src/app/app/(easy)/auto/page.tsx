import type { Metadata } from "next";
import { DidLog, LinkSeller, MoneyLimits, OrderPath, PickItem, Rules, Running, Setup } from "@/components/easy/auto";
import { facts } from "@/lib/autopilot/jobs";
import { ready } from "@/lib/autopilot/ready";
import { easy } from "@/lib/easy";
import { env } from "@/lib/env";
export const metadata: Metadata = { title: "Automatic orders" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, e = await easy(), { ctx, auto: s } = e, can = e.common.canSay, demo = ctx.demo;
  if (q.order) { const o = e.orders.find((x) => x.id === q.order); if (o) { const ps = await ctx.db.list("supplier_orders", { eq: { order_id: o.id } }); return <OrderPath o={o} p={ps[0] ?? null} />; } }
  if (q.do === "money") return <MoneyLimits s={s} canSay={can} />;
  if (q.do === "seller") return <LinkSeller demo={demo} canSay={can} />;
  const r = await ready(ctx, s);
  if (q.do === "items") { const p = r.sell.find((x) => x.id === q.p) ?? r.todo[0] ?? r.sell[0]; if (p) return <PickItem key={p.id} p={p} links={await ctx.db.list("supplier_links", { eq: { product_id: p.id }, order: "position", desc: false })} backup={q.backup === "1"} kind={q.v && /^gid:\/\/shopify\/ProductVariant\/\d+$/.test(q.v) ? { id: q.v, title: (q.vt ?? "").slice(0, 80) || "this kind" } : null} variants={!p.is_demo && !q.v && p.source === "shopify"} canSay={can} />; }
  if (q.do === "rules") { const links = await ctx.db.list("supplier_links", { order: "position", desc: false }); return <Rules s={s} currency={ctx.workspace.currency} helpUrl={demo ? "" : `${env.appUrl}/help/${ctx.workspace.id}`} canSay={can} items={r.sell.map((p) => ({ p, links: links.filter((l) => l.product_id === p.id) }))} />; }
  if (q.do === "log") { const [rows, reports] = await Promise.all([ctx.db.list("activity_logs", { limit: 300 }), ctx.db.list("daily_reports", { order: "day", limit: 1 })]); return <DidLog rows={rows.filter((x) => /^(autopilot|support)\./.test(x.action)).slice(0, 100)} reports={reports} />; }
  // Someone has looked at the limits once they were saved, or the automation has been on before.
  const limitsOk = !!s.enabled_at || (await ctx.db.list("activity_logs", { eq: { action: "autopilot.limits" }, limit: 1 })).length > 0;
  if (!s.enabled || q.do === "real") return <Setup s={s} steps={r.steps.map(({ id, done, label, todo, href }) => ({ id, done, label, todo, href }))} limitsOk={limitsOk} demo={demo} canSay={can} />;
  const [today, bought] = await Promise.all([facts(ctx, s), ctx.db.list("supplier_orders", { in: { status: ["paying", "paid", "shipped", "delivered"] }, limit: 500 })]), mine = e.orders.filter((o) => o.autopilot).reverse();
  return <Running s={s} today={today} alerts={e.alerts} orders={mine} paidFor={bought.map((p) => p.order_id)} demo={demo} canSay={can} clock={r.clock} email={r.email} canPractise={!mine.some((o) => o.external_id)} />;
}
