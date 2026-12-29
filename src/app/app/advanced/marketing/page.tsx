import type { Metadata } from "next";
import { Marketing } from "@/components/marketing";
import { requireCtx } from "@/lib/context";
import { connections } from "@/lib/status";
export const metadata: Metadata = { title: "Marketing" };
export const maxDuration = 120;
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireCtx(), [products, campaigns, posts, videos, open, conn, q] = await Promise.all([ctx.db.list("products"), ctx.db.list("campaigns"), ctx.db.list("generated_assets", { eq: { kind: "social_post" }, limit: 200 }), ctx.db.list("generated_assets", { eq: { kind: "video" }, limit: 100 }), ctx.db.list("approvals", { eq: { action_type: "launch_campaign" }, in: { status: ["pending", "approved", "executing", "failed"] } }), connections(ctx), searchParams]);
  return <Marketing products={products.filter((p) => p.status !== "archived")} campaigns={campaigns} assets={[...posts, ...videos]} waiting={open.map((a) => a.entity_id!)} meta={conn.meta} demo={ctx.demo} currency={ctx.workspace.currency} start={q.tab} today={new Date().toISOString().slice(0, 10)} />;
}
