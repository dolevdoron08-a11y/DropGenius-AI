import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProductDetail } from "@/components/product";
import { requireCtx } from "@/lib/context";
import { scoreOf } from "@/lib/services";
import { connections } from "@/lib/status";
export const metadata: Metadata = { title: "Product" };
export const maxDuration = 300;
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, ctx = await requireCtx(), p = await ctx.db.get("products", id); if (!p) notFound();
  const [quotes, suppliers, conn] = await Promise.all([ctx.db.list("supplier_quotes", { eq: { product_id: id } }), ctx.db.list("suppliers"), connections(ctx)]);
  return <ProductDetail key={p.id} p={p} quotes={quotes} suppliers={suppliers} score={scoreOf(p, quotes)} ai={conn.ai} currency={ctx.workspace.currency} />;
}
