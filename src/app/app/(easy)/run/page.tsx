import type { Metadata } from "next";
import { RunStore } from "@/components/easy/manager";
import { easy } from "@/lib/easy";
import { rateFor } from "@/lib/fx";
import { manager, needs } from "@/lib/manager/run";
export const metadata: Metadata = { title: "Full autopilot" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, { ctx, auto, mkt, conn, common } = await easy(), [s, miss, items, logs, rate] = await Promise.all([manager(ctx), needs(ctx), ctx.db.list("manager_items", { limit: 500 }), ctx.db.list("activity_logs", { limit: 200 }), rateFor(ctx).catch(() => 1)]);
  const young = !!s.enabled_at && Date.now() - Date.parse(s.enabled_at) < 30 * 60_000;
  return <RunStore key={`${s.enabled}${q.do ?? ""}`} s={s} a={auto} needs={miss} items={items} log={logs.filter((l) => /^manager\.(found|live|removed)$/.test(l.action)).slice(0, 8)} currency={ctx.workspace.currency} rate={rate} market={ctx.workspace.target_market} clock={conn.clock.running || young} canSay={common.canSay} stopped={common.stopped} ordersOn={auto.enabled} marketingOn={mkt.enabled} edit={q.do === "rules"} />;
}
