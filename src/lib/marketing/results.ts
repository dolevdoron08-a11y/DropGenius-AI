import "server-only";
import type { Ctx } from "../context";
import type { AdVideo, SocialPost } from "../types";
import { scoreAd, type Tried } from "./styles";
/** What posts and ads really led to. Views come from the platforms, clicks from our own links, sales from the store's own orders. */
export async function soldBy(ctx: Pick<Ctx, "sys">): Promise<Record<string, { sales: number; revenue: number }>> { const out: Record<string, { sales: number; revenue: number }> = {}; for (const o of await ctx.sys.list("orders", { order: "placed_at", limit: 1000 })) if (o.ad_code && !["cancelled", "refunded"].includes(o.status)) { const e = (out[o.ad_code] ??= { sales: 0, revenue: 0 }); e.sales++; e.revenue = Math.round((e.revenue + Number(o.total) - Number(o.refunded_total)) * 100) / 100; } return out; }
export async function clicksBy(ctx: Pick<Ctx, "sys">): Promise<Record<string, number>> { return Object.fromEntries((await ctx.sys.list("track_links", { limit: 1000 })).map((l) => [l.code, l.clicks])); }
export async function history(ctx: Pick<Ctx, "sys">, product?: string): Promise<(Tried & { video: AdVideo; posts: SocialPost[] })[]> {
  const [videos, posts, sold, clicks] = await Promise.all([ctx.sys.list("ad_videos", { ...(product ? { eq: { product_id: product } } : {}), limit: 300 }), ctx.sys.list("social_posts", { in: { status: ["published", "practice"] }, limit: 1000 }), soldBy(ctx), clicksBy(ctx)]), sales = Object.fromEntries(Object.entries(sold).map(([k, v]) => [k, v.sales]));
  return videos.map((video) => { const mine = posts.filter((p) => p.video_id === video.id); return { style: video.style, hook_kind: video.plan.hook_kind, score: scoreAd(mine, clicks, sales), video, posts: mine }; });
}
