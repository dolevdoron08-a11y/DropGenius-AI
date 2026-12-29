import "server-only";
import { alert, clearAlert } from "../autopilot/engine";
import { log, type Ctx } from "../context";
import { aiConfigured, emailConfigured } from "../env";
import { AppError } from "../errors";
import { sendEmail } from "../integrations/email";
import { accounts } from "../integrations/social";
import type { MarketingFacts, MarketingSettings, Product, SocialId } from "../types";
import { advanceCampaign, nextCampaign, stopAds } from "./paid";
import { advancePost, readStats, schedulePost } from "./posts";
import { clicksBy, history, soldBy } from "./results";
import { advanceVideo, makeAds, marketing } from "./studio";
import { lessons, SOCIALS } from "./styles";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, due = (t: string | null, every: number) => !t || Date.now() - Date.parse(t) >= every, said = (e: unknown) => (e instanceof AppError ? e.message : "Something went wrong on my side.");
export const sellable = (l: Product[], ctx: Pick<Ctx, "demo">) => l.filter((p) => (ctx.demo ? p.status !== "archived" && ["simulated", "published"].includes(p.status) : !p.is_demo && p.status === "published" && !!p.external_url && (p.image_urls.some((u) => u.startsWith("https://")) || p.video_urls.length > 0)));
export async function linkedTo(ctx: Ctx): Promise<SocialId[]> { return ctx.demo ? SOCIALS : (await accounts(ctx)).filter((a) => a.linked && !a.problem).map((a) => a.id); }

/** One round of marketing work. Finishing what's started always runs; making and planning new things only while it's switched on. */
export async function marketingTick(ctx: Ctx, budgetMs = 200_000) {
  const start = Date.now(), left = () => budgetMs - (Date.now() - start), now = new Date().toISOString(), did = { videos: 0, posts: 0, ads: 0 }, s = await marketing(ctx); await ctx.sys.update("marketing_settings", s.id, { last_tick_at: now });
  if ((await ctx.sys.get("workspaces", ctx.workspace.id))?.emergency_stop) { await stopAds(ctx, "You pressed the emergency stop"); return did; } if (!s.enabled || !s.paid_enabled) await stopAds(ctx, "Paid ads are off");
  const dueNow = (x: { next_run_at: string | null }) => !!x.next_run_at && Date.parse(x.next_run_at) <= Date.now();
  for (const p of (await ctx.sys.list("social_posts", { in: { status: ["scheduled", "sending", "inbox"] }, order: "next_run_at", desc: false, limit: 200 })).filter(dueNow)) { if (left() < 20_000) break; await advancePost(ctx, p.id); did.posts++; }
  for (const c of (await ctx.sys.list("campaigns", { eq: { auto: true, settled: false }, limit: 100 })).filter(dueNow)) { if (left() < 20_000) break; await advanceCampaign(ctx, c.id); did.ads++; }
  for (const v of (await ctx.sys.list("ad_videos", { in: { status: ["queued", "clips", "render"] }, order: "next_run_at", desc: false, limit: 50 })).filter(dueNow)) { let x: typeof v | null = v; for (let k = 0; k < 4 && x && dueNow(x) && !["ready", "failed"].includes(x.status) && left() > (x.status === "render" ? 100_000 : 25_000); k++) { x = await advanceVideo(ctx, x.id); did.videos++; } }
  if (!ctx.demo && due(s.last_stats_at, 2 * HOUR) && left() > 30_000) { await readStats(ctx); await ctx.sys.update("marketing_settings", s.id, { last_stats_at: now }); }
  if (s.enabled && due(s.last_plan_at, 3 * HOUR) && left() > 60_000) { try { await planAhead(ctx, s); await clearAlert(ctx, "mkt:plan"); } catch (e) { if (!(e instanceof AppError)) console.error("plan", e); await alert(ctx, { key: "mkt:plan", kind: "mkt_plan", message: `I couldn't make new ads. ${said(e).replace(/\.$/, "")}` }); } await ctx.sys.update("marketing_settings", s.id, { last_plan_at: now }); }
  if (s.enabled) await weekly(ctx, s).catch((e) => console.error("marketing report", e)); return did;
}

