import type { Metadata } from "next";
import { Settings } from "@/components/settings";
import { isAdmin, requireCtx } from "@/lib/context";
import { period } from "@/lib/plans";
import { connections } from "@/lib/status";
export const metadata: Metadata = { title: "Settings" };
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; done?: string; problem?: string; billing?: string }> }) {
  const ctx = await requireCtx(), [conn, usage, logs, sample, subs, q] = await Promise.all([connections(ctx), ctx.root.list("usage_counters", { eq: { period: period() } }), ctx.db.list("activity_logs", { limit: 300 }), ctx.db.list("products", { eq: { is_demo: true }, limit: 1 }), ctx.root.list("subscriptions", { limit: 1 }), searchParams]);
  const sub = subs[0];
  return <Settings workspace={ctx.workspace} admin={isAdmin(ctx)} conn={conn} plan={ctx.plan} subStatus={sub?.status ?? "active"} usage={Object.fromEntries(usage.map((u) => [u.metric, u.used]))} logs={logs} hasSample={sample.length > 0} tab={q.tab} done={q.done?.slice(0, 200) ?? (q.billing === "done" ? "Payment received. Your plan updates as soon as Stripe confirms it" : undefined)} problem={q.problem?.slice(0, 300)} />;
}
