import "server-only";
import { alert, clearAlert } from "../autopilot/engine";
import { log, type Ctx } from "../context";
import { AppError } from "../errors";
import * as meta from "../integrations/meta";
import { readCredential } from "../integrations/credentials";
import type { AdVideo, Campaign, MarketingSettings, PaidAd, Product } from "../types";
import { judge, promised } from "./judge";
import { newCode, storeLink } from "./posts";
import { history, soldBy } from "./results";
import { marketing } from "./studio";

const MIN = 60_000, HOUR = 60 * MIN, at = (ms: number) => new Date(Date.now() + ms).toISOString(), sum = (l: PaidAd[], k: "spend" | "impressions" | "clicks" | "sales" | "revenue") => Math.round(l.reduce((a, x) => a + x[k], 0) * 100) / 100;
const sys = (c: Campaign) => ({ actor_type: "system" as const, entity_table: "campaigns", entity_id: c.id, is_demo: c.is_demo, metadata: { paid: true, cap: c.cap } }), cash = (n: number, cur: string) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(n);
const LIVE: Campaign["status"][] = ["queued", "building", "running"];

/** Prepares a paid ad from finished videos. Nothing is created at Meta and nothing is set aside until `advanceCampaign` passes the budget check. */
export async function planCampaign(ctx: Ctx, p: Product, videos: AdVideo[], s: MarketingSettings): Promise<Campaign> {
  if (!ctx.demo && (!p.external_url || p.status !== "published")) throw new AppError(`Put “${p.title}” in your store first.`, 409, "not_in_store"); if (!videos.length) throw new AppError("There are no finished videos for this product yet.", 409, "no_videos");
  const cap = Math.min(Number(s.ad_max), Number(s.ad_month) - promised(await ctx.sys.list("campaigns", { eq: { auto: true }, limit: 1000 }))); if (cap < Number(s.ad_max) * 0.5) throw new AppError("This month's ad money is used up.", 409, "over_month");
  const ads: PaidAd[] = []; for (const v of videos.slice(0, 3)) { const code = newCode(); await ctx.sys.insert("track_links", { code, kind: "ad", platform: "meta", url: storeLink(p, "meta", "paid", code) ?? "https://example.com", is_demo: ctx.demo }); ads.push({ video_id: v.id, code, external_id: null, state: "on", spend: 0, impressions: 0, clicks: 0, sales: 0, revenue: 0 }); }
  const best = videos[0].plan, c = await ctx.sys.insert("campaigns", { auto: true, name: `${p.title}, ${new Date().toISOString().slice(0, 10)}`.slice(0, 100), product_id: p.id, platform: "meta", cap: Math.floor(cap * 100) / 100, daily_budget: Math.round((cap / s.ad_days) * 100) / 100, days: s.ad_days, audience: `Adults in ${s.countries.join(", ")}. Facebook finds the people most likely to be interested`, copy: { headline: best.headline, primary_text: best.words.facebook.text, cta: "Shop now", provider: videos[0].provider }, status: "queued", videos: ads.map((a) => a.video_id), ads, next_run_at: at(0), is_demo: ctx.demo });
  await log({ sys: ctx.sys }, "paid.planned", `Planned a paid ad for “${p.title}”: ${ads.length} version${ads.length > 1 ? "s" : ""}, ${cash(Number(c.cap), ctx.workspace.currency)} at most over ${s.ad_days} days`, sys(c)); return c;
}