/** The next time that is `hour` o'clock where the owner lives, at or after `from`. */
export function atHour(from: Date, hour: number, tz: string): Date { const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }), d = new Date(Math.ceil(from.getTime() / HOUR) * HOUR); for (let i = 0; i < 26; i++) { if (Number(f.format(d)) === hour) return d; d.setTime(d.getTime() + HOUR); } return d; }
export async function planAhead(ctx: Ctx, s: MarketingSettings) {
  if (!ctx.demo && !aiConfigured()) throw new AppError("The AI isn't switched on, and I don't post example words.", 409); const on = await linkedTo(ctx), products = sellable(await ctx.sys.list("products", { limit: 1000 }), ctx), planned: string[] = []; if (!products.length) throw new AppError("There's nothing in your store to advertise yet.", 409);
  const videos = await ctx.sys.list("ad_videos", { limit: 500 }), posts = await ctx.sys.list("social_posts", { limit: 1000 }), alive = posts.filter((p) => !["failed", "cancelled"].includes(p.status)), gap = (7 * DAY) / s.posts_per_week, usable = videos.filter((v) => v.status === "ready" && v.approved_at && products.some((p) => p.id === v.product_id) && (ctx.demo || (v.url && v.provider !== "demo")) && Date.now() - Date.parse(v.created_at) < 60 * DAY).reverse(); let short = 0;
  for (const [k, id] of on.entries()) {
    const mine = alive.filter((p) => p.platform === id), used = new Set(mine.map((p) => p.video_id)), free = usable.filter((v) => !used.has(v.id)); let last = Math.max(0, ...mine.map((p) => Date.parse(p.scheduled_at)));
    for (let n = mine.filter((p) => ["scheduled", "sending"].includes(p.status) && Date.parse(p.scheduled_at) > Date.now()).length; n < s.posts_per_week; n++) { const next = atHour(new Date(Math.max(Date.now() + 30 * MIN, last ? last + gap - 3 * HOUR : 0)), (s.post_hour + k) % 24, s.time_zone); if (next.getTime() > Date.now() + 7.5 * DAY) break; const v = free.shift(); if (!v) { short = Math.max(short, s.posts_per_week - n); break; } await schedulePost(ctx, v, id, next, "system"); planned.push(id); last = next.getTime(); }
  }
  // Make only what the coming week needs, and never more than the monthly number the owner chose.
  const month = new Date().toISOString().slice(0, 7), made = videos.filter((v) => v.origin === "autopilot" && v.status !== "failed" && v.created_at >= month).length, coming = videos.filter((v) => ["queued", "clips", "render"].includes(v.status) || (v.status === "ready" && !v.approved_at)).length, want = Math.min(2, short - coming, s.max_videos_month - made);
  if (want > 0) { const sold = await soldBy(ctx), codes = (id: string) => posts.filter((p) => p.product_id === id).reduce((a, p) => a + (sold[p.code]?.sales ?? 0), 0), recent = (id: string) => videos.filter((v) => v.product_id === id && Date.now() - Date.parse(v.created_at) < 30 * DAY).length, pick = [...products].sort((a, b) => (1 + codes(b.id)) / (1 + recent(b.id)) - (1 + codes(a.id)) / (1 + recent(a.id)) || Number(b.id === ctx.workspace.guide?.product_id) - Number(a.id === ctx.workspace.guide?.product_id))[0]; await makeAds(ctx, pick, { count: want, origin: "autopilot" }); }
  await nextCampaign(ctx, s, products); return { planned: planned.length, making: Math.max(0, want) };
}

export async function results(ctx: Ctx, days = 7): Promise<MarketingFacts> {
  const since = new Date(Date.now() - days * DAY).toISOString(), [videos, posts, sold, clicks, paid, all] = await Promise.all([ctx.sys.list("ad_videos", { gte: { created_at: since }, limit: 500 }), ctx.sys.list("social_posts", { in: { status: ["published", "practice"] }, limit: 1000 }), soldBy(ctx), clicksBy(ctx), ctx.sys.list("campaigns", { eq: { auto: true }, limit: 200 }), history(ctx)]);
  const mine = posts.filter((p) => (p.confirmed_at ?? p.scheduled_at) >= since), ran = paid.filter((c) => c.reserved_at && c.reserved_at >= since), add = (f: (p: (typeof mine)[number]) => number) => Math.round(mine.reduce((a, p) => a + f(p), 0) * 100) / 100, best = [...all].filter((h) => h.score !== null).sort((a, b) => b.score! - a.score!)[0];
  return { made: videos.filter((v) => v.status === "ready").length, posted: mine.length, views: add((p) => p.views ?? 0), clicks: add((p) => clicks[p.code] ?? 0), sales: add((p) => sold[p.code]?.sales ?? 0), revenue: add((p) => sold[p.code]?.revenue ?? 0), ad_spend: Math.round(ran.reduce((a, c) => a + Number(c.spend), 0) * 100) / 100, ad_sales: ran.reduce((a, c) => a + c.conversions, 0), ad_revenue: Math.round(ran.reduce((a, c) => a + Number(c.revenue), 0) * 100) / 100, currency: ctx.workspace.currency, best: best?.video.hook ?? null, learned: lessons(all) };
}
export const reportText = (f: MarketingFacts) => { const m = (n: number) => `${f.currency} ${n.toFixed(2)}`; return `Free posts\nI made ${f.made} videos and ${f.posted} were posted.\n${f.views} views, ${f.clicks} clicks, ${f.sales} sales (${m(f.revenue)}).\n\nPaid ads\nSpent ${m(f.ad_spend)}. ${f.ad_sales} sales (${m(f.ad_revenue)}).${f.best ? `\n\nBest opening so far: “${f.best}”` : ""}${f.learned.length ? `\n\nWhat I learned:\n${f.learned.join(".\n")}.` : ""}`; };
async function weekly(ctx: Ctx, s: MarketingSettings) {
  const d = new Date(), week = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10); if (!s.enabled_at || Date.now() - Date.parse(s.enabled_at) < 5 * DAY || (await ctx.sys.list("marketing_reports", { eq: { week }, limit: 1 })).length) return;
  const facts = await results(ctx, 7); try { await ctx.sys.insert("marketing_reports", { week, facts, is_demo: ctx.demo }); } catch (e) { if (e instanceof AppError && e.code === "duplicate") return; throw e; } await log({ sys: ctx.sys }, "marketing.report", `Weekly report: ${facts.posted} posts, ${facts.views} views, ${facts.sales + facts.ad_sales} sales`, { actor_type: "system", is_demo: ctx.demo });
  if (!ctx.demo && emailConfigured() && ctx.user.email) await sendEmail(ctx.user.email, "Your marketing this week", reportText(facts), `mkt-${ctx.workspace.id}-${week}`).catch((e) => console.error("report email", e));
}
