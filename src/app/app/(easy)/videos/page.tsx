import type { Metadata } from "next";
import { Creator } from "@/components/easy/creator";
import { OneVideo } from "@/components/easy/videos";
import { easy } from "@/lib/easy";
import { aiConfigured, clipsConfigured, voiceConfigured } from "@/lib/env";
import { linkedTo } from "@/lib/marketing/jobs";
import { packReady } from "@/lib/marketing/sounds";
import { clipRoom, marketing } from "@/lib/marketing/studio";
export const metadata: Metadata = { title: "AI Video Creator" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, { ctx, common, state } = await easy(), products = (await ctx.db.list("products", { limit: 1000 })).filter((p) => p.status !== "archived");
  if (q.id) { const v = await ctx.db.get("ad_videos", q.id), p = v && products.find((x) => x.id === v.product_id); if (v && p) return <OneVideo key={v.id} v={v} p={p} posts={await ctx.db.list("social_posts", { eq: { video_id: v.id } })} linked={await linkedTo(ctx)} demo={ctx.demo} canSay={common.canSay} preview={!!v.made_with.preview} />; }
  const s = await marketing(ctx), room = await clipRoom(ctx, s), first = products.find((p) => p.id === q.p)?.id ?? state.product?.id ?? null, list = [...products].sort((a, b) => Number(b.id === first) - Number(a.id === first) || Number(b.image_urls.length > 0) - Number(a.image_urls.length > 0)).slice(0, 60);
  return <Creator key={first ?? ""} products={list} first={first} videos={(await ctx.db.list("ad_videos", { limit: 60 })).filter((v) => products.some((p) => p.id === v.product_id))} demo={ctx.demo} ai={aiConfigured()} clips={clipsConfigured()} voice={voiceConfigured() ? "eleven" : packReady() ? "device" : null} cost={{ clip_usd: Number(s.clip_usd), clip_month_usd: Number(s.clip_month_usd), clips_per_video: s.clips_per_video, ...room }} canSay={common.canSay} />;
}
