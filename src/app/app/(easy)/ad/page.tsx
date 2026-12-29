import type { Metadata } from "next";
import { Ad } from "@/components/easy/steps";
import { PushLink } from "@/components/easy/parts";
import { easy } from "@/lib/easy";
export const metadata: Metadata = { title: "Make my ad" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, e = await easy();
  const p = e.state.product, videos = p ? await e.ctx.db.list("generated_assets", { eq: { kind: "video", product_id: p.id }, limit: 1 }) : [];
  return <><Ad key={p?.id} {...e.common} ad={e.state.campaign} video={videos[0] ?? null} waiting={e.waitingFor("launch_campaign", e.state.campaign?.id)} auto={q.go === "1"} />{p && <div className="max-w-xl mx-auto mt-6"><PushLink kind="plain" href="/app/videos">Make it a video</PushLink></div>}</>;
}
