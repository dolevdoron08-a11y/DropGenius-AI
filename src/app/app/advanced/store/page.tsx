import type { Metadata } from "next";
import { StoreBuilder } from "@/components/store";
import { requireCtx } from "@/lib/context";
import { connections } from "@/lib/status";
export const metadata: Metadata = { title: "Store Builder" };
export const maxDuration = 120;
export default async function Page({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const ctx = await requireCtx(), [products, open, conn, q] = await Promise.all([ctx.db.list("products"), ctx.db.list("approvals", { eq: { action_type: "publish_product" }, in: { status: ["pending", "approved", "executing", "failed"] } }), connections(ctx), searchParams]);
  return <StoreBuilder products={products.filter((p) => p.status !== "archived")} waiting={open.map((a) => a.entity_id!)} shop={conn.shopify} demo={ctx.demo} selected={q.product} currency={ctx.workspace.currency} />;
}
