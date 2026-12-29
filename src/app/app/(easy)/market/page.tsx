import type { Metadata } from "next";
import { Accounts, AdMoney, MarketLog, MarketOn, MarketReport, MarketRules, MarketSetup, Works } from "@/components/easy/market";
import { easy } from "@/lib/easy";
import { works } from "@/lib/marketing/works";
import { linkedTo, results } from "@/lib/marketing/jobs";
import { promised, roomPerSale } from "@/lib/marketing/judge";
import { goLink } from "@/lib/marketing/posts";
import { marketingReady } from "@/lib/marketing/ready";
import { clicksBy, history, soldBy } from "@/lib/marketing/results";
import { styleOf } from "@/lib/marketing/styles";
export const metadata: Metadata = { title: "Marketing" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, { ctx, common, marketAlerts } = await easy(), r = await marketingReady(ctx), s = r.s, demo = ctx.demo, can = common.canSay, currency = ctx.workspace.currency;
  if (q.do === "accounts") { const links = (await ctx.db.list("track_links", { eq: { kind: "profile" } })).filter((l) => ["instagram", "tiktok"].includes(l.platform)); return <Accounts acc={r.accounts} demo={demo} canSay={can} done={q.done?.slice(0, 200)} problem={q.problem?.slice(0, 300)} pages={r.pages} page={r.page} adAccounts={r.adAccounts} adAccount={r.adAccount} links={demo ? [] : links.map((l) => ({ platform: l.platform, url: goLink(l.code) }))} />; }
  if (q.do === "money") return <AdMoney s={s} currency={currency} canSay={can} demo={demo} room={roomPerSale(r.sell[0] ?? null)} />;
  if (q.do === "rules") return <MarketRules s={s} canSay={can} clips={r.clips} />;
  if (q.do === "works") return <Works rows={works(ctx, r)} />;
  if (q.do === "log") return <MarketLog rows={(await ctx.db.list("activity_logs", { limit: 400 })).filter((x) => /^(ad|post|paid|marketing)\./.test(x.action)).slice(0, 120)} />;
  if (q.do === "report") { const [f, h, clicks, sold] = await Promise.all([results(ctx, 30), history(ctx), clicksBy(ctx), soldBy(ctx)]); return <MarketReport facts={f} currency={currency} rows={h.filter((x) => x.posts.length).sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).slice(0, 15).map((x) => ({ id: x.video.id, hook: x.video.hook, style: styleOf(x.video.style).name, score: x.score, views: x.posts.reduce((a, p) => a + (p.views ?? 0), 0), clicks: x.posts.reduce((a, p) => a + (clicks[p.code] ?? 0), 0), sales: x.posts.reduce((a, p) => a + (sold[p.code]?.sales ?? 0), 0) }))} />; }
  if (!s.enabled) return <MarketSetup s={s} steps={r.steps.map(({ id, done, label, todo, href }) => ({ id, done, label, todo, href }))} demo={demo} canSay={can} />;
  const [facts, videos, posts, ads, linked] = await Promise.all([results(ctx, 7), ctx.db.list("ad_videos", { limit: 200 }), ctx.db.list("social_posts", { order: "scheduled_at", limit: 200 }), ctx.db.list("campaigns", { eq: { auto: true }, limit: 200 }), linkedTo(ctx)]);
  return <MarketOn s={s} facts={facts} alerts={marketAlerts} videos={videos} posts={posts} ads={ads} demo={demo} canSay={can} clock={r.clock} currency={currency} linked={linked} promised={promised(ads)} />;
}
