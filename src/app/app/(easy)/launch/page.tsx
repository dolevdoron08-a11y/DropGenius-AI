import type { Metadata } from "next";
import { Launch } from "@/components/easy/steps";
import { easy } from "@/lib/easy";
export const metadata: Metadata = { title: "Launch my marketing" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, e = await easy();
  void q; const p = e.state.product, posts = p ? await e.ctx.db.list("generated_assets", { eq: { kind: "social_post", product_id: p.id }, limit: 12 }) : [];
  return <Launch {...e.common} ad={e.state.campaign} waiting={e.waitingFor("launch_campaign", e.state.campaign?.id)} meta={e.conn.meta.connected && !!e.conn.meta.account} posts={posts} />;
}
