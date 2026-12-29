import type { Metadata } from "next";
import Link from "next/link";
import { ReviewPanel } from "@/components/dashboard";
import { BarList, RevenueChart } from "@/components/charts";
import { dateTime, money, plural } from "@/components/format";
import { Empty, PageHead, Panel, Tag } from "@/components/ui";
import { requireCtx } from "@/lib/context";
import { computeMetrics } from "@/lib/metrics";
export const metadata: Metadata = { title: "Dashboard" };

export default async function Dashboard() {
  const ctx = await requireCtx(), cur = ctx.workspace.currency;
  const [orders, products, campaigns, approvals, tasks, logs, reviews] = await Promise.all([ctx.db.list("orders", { order: "placed_at", limit: 1000 }), ctx.db.list("products"), ctx.db.list("campaigns"), ctx.db.list("approvals", { eq: { status: "pending" }, limit: 5 }), ctx.db.list("ai_tasks", { limit: 5 }), ctx.db.list("activity_logs", { limit: 8 }), ctx.db.list("generated_assets", { eq: { kind: "insight" }, limit: 1 })]);
  const m = computeMetrics(orders, products, campaigns), change = m.previousRevenue ? ((m.revenue - m.previousRevenue) / m.previousRevenue) * 100 : null;
  const todo = [[m.toFulfil, plural(m.toFulfil, "order") + " to send to a supplier", "/app/advanced/orders?show=new"], [m.exceptions, plural(m.exceptions, "order") + " with a problem", "/app/advanced/orders?show=problem"], [m.lowStock, plural(m.lowStock, "product") + " low on stock", "/app/advanced/orders?tab=inventory"]] as const;
  return <>
    <PageHead title="Dashboard">Last 30 days, from the orders and campaigns on file. {m.hasSample && <Tag tone="warn">Includes sample data</Tag>}</PageHead>
    {!orders.length && !products.length ? <Panel><Empty title="Your workspace is empty" action={<Link href="/app/advanced/hunter" className="btn btn-main">Find a product</Link>}>Find your first product, or connect your store in Settings.</Empty></Panel> : <>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_330px] gap-5">
        <Panel>
          <div className="flex flex-wrap gap-x-10 gap-y-4 mb-3">
            <div><p className="text-soft">Revenue</p><p className="font-head text-4xl font-semibold num">{money(m.revenue, cur)}</p>{change !== null && <p className="text-sm text-soft">{change >= 0 ? "Up" : "Down"} {Math.abs(change).toFixed(0)}% on the 30 days before</p>}</div>
            {([["Orders", String(m.orders)], ["Average order", money(m.averageOrder, cur)], ["Gross profit", money(m.grossProfit, cur)]] as const).map(([l, v]) => <div key={l}><p className="text-soft">{l}</p><p className="text-xl font-semibold num mt-1.5">{v}</p></div>)}
          </div>
          <RevenueChart data={m.series} currency={cur} />
          <p className="text-soft text-sm mt-2">Gross profit is revenue minus product and shipping cost, before payment fees and ads.{m.uncosted > 0 && ` It leaves out ${plural(m.uncosted, "order")} with no cost on file.`}</p>
        </Panel>
        <Panel title="Needs you" flush>
          <ul>{todo.filter(([n]) => n > 0).map(([, l, h]) => <li key={h} className="border-b border-line last:border-0"><Link href={h} className="flex justify-between px-5 py-3.5 hover:bg-raise">{l}</Link></li>)}
            {approvals.map((a) => <li key={a.id} className="border-b border-line last:border-0"><Link href="/app/advanced/approvals" className="block px-5 py-3.5 hover:bg-raise"><span className="block">{a.title}</span><span className="text-sm text-lilac">Waiting for your approval</span></Link></li>)}</ul>
          {!approvals.length && todo.every(([n]) => !n) && <Empty title="All clear">No approvals, problems or stock warnings.</Empty>}
        </Panel>
      </div>
      <div className="grid lg:grid-cols-2 gap-5 mt-5">
        <Panel title="Product performance" note="Best sellers by revenue">{m.topProducts.length ? <BarList rows={m.topProducts} currency={cur} /> : <p className="text-soft">Sales by product show up after your first order.</p>}</Panel>
        <ReviewPanel review={reviews[0] ?? null} />
        <Panel title="Recent assistant tasks" flush actions={<Link href="/app/advanced/assistant" className="link text-sm">Open assistant</Link>}>{tasks.length ? <ul>{tasks.map((t) => <li key={t.id} className="border-b border-line last:border-0"><Link href={`/app/advanced/assistant?task=${t.id}`} className="flex justify-between gap-3 px-5 py-3 hover:bg-raise"><span className="truncate">{t.title}</span><Tag tone={t.status === "completed" ? "good" : t.status === "failed" ? "bad" : "plain"}>{{ answered: "Answered", planned: "Not started", running: "In progress", completed: "Done", failed: "Stopped", cancelled: "Cancelled" }[t.status]}</Tag></Link></li>)}</ul> : <Empty title="No tasks yet">Ask the assistant to find products or draft ads.</Empty>}</Panel>
        <Panel title="Activity" flush actions={<Link href="/app/advanced/settings?tab=log" className="link text-sm">Full log</Link>}>{logs.length ? <ul>{logs.map((l) => <li key={l.id} className="px-5 py-3 border-b border-line last:border-0"><p>{l.summary}</p><p className="text-soft text-sm">{{ assistant: "Assistant", user: "You or your team", system: "System", webhook: "Shopify" }[l.actor_type]}, {dateTime(l.created_at)}</p></li>)}</ul> : <Empty title="Nothing yet" />}</Panel>
      </div></>}
  </>;
}
