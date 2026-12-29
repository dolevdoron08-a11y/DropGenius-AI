import type { Metadata } from "next";
import { Orders } from "@/components/orders";
import { requireCtx } from "@/lib/context";
import { connections } from "@/lib/status";
export const metadata: Metadata = { title: "Orders" };
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; show?: string }> }) {
  const ctx = await requireCtx(), [orders, products, suppliers, stores, open, conn, q] = await Promise.all([ctx.db.list("orders", { order: "placed_at", limit: 1000 }), ctx.db.list("products"), ctx.db.list("suppliers"), ctx.db.list("stores", { eq: { status: "connected" } }), ctx.db.list("approvals", { eq: { entity_table: "orders", status: "pending" } }), connections(ctx), searchParams]);
  return <Orders key={`${q.tab}${q.show}`} orders={orders} products={products.filter((p) => p.status !== "archived")} suppliers={suppliers} store={stores[0] ?? null} waiting={open.map((a) => ({ id: a.entity_id!, type: a.action_type }))} connected={conn.shopify.connected} currency={ctx.workspace.currency} tab={q.tab} show={q.show} />;
}