export async function advanceCampaign(ctx: Ctx, id: string): Promise<Campaign | null> {
  let c = await ctx.sys.get("campaigns", id); if (!c?.auto || !["queued", "building", "running", "stopped"].includes(c.status) || c.settled || (c.next_run_at && Date.parse(c.next_run_at) > Date.now()) || (c.run_lock && Date.parse(c.run_lock) > Date.now())) return c;
  const lock = at(6 * MIN), got = await ctx.sys.update("campaigns", id, { run_lock: lock }, { run_lock: c.run_lock ?? null, status: c.status }); if (!got) return c; c = got; let patch: Partial<Campaign> = {}; const s = await marketing(ctx), p = c.product_id ? await ctx.sys.get("products", c.product_id) : null;
  const save = async (x: Partial<Campaign>) => { const n = await ctx.sys.update("campaigns", id, x, { run_lock: lock }); if (!n) throw new AppError("Another worker took over.", 409); c = n; };
  try {
    if (c.status === "queued") {
      if (!ctx.demo) { const a = await meta.adSetup(ctx); if (!a.active) throw new AppError("Your Facebook ad account isn't active. Check its payment card.", 409, "ad_account"); if (a.currency !== ctx.workspace.currency) throw new AppError(`Your ad account uses ${a.currency}, but your store uses ${ctx.workspace.currency}. They have to match.`, 409, "currency_mismatch"); meta.moneyUnits(1, a.currency); if (a.min && Number(c.cap) / c.days < a.min) throw new AppError(`Facebook needs at least ${cash(a.min, a.currency)} a day. Use more money or fewer days.`, 409, "too_small"); }
      const ok = await ctx.sys.reserveAds(id);
      if (ok === "ok") { patch = { next_run_at: at(0) }; await log({ sys: ctx.sys }, "paid.reserved", `Set aside ${cash(Number(c.cap), ctx.workspace.currency)} for “${c.name}”`, sys(c)); }
      else if (ok === "over_month" || ok === "over_one") patch = { status: "stopped", settled: true, reason: ok === "over_month" ? "It would go over this month's ad money" : "It costs more than one ad may", next_run_at: null }; else if (ok === "off") patch = { status: "stopped", settled: true, reason: "Paid ads are off", next_run_at: null }; else patch = { next_run_at: at(10 * MIN) };
    } else if (c.status === "building") patch = ctx.demo ? { status: "running", starts_at: at(0), ends_at: at(c.days * 24 * HOUR), next_run_at: at(0) } : await build(ctx, c, p!, save);
    else patch = await watch(ctx, c, p, s);
    await clearAlert(ctx, "mkt:paid");
  } catch (e) {
    if (!(e instanceof AppError)) console.error("paid ad", e); const tries = c.tries + 1, why = e instanceof AppError ? e.message : "Something went wrong on my side.", give = c.status !== "running" && c.status !== "stopped" && (tries >= 6 || (e instanceof AppError && e.status === 409));
    patch = { tries, error: why, next_run_at: at(Math.min(tries * 10, 60) * MIN) }; await alert(ctx, { key: "mkt:paid", kind: "mkt_paid", message: `Paid ad problem. ${why.replace(/\.$/, "")}` });
    if (give) { // it never started, so no money moved: make sure, then let the money go
      const camp = c.remote.campaign as string | undefined, sure = !camp || (await tokenOf(ctx).then((t) => meta.setSwitch(t, camp, false).then(() => meta.switchState(t, camp))).then((x) => !x.on, () => false)); if (sure) patch = { ...patch, status: "stopped", settled: !c.remote.asked, reason: why, next_run_at: c.remote.asked ? at(6 * HOUR) : null };
    }
  } finally { c = (await ctx.sys.update("campaigns", id, { ...patch, run_lock: null }, { run_lock: lock })) ?? c; }
  return c;
}
const tokenOf = async (ctx: Ctx) => { const k = await readCredential<{ access_token: string }>(ctx, "meta"); if (!k) throw new AppError("Link Facebook again.", 409, "meta_not_connected"); return k.secret.access_token; };

