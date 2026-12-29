import type { Metadata } from "next";
import { Hunter } from "@/components/hunter";
import { requireCtx } from "@/lib/context";
import { connections } from "@/lib/status";
export const metadata: Metadata = { title: "Product Hunter" };
export const maxDuration = 300;
export default async function Page() {
  const ctx = await requireCtx(); const [products, quotes, suppliers, conn] = await Promise.all([ctx.db.list("products"), ctx.db.list("supplier_quotes", { limit: 1000 }), ctx.db.list("suppliers"), connections(ctx)]);
  return <Hunter products={products} quotes={quotes} suppliers={suppliers} source={conn.cj.connected ? "cj" : conn.ai ? "web" : "sample"} market={ctx.workspace.target_market} currency={ctx.workspace.currency} />;
}
