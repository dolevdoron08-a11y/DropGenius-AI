import type { Metadata } from "next";
import { Find } from "@/components/easy/steps";
import { Catalog, ConnectProducts } from "@/components/easy/catalog";
import { easy } from "@/lib/easy";
export const metadata: Metadata = { title: "Find a product" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, e = await easy();
  if (!e.ctx.demo && q.web !== "1") return e.conn.cj.connected ? <Catalog first={q.kind?.slice(0, 60) ?? ""} picked={e.common.product && { id: e.common.product.id, title: e.common.product.title }} /> : <ConnectProducts canSay={e.common.canSay} web={e.conn.ai} />;
  return <Find {...e.common} waiting={null} market={e.ctx.workspace.target_market} kind={q.kind?.slice(0, 60)} slow={e.conn.ai && !e.conn.cj.connected} />;
}