/** Creates everything switched off, one piece per step, saving Meta's id each time. The switch goes on last, after checking the owner still wants it. */
async function build(ctx: Ctx, c: Campaign, p: Product, save: (x: Partial<Campaign>) => Promise<void>): Promise<Partial<Campaign>> {
  const a = await meta.adSetup(ctx), tag = `[DG-${c.id.slice(0, 8)}]`, r: Record<string, any> = { ...c.remote }, name = `${c.name} ${tag}`, ads = structuredClone(c.ads);
  if (!r.campaign) { r.campaign = (await meta.findByTag(a, "campaigns", tag)) ?? (await meta.makeCampaign(a, name)); r.pixel = a.pixel; await save({ remote: r, external_id: r.campaign }); }
  r.videos ??= {}; for (const x of ads) if (!r.videos[x.video_id]) { const v = await ctx.sys.get("ad_videos", x.video_id); if (!v?.url) throw new AppError("One of the videos is gone.", 409); r.videos[x.video_id] = await meta.sendAdVideo(a, v.url, `${v.hook} ${tag}`.slice(0, 100)); await save({ remote: r }); }
  for (const x of ads) { const st = await meta.adVideoState(a, r.videos[x.video_id]); if (st === "error") throw new AppError("Facebook couldn't use one of the videos.", 409); if (st === "wait") return { next_run_at: at(MIN) }; }
  if (!r.adset) { r.starts = at(10 * MIN); r.ends = at(10 * MIN + c.days * 24 * HOUR); const s = await marketing(ctx); r.adset = (await meta.findByTag(a, "adsets", tag)) ?? (await meta.makeAdSet({ ...a, pixel: r.pixel }, { name, campaign: r.campaign, cap: Number(c.cap), start: r.starts, end: r.ends, countries: s.countries, key: c.id })); await save({ remote: r }); }
  for (const [i, x] of ads.entries()) if (!x.external_id) { const v = (await ctx.sys.get("ad_videos", x.video_id))!, mine = `[DG-${x.code}]`, w = v.plan.words.facebook; x.external_id = (await meta.findByTag(a, "ads", mine)) ?? (await meta.makeAd(a, { name: `Version ${i + 1} ${mine}`, adset: r.adset, video: r.videos[x.video_id], poster: v.poster_url!, text: w.text, headline: v.plan.headline, link: storeLink(p, "meta", "paid", x.code)! })); await save({ ads }); }
  const s = await marketing(ctx), w = await ctx.sys.get("workspaces", ctx.workspace.id); if (!s.enabled || !s.paid_enabled || w?.emergency_stop) return { status: "stopped", settled: true, reason: "Paid ads were turned off before it started", next_run_at: null };
  for (const x of ads) await meta.setSwitch(a.token, x.external_id!, true); await meta.setSwitch(a.token, r.adset, true); r.asked = true; await save({ remote: r }); await meta.setSwitch(a.token, r.campaign, true);
  const now = await meta.switchState(a.token, r.campaign); if (!now.on) throw new AppError("Facebook didn't switch the ad on.", 502); await log({ sys: ctx.sys }, "paid.started", `Facebook confirmed “${c.name}” is on. It can cost ${cash(Number(c.cap), a.currency)} at most, until ${String(r.ends).slice(0, 10)}`, sys(c));
  return { status: "running", starts_at: r.starts, ends_at: r.ends, tries: 0, error: null, next_run_at: at(HOUR) };
}

/** Reads the real numbers, then keeps the rules: stop what loses money, switch off weak versions, and close the books when it's over. */
async function watch(ctx: Ctx, c: Campaign, p: Product | null, s: MarketingSettings): Promise<Partial<Campaign>> {
  let ads = structuredClone(c.ads); const over = !!c.ends_at && Date.parse(c.ends_at) < Date.now(), sold = await soldBy(ctx), camp = c.remote.campaign as string, token = ctx.demo ? "" : await tokenOf(ctx);
  // The store's own orders and Meta's count can differ, because each misses some. The larger one is shown, never the two added together.
  if (!ctx.demo) { const n = await meta.adNumbers(token, camp); ads = ads.map((a) => { const x = n.find((y) => y.id === a.external_id), own = sold[a.code] ?? { sales: 0, revenue: 0 }; return x ? { ...a, review: x.state, spend: x.spend, impressions: x.impressions, clicks: x.clicks, sales: Math.max(x.sales, own.sales), revenue: Math.max(x.revenue, own.revenue) } : a; }); }
  const totals = { ads, spend: sum(ads, "spend"), impressions: sum(ads, "impressions"), clicks: sum(ads, "clicks"), conversions: sum(ads, "sales"), revenue: sum(ads, "revenue"), metrics_synced_at: at(0), tries: 0, error: null };
  if (c.status === "stopped" || over) { // costs can still trickle in for a while after an ad ends
    const since = Date.parse(over && c.status !== "stopped" ? c.ends_at! : c.remote.stopped_at ?? c.ends_at ?? c.updated_at), done = ctx.demo || Date.now() - since > 48 * HOUR; if (c.status === "running") await log({ sys: ctx.sys }, "paid.ended", `“${c.name}” is finished. It spent ${cash(totals.spend, ctx.workspace.currency)} and brought ${totals.conversions} sale${totals.conversions === 1 ? "" : "s"}`, sys(c)); return { ...totals, ...(c.status === "running" ? { status: "ended" as const, remote: { ...c.remote, stopped_at: at(0) } } : {}), settled: done, next_run_at: done ? null : at(12 * HOUR) };
  }
  const v = judge({ ads }, s, p); if (v.stop) { await turnOff(ctx, c, token); await log({ sys: ctx.sys }, "paid.stopped", `Stopped “${c.name}”. ${v.stop}`, sys(c)); return { ...totals, status: "stopped", reason: v.stop, remote: { ...c.remote, stopped_at: at(0) }, next_run_at: at(6 * HOUR) }; }
  for (const o of v.off) { const a = ads.find((x) => x.video_id === o.video_id)!; if (!ctx.demo) await meta.setSwitch(token, a.external_id!, false); a.state = "off"; a.why = o.why; await log({ sys: ctx.sys }, "paid.version_off", `Switched off one version of “${c.name}”. ${o.why}`, sys(c)); }
  const bad = ads.filter((a) => a.state === "on" && a.review === "DISAPPROVED"); if (bad.length) await alert(ctx, { key: `mkt:review:${c.id}`, kind: "mkt_review", message: `Facebook didn't allow ${bad.length === ads.length ? "your ad" : "one version of your ad"} for “${p?.title ?? c.name}”` });
  if (v.good) await alert(ctx, { key: `mkt:raise:${c.id}`, kind: "mkt_raise", message: `“${p?.title ?? c.name}” is making money from ads. You could spend more on it` }); return { ...totals, next_run_at: at(3 * HOUR) };
}
async function turnOff(ctx: Ctx, c: Campaign, token?: string) { if (ctx.demo || !c.remote.campaign) return; const t = token || (await tokenOf(ctx)); await meta.setSwitch(t, c.remote.campaign, false); if ((await meta.switchState(t, c.remote.campaign)).on) throw new AppError("Facebook still shows this ad as on. Switch it off in Ads Manager.", 502); }
/** Stops paid ads now. Says plainly which ones Meta didn't confirm. */
export async function stopAds(ctx: Ctx, why: string, only?: string): Promise<{ stopped: number; unsure: string[] }> {
  const out = { stopped: 0, unsure: [] as string[] };
  for (const c of (await ctx.sys.list("campaigns", { eq: { auto: true }, in: { status: LIVE }, limit: 200 })).filter((x) => !only || x.id === only)) {
    try { await turnOff(ctx, c); const free = c.status === "queued" || (c.status === "building" && !c.remote.asked); if (await ctx.sys.update("campaigns", c.id, { status: "stopped", reason: why, settled: free, remote: { ...c.remote, stopped_at: at(0) }, next_run_at: free ? null : at(6 * HOUR) }, { status: LIVE })) { out.stopped++; await log({ sys: ctx.sys }, "paid.stopped", `Stopped “${c.name}”. ${why}`, sys(c)); } await clearAlert(ctx, `mkt:off:${c.id}`); }
    catch (e) { console.error("stop ad", c.id, e instanceof Error ? e.message : e); out.unsure.push(c.name); await alert(ctx, { key: `mkt:off:${c.id}`, kind: "mkt_off", message: `I couldn't confirm that “${c.name}” is off. I'll keep trying, but switch it off in Facebook Ads Manager to be sure` }); }
  } return out;
}
/** Starts the next paid ad when none is running, there's room in the budget, and there are videos worth paying for. */
export async function nextCampaign(ctx: Ctx, s: MarketingSettings, products: Product[]): Promise<Campaign | null> {
  if (!s.paid_enabled) return null; const all = await ctx.sys.list("campaigns", { eq: { auto: true }, limit: 1000 }); if (all.some((c) => LIVE.includes(c.status)) || Number(s.ad_month) - promised(all) < Number(s.ad_max) * 0.5) return null;
  const last = (id: string) => Math.max(0, ...all.filter((c) => c.product_id === id).map((c) => Date.parse(c.created_at))), earned = (id: string) => all.filter((c) => c.product_id === id).reduce((a, c) => a + Number(c.revenue) - Number(c.spend), 0);
  if (all.some((c) => c.status === "stopped" && Date.now() - Date.parse(c.created_at) < 24 * HOUR)) return null; // no rushing into another one right after a flop
  for (const p of [...products].sort((a, b) => earned(b.id) - earned(a.id) || last(a.id) - last(b.id))) { const h = (await history(ctx, p.id)).filter((x) => x.video.status === "ready" && x.video.approved_at && (ctx.demo || (x.video.url && x.video.provider !== "demo"))).sort((a, b) => (b.score ?? 4) - (a.score ?? 4)); if (h.length >= 2) return planCampaign(ctx, p, h.slice(0, 3).map((x) => x.video), s); } return null;
}
