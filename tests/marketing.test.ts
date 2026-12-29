import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actions } from "@/lib/actions";
import type { Ctx } from "@/lib/context";
import { saveCredential } from "@/lib/integrations/credentials";
import { clipInput } from "@/lib/integrations/video";
import { judge, promised, stopAfter } from "@/lib/marketing/judge";
import { atHour, marketingTick, planAhead, results } from "@/lib/marketing/jobs";
import { advanceCampaign, nextCampaign, planCampaign, stopAds } from "@/lib/marketing/paid";
import { advancePost, readStats, schedulePost } from "@/lib/marketing/posts";
import { fetchMedia } from "@/lib/marketing/files";
import { advanceVideo, makeAds, marketing } from "@/lib/marketing/studio";
import { chooseStyles, scoreAd, SOCIALS, STYLES } from "@/lib/marketing/styles";
import type { AdVideo, Campaign, MarketingSettings, PaidAd, SocialId, SocialPost } from "@/lib/types";
import { makeCtx } from "./helpers";
import { createSocial } from "./social-fakes.mjs";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR; let w: any, ctx: Ctx, prod: any;
const run = (n: keyof typeof actions, i: object) => (actions[n] as any).run(ctx, (actions[n] as any).input.parse(i));
const cfg = async (p: Partial<MarketingSettings>) => (await ctx.sys.update("marketing_settings", (await marketing(ctx)).id, p))!;
const words = Object.fromEntries(SOCIALS.map((s) => [s, { title: s === "youtube" || s === "facebook" ? "Paw cup" : "", text: `Look at this, ${s}`, hashtags: ["pets"] }]));
const video = (o: Partial<AdVideo> = {}) => ctx.sys.insert("ad_videos", { product_id: prod.id, style: "fix", hook: "Muddy paws?", provider: "claude", status: "ready", url: "https://media.example/full.mp4", clean_url: "https://media.example/clean.mp4", poster_url: "https://media.example/p.jpg", approved_at: new Date().toISOString(), plan: { concept: "c", hook_kind: "a question", hook: "Muddy paws?", headline: "Clean paws", cta: "See it", scenes: [], words } as any, ...o });
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const finish = async (id: string, n = 12) => { let p: SocialPost | null = null; for (let i = 0; i < n; i++) { p = await advancePost(ctx, id); if (["published", "private", "failed", "inbox"].includes(p!.status)) break; later(3 * MIN); } return p!; };
const drive = async (id: string, until: Campaign["status"][], n = 15) => { let c: Campaign | null = null; for (let i = 0; i < n; i++) { c = await advanceCampaign(ctx, id); if (until.includes(c!.status)) break; later(2 * MIN); } return c!; };

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50, toFake: ["Date"] }); vi.spyOn(console, "error").mockImplementation(() => {});
  for (const [k, v] of Object.entries({ ENCRYPTION_KEY: randomBytes(32).toString("base64"), APP_URL: "https://app.example", META_APP_ID: "m", META_APP_SECRET: "m", TIKTOK_CLIENT_KEY: "t", TIKTOK_CLIENT_SECRET: "t", GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "g", REPLICATE_API_TOKEN: "r", REPLICATE_CLIP_MODEL: "maker/moves", NEXT_PUBLIC_SUPABASE_URL: "http://x", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k", SUPABASE_SECRET_KEY: "k" })) vi.stubEnv(k, v);
  w = createSocial(); w.files["https://media.example/clean.mp4"] = Buffer.from("clean-video"); w.files["https://media.example/full.mp4"] = Buffer.from("full-video!"); vi.stubGlobal("fetch", w.fetch);
  ctx = await makeCtx(true); const raw = ctx.sys.insert.bind(ctx.sys); ctx.sys.insert = ((t: any, r: any) => raw(t, { is_demo: false, ...r })) as any; const far = new Date(Date.now() + 50 * DAY).toISOString();
  await saveCredential(ctx, "meta", { access_token: "user", pages: { P1: "page" } }, { account_ref: "act_1", expires_at: far, meta: { accounts: [{ id: "act_1", name: "A", currency: "USD" }], pages: [{ id: "P1", name: "Paw Shop", ig: { id: "IG1", username: "pawshop" } }], page: "P1" } });
  await saveCredential(ctx, "tiktok", { access_token: "t", refresh_token: "tr" }, { expires_at: far, meta: { name: "Paws" } }); await saveCredential(ctx, "youtube", { access_token: "g", refresh_token: "gr" }, { expires_at: far, meta: { name: "Paws" } });
  prod = await ctx.sys.insert("products", { title: "Paw cup", niche: "pets", price: 30, unit_cost: 5, shipping_cost: 3, description: "Cleans paws.", image_urls: ["https://media.example/a.jpg", "https://media.example/b.jpg"], external_id: "gid://shopify/Product/1", external_url: "https://shop.example/products/paw-cup", status: "published" });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("ordinary posts", () => {
  it.each(["instagram", "facebook", "youtube"] as SocialId[])("%s: is called live only after the platform says so, and goes out once", async (id) => {
    const p = await schedulePost(ctx, await video(), id, new Date(), "user"), one = await advancePost(ctx, p.id); expect(one!.status).toBe("sending"); expect(one!.external_id).toBeNull();
    const done = await finish(p.id); expect(done).toMatchObject({ status: "published" }); expect(done.external_id).toBeTruthy(); expect(done.confirmed_at).toBeTruthy(); expect(w.posts[id]).toHaveLength(1); expect(done.external_url).toContain("https://");
  });
  it("tiktok: sends a clean draft, waits for the person, and never says it's posted before they press post", async () => {
    const p = await schedulePost(ctx, await video(), "tiktok", new Date(), "user"), d = await finish(p.id); expect(d.status).toBe("inbox"); const t: any = Object.values(w.tt)[0]; expect(t.size).toBe("clean-video".length);
    later(2 * HOUR); expect((await advancePost(ctx, p.id))!.status).toBe("inbox"); t.status = "PUBLISH_COMPLETE"; t.post = "7123"; later(2 * HOUR); const n = await advancePost(ctx, p.id); expect(n).toMatchObject({ status: "published", external_id: "7123" }); expect(Object.keys(w.tt)).toHaveLength(1);
  });
  it.each([["instagram", "POST https://graph.facebook.com/v26.0/IG1/media_publish"], ["facebook", "POST https://graph.facebook.com/v26.0/P1/video_reels"], ["youtube", "PUT https://www.googleapis.com/upload"]] as [SocialId, string][])("%s: a lost answer never leads to a second post", async (id, match) => {
    const p = await schedulePost(ctx, await video(), id, new Date(), "user"); if (id === "facebook") { await advancePost(ctx, p.id); later(MIN); } w.fail(match, "after"); if (id === "instagram") for (let i = 0; i < 6; i++) { await advancePost(ctx, p.id); later(2 * MIN); }
    for (let i = 0; i < 8; i++) { await advancePost(ctx, p.id); later(35 * MIN); } expect((await ctx.sys.get("social_posts", p.id))!.status).toBe("published"); expect(w.posts[id]).toHaveLength(1);
  });
  it("youtube keeps new apps private: that is shown as private, not live", async () => { w.ytPrivacy = "private"; const p = await schedulePost(ctx, await video(), "youtube", new Date(), "user"); expect((await finish(p.id)).status).toBe("private"); });
  it("tries again later when a platform is down, then gives up and asks for help", async () => {
    w.fail("rupload", { status: 500, body: {} }, 99); const p = await schedulePost(ctx, await video(), "facebook", new Date(), "user"); await advancePost(ctx, p.id); const a = (await ctx.sys.get("social_posts", p.id))!; expect(a.tries).toBe(1); expect(Date.parse(a.next_run_at!) - Date.now()).toBeGreaterThan(4 * MIN);
    for (let i = 0; i < 6; i++) { later(7 * HOUR / 2); later(7 * HOUR / 2); await advancePost(ctx, p.id); } expect((await ctx.sys.get("social_posts", p.id))!.status).toBe("failed"); expect((await ctx.sys.list("alerts", { eq: { kind: "mkt_post" } })).length).toBe(1); expect(w.posts.facebook).toHaveLength(0);
  });
  it("asks to link again when the sign-in is gone, and stops at once", async () => {
    w.fail("/P1/video_reels", { status: 400, body: { error: { code: 190, message: "expired" } } }); const p = await schedulePost(ctx, await video(), "facebook", new Date(), "user"); expect((await advancePost(ctx, p.id))!.status).toBe("failed"); expect((await ctx.sys.list("alerts", { eq: { kind: "mkt_link" } })).length).toBe(1);
  });
  it("waits quietly when TikTok has too many drafts", async () => { w.lockTiktok = true; const p = await schedulePost(ctx, await video(), "tiktok", new Date(), "user"), r = await advancePost(ctx, p.id); expect(r).toMatchObject({ status: "scheduled", tries: 1 }); expect(r!.error).toContain("5 drafts"); });
  it("posts one video to one platform once, and never posts example words or unfinished videos", async () => {
    const v = await video(); await schedulePost(ctx, v, "facebook", new Date(), "user"); await expect(schedulePost(ctx, v, "facebook", new Date(), "user")).rejects.toThrow("already going"); await expect(schedulePost(ctx, await video({ provider: "demo" }), "facebook", new Date(), "user")).rejects.toThrow("example ad"); await expect(schedulePost(ctx, await video({ status: "render", url: null }), "facebook", new Date(), "user")).rejects.toThrow("isn't finished");
  });
  it("two workers can't send the same post", async () => { const p = await schedulePost(ctx, await video(), "facebook", new Date(), "user"); await Promise.all([advancePost(ctx, p.id), advancePost(ctx, p.id), advancePost(ctx, p.id)]); expect(Object.keys(w.reel)).toHaveLength(1); });
  it("nothing goes out while the emergency stop is on", async () => { const p = await schedulePost(ctx, await video(), "facebook", new Date(), "user"); await ctx.sys.update("workspaces", ctx.workspace.id, { emergency_stop: true }); await expect(advancePost(ctx, p.id)).rejects.toThrow("emergency stop"); expect(w.calls.filter((c: string) => c.startsWith("POST"))).toHaveLength(0); });
  it("reads views from every platform and ties sales to the post they came from", async () => {
    for (const id of ["instagram", "youtube"] as SocialId[]) await finish((await schedulePost(ctx, await video(), id, new Date(), "user")).id); await readStats(ctx); const l = await ctx.sys.list("social_posts"); expect(l.map((p) => p.views).sort()).toEqual([300, 900]); expect(l.find((p) => p.platform === "youtube")!.shares).toBeNull();
    await ctx.sys.insert("orders", { order_number: "#1", total: 30, ad_code: l.find((p) => p.platform === "instagram")!.code }); expect(await results(ctx)).toMatchObject({ posted: 2, views: 1200, sales: 1, revenue: 30 });
  });
});

describe("paid ads", () => {
  const on = (p: Partial<MarketingSettings> = {}) => cfg({ enabled: true, enabled_at: new Date().toISOString(), paid_enabled: true, ad_max: 20, ad_month: 50, ad_days: 4, ...p });
  it("sets the money aside first, builds everything switched off, and turns the campaign on last", async () => {
    const s = await on(), c = await planCampaign(ctx, prod, [await video(), await video({ hook: "Two" })], s), r = await drive(c.id, ["running"]); expect(r.status).toBe("running"); const camp: any = Object.values(w.ads.campaigns)[0], set: any = Object.values(w.ads.adsets)[0];
    expect(camp.status).toBe("ACTIVE"); expect(set.lifetime_budget).toBe("2000"); expect(set.daily_budget).toBeUndefined(); expect(Date.parse(set.end_time) - Date.parse(set.start_time)).toBe(4 * DAY); expect(Object.keys(w.ads.ads)).toHaveLength(2); expect(camp.objective).toBe("OUTCOME_TRAFFIC");
    const posts = w.calls.filter((x: string) => x.startsWith("POST https://graph") || x.startsWith("POST graph")); expect(posts.at(-1)).toContain(Object.keys(w.ads.campaigns)[0]); const creative = JSON.parse((Object.values(w.ads.ads)[0] as any).creative).object_story_spec; expect(creative.video_data.call_to_action.value.link).toContain("utm_content=dg");
  });
  it("aims for sales when the store's pixel is really sending visits", async () => { w.pixels = [{ id: "PX", last_fired_time: new Date().toISOString() }]; const c = await planCampaign(ctx, prod, [await video()], await on()); await drive(c.id, ["running"]); expect((Object.values(w.ads.campaigns)[0] as any).objective).toBe("OUTCOME_SALES"); expect((Object.values(w.ads.adsets)[0] as any).promoted_object).toContain("PX"); });
  it.each(["/campaigns", "/adsets", "/ads"])("a lost answer from Meta (%s) never makes a second one", async (edge) => { const c = await planCampaign(ctx, prod, [await video()], await on()); w.fail(`POST https://graph.facebook.com/v26.0/act_1${edge}`, "after"); for (let i = 0; i < 12; i++) { const x = await advanceCampaign(ctx, c.id); if (x!.status === "running") break; later(70 * MIN); } expect((await ctx.sys.get("campaigns", c.id))!.status).toBe("running"); expect(Object.keys(w.ads[edge.slice(1)])).toHaveLength(1); });
  it("can't go past the month, even with many ads at once", async () => {
    const s = await on(), v = await video(), l = []; for (let i = 0; i < 4; i++) l.push(await ctx.sys.insert("campaigns", { auto: true, name: `c${i}`, product_id: prod.id, cap: 20, days: 4, status: "queued", ads: [], videos: [v.id], next_run_at: new Date().toISOString() })); const r = await Promise.all(l.map((c) => ctx.sys.reserveAds(c.id))); expect(r.filter((x) => x === "ok")).toHaveLength(2); expect(r.filter((x) => x === "over_month")).toHaveLength(2); expect(promised(await ctx.sys.list("campaigns"))).toBe(40); await expect(planCampaign(ctx, prod, [v], { ...s, ad_month: 45 })).rejects.toThrow("used up");
  });
  it("an ad still running from last month keeps its place in the budget, and a finished one frees what it didn't spend", async () => { const c = { auto: true, cap: 20, spend: 6, reserved_at: "2020-01-01", settled: false } as Campaign; expect(promised([c])).toBe(20); expect(promised([{ ...c, settled: true }])).toBe(0); expect(promised([{ ...c, settled: true, reserved_at: new Date().toISOString() }])).toBe(6); });
  it("refuses when paid ads are off, the currency differs or the ad account isn't active", async () => {
    const c = await planCampaign(ctx, prod, [await video()], await on()); await cfg({ paid_enabled: false }); expect(await advanceCampaign(ctx, c.id)).toMatchObject({ status: "stopped", reason: "Paid ads are off", settled: true });
    await on(); w.account.currency = "ILS"; const d = await planCampaign(ctx, prod, [await video()], await on()); expect((await advanceCampaign(ctx, d.id))!.status).toBe("stopped"); w.account = { ...w.account, currency: "USD", account_status: 2 }; const e = await planCampaign(ctx, prod, [await video()], await on()); expect((await advanceCampaign(ctx, e.id))!.status).toBe("stopped"); expect(Object.keys(w.ads.campaigns)).toHaveLength(0);
  });
  it("stops an ad that spends without selling, and Meta confirms it's off", async () => {
    const c = await planCampaign(ctx, prod, [await video()], await on()); let r = await drive(c.id, ["running"]); const ad = r.ads[0].external_id!; w.numbers[ad] = { spend: "19.50", impressions: "4000", inline_link_clicks: "9" }; later(4 * HOUR); r = (await advanceCampaign(ctx, c.id))!; expect(r).toMatchObject({ status: "stopped", spend: 19.5 }); expect(r.reason).toContain("sold nothing"); expect((Object.values(w.ads.campaigns)[0] as any).status).toBe("PAUSED"); expect(r.settled).toBe(false); later(3 * DAY); expect((await advanceCampaign(ctx, c.id))!.settled).toBe(true);
  });
  it("counts a sale once when both the store and Meta saw it", async () => { const c = await planCampaign(ctx, prod, [await video()], await on()); let r = await drive(c.id, ["running"]); const a = r.ads[0]; w.numbers[a.external_id!] = { spend: "8", impressions: "2000", inline_link_clicks: "30", actions: [{ action_type: "omni_purchase", value: "1" }, { action_type: "purchase", value: "1" }], action_values: [{ action_type: "omni_purchase", value: "30" }] }; await ctx.sys.insert("orders", { order_number: "#1", total: 30, ad_code: a.code }); later(4 * HOUR); r = (await advanceCampaign(ctx, c.id))!; expect(r).toMatchObject({ status: "running", conversions: 1, revenue: 30 }); });
  it("the emergency stop switches paid ads off at Meta, and says so when Meta doesn't confirm", async () => {
    const c = await planCampaign(ctx, prod, [await video()], await on()); await drive(c.id, ["running"]); w.fail(`POST https://graph.facebook.com/v26.0/${Object.keys(w.ads.campaigns)[0]}`, "before", 9); const r: any = await run("workspace.stop", { on: true }); expect(r.ads_unsure).toHaveLength(1); expect((await ctx.sys.get("campaigns", c.id))!.status).toBe("running"); expect((await ctx.sys.list("alerts", { eq: { kind: "mkt_off" } })).length).toBe(1);
    w.faults = []; await marketingTick(ctx); expect((await ctx.sys.get("campaigns", c.id))!.status).toBe("stopped"); expect((Object.values(w.ads.campaigns)[0] as any).status).toBe("PAUSED");
  });
  it("won't switch on if the owner stopped it while it was being built", async () => { const c = await planCampaign(ctx, prod, [await video()], await on()); await advanceCampaign(ctx, c.id); later(MIN); await advanceCampaign(ctx, c.id); await cfg({ enabled: false }); later(2 * MIN); const r = await drive(c.id, ["running", "stopped"]); expect(r.status).toBe("stopped"); expect(Object.values(w.ads.campaigns).every((x: any) => x.status === "PAUSED")).toBe(true); });
  it("one ad at a time, only for things with two finished videos", async () => { const s = await on(); await video(); expect(await nextCampaign(ctx, s, [prod])).toBeNull(); await video(); expect((await nextCampaign(ctx, s, [prod]))?.status).toBe("queued"); expect(await nextCampaign(ctx, s, [prod])).toBeNull(); });
  it("needs an owner to allow paid ads, and sane limits", async () => { expect(actions["paid.on"].admin && actions["marketing.on"].admin && actions["post.now"].admin).toBe(true); expect(() => (actions["paid.on"] as any).input.parse({ agree: true, ad_max: 90, ad_month: 50, ad_days: 4, countries: ["US"] })).toThrow(); });
  describe("rules", () => {
    const ad = (o: Partial<PaidAd>): PaidAd => ({ video_id: "a", code: "x", external_id: "1", state: "on", spend: 0, impressions: 0, clicks: 0, sales: 0, revenue: 0, ...o }), s = { ad_max: 100, ad_stop: null } as MarketingSettings;
    it("stops at twice what one sale leaves, or at the owner's own number", () => { const p = { price: 30, unit_cost: 5, shipping_cost: 3, fee_percent: 2.9, fee_fixed: 0.3, ad_cost: 0 } as any; expect(stopAfter(s, p)).toBeCloseTo(41.66, 1); expect(stopAfter({ ...s, ad_stop: 12 }, p)).toBe(12); expect(judge({ ads: [ad({ spend: 41 })] }, s, p).stop).toBeNull(); expect(judge({ ads: [ad({ spend: 42 })] }, s, p).stop).toContain("sold nothing"); });
    it("stops when each sale costs more than it leaves", () => { const p = { price: 30, unit_cost: 5, shipping_cost: 3, fee_percent: 2.9, fee_fixed: 0.3 } as any; expect(judge({ ads: [ad({ spend: 49, sales: 1 })] }, s, p).stop).toContain("Each sale cost"); expect(judge({ ads: [ad({ spend: 20, sales: 2 })] }, s, p)).toMatchObject({ stop: null, good: true }); });
    it("switches off a clearly weaker version but always leaves one", () => { const v = judge({ ads: [ad({ video_id: "a", impressions: 3000, clicks: 90 }), ad({ video_id: "b", impressions: 3000, clicks: 9 })] }, s, null); expect(v.off.map((x) => x.video_id)).toEqual(["b"]); expect(judge({ ads: [ad({ video_id: "b", impressions: 9000, clicks: 1 })] }, s, null).off).toEqual([]); expect(judge({ ads: [ad({ video_id: "a", impressions: 3000, clicks: 90 }), ad({ video_id: "b", impressions: 400, clicks: 0 })] }, s, null).off).toEqual([]); });
  });
});

describe("the studio", () => {
  it("never pays for the same clip twice when an answer is lost, and still makes the ad", async () => {
    await expect(makeAds(ctx, prod, { count: 1, origin: "person" })).rejects.toThrow("the AI isn't switched on"); // a real account never gets template words
    vi.stubEnv("ANTHROPIC_API_KEY", "k"); const plain = globalThis.fetch, say = (o: unknown) => new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", content: [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o) }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { "content-type": "application/json" } });
    const ad = { concept: "Fix it", hook: "Muddy paws?", scenes: [{ say: "Muddy paws again?", show: "Muddy paws?", photo: 0, motion: "slow push in", look: "burst", points: [] }, { say: "Dip and twist.", show: "Dip", photo: 1, motion: "turn", look: "close", points: [] }, { say: "Dry the paw.", show: "Dry", photo: 0, motion: "turn", look: "float", points: [] }, { say: "Get yours today.", show: "", photo: 1, motion: "still", look: "float", points: [] }], headline: "Clean paws", cta: "See it", words };
    vi.stubGlobal("fetch", async (u: any, i: any) => { const url = String(u?.url ?? u); if (!url.includes("api.anthropic.com")) return plain(u, i); const b = String(i?.body ?? (await u.text())); return b.includes("web_search") ? say("Similar cups are bought by dog owners.") : say(b.includes("real selling points") ? { summary: "Paw cup.", points: [{ point: "Cleans paws", why: "Your page" }], buyers: "Dog owners", worries: ["Is it hard to use?"], plan: "Post short videos." } : { ads: [ad] }); });
    const [v] = await makeAds(ctx, prod, { count: 1, origin: "person", ai: true }); w.fail("POST https://api.replicate.com", "after"); await advanceVideo(ctx, v.id); const r = (await advanceVideo(ctx, v.id))!; expect(r.clips.map((c) => c.state)).toEqual(["failed", "making", "making"]); expect(Object.keys(w.clips)).toHaveLength(3); expect(Number(r.cost_usd)).toBe(1.5); /* the lost one may have been paid for, so it counts */ const i = (Object.values(w.clips)[1] as any).input; expect(i).toMatchObject({ start_image: "https://media.example/b.jpg", duration: 5, aspect_ratio: "9:16", generate_audio: false });
  });
  it("needs a real photo, and refuses models that would invent the product", async () => { const p = await ctx.sys.insert("products", { title: "No photo" }); await expect(makeAds(ctx, p, { count: 1, origin: "person" })).rejects.toThrow("Add a photo"); expect(() => clipInput({ prompt: { type: "string" } }, "x", "y")).toThrow("can't start from a photo"); });
  it("won't download from private or strange addresses", async () => { for (const u of ["http://media.example/a", "https://127.0.0.1/a", "https://[::1]/a", "https://media.example:8443/a", "/etc/passwd"]) await expect(fetchMedia(u, 5)).rejects.toThrow(); });
  it("starts with different kinds, then leans on what worked without giving up on testing", () => {
    expect(new Set(chooseStyles([], 3).map((x) => x.style.id)).size).toBe(3); const tried = [...Array(3).fill({ style: "show", hook_kind: "a question", score: 14 }), ...Array(3).fill({ style: "fix", hook_kind: "a direct promise of what they will see", score: 2 })], p = chooseStyles(tried, 6); expect(p.filter((x) => x.style.id === "show").length).toBeGreaterThanOrEqual(2); expect(p.some((x) => !["show", "fix"].includes(x.style.id))).toBe(true);
    expect(scoreAd([{ views: 50, likes: 50, comments: 0, shares: 0, code: "a" }], {}, {})).toBeNull(); expect(STYLES.length).toBe(12); expect(chooseStyles([], 11).some((x) => x.style.id === "before")).toBe(false);
  });
});

describe("on its own", () => {
  it("plans a week for each linked account, in the evening where the owner lives, and doesn't plan twice", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "k"); for (let i = 0; i < 3; i++) await video(); const s = await cfg({ enabled: true, posts_per_week: 3, post_hour: 18, time_zone: "Asia/Jerusalem", max_videos_month: 1 }); const made = vi.fn(); vi.spyOn(console, "log").mockImplementation(made); await planAhead(ctx, s).catch(() => {}); const l = await ctx.sys.list("social_posts"); expect(l.length).toBe(12); const hours = l.map((p) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(new Date(p.scheduled_at)))); expect(Math.min(...hours)).toBeGreaterThanOrEqual(18); await planAhead(ctx, s).catch(() => {}); expect((await ctx.sys.list("social_posts")).length).toBe(12); expect(atHour(new Date("2026-01-01T17:30:00Z"), 18, "UTC").toISOString()).toBe("2026-01-01T18:00:00.000Z");
  });
  it("holds videos back until the owner has seen them, when asked to", async () => { vi.stubEnv("ANTHROPIC_API_KEY", "k"); await video({ approved_at: null, origin: "autopilot" }); const s = await cfg({ enabled: true, posts_per_week: 1 }); await planAhead(ctx, s); expect(await ctx.sys.list("social_posts")).toHaveLength(0); });
  it("turning it off cancels what it planned but keeps what the person planned", async () => { const a = await video({ origin: "autopilot" }), b = await video({ origin: "person" }), t = new Date(Date.now() + DAY); await schedulePost(ctx, a, "facebook", t, "system"); await schedulePost(ctx, b, "facebook", t, "user"); await cfg({ enabled: true }); await run("marketing.off", {}); expect((await ctx.sys.list("social_posts")).map((p) => p.status).sort()).toEqual(["cancelled", "scheduled"]); });
  it("a failed post can be sent again without sending the same upload twice", async () => { const v = await video(), p = await schedulePost(ctx, v, "facebook", new Date(), "user"); await advancePost(ctx, p.id); later(MIN); await advancePost(ctx, p.id); await ctx.sys.update("social_posts", p.id, { status: "failed" }); const n: any = await run("post.again", { id: p.id }); expect(n.remote.video).toBe(Object.keys(w.reel)[0]); await finish(n.id); expect(w.posts.facebook).toHaveLength(1); });
  it("in practice nothing ever leaves the app", async () => { ctx = await makeCtx(false); prod = await ctx.sys.insert("products", { title: "Paw cup", status: "simulated", price: 20, unit_cost: 3 }); const v = await video({ is_demo: true, url: null }); const p = await schedulePost(ctx, v, "instagram", new Date(), "user"); expect((await advancePost(ctx, p.id))!.status).toBe("practice"); expect(w.calls).toHaveLength(0); });
  it("stopping everything leaves no paid ad behind", async () => { expect(await stopAds(ctx, "x")).toEqual({ stopped: 0, unsure: [] }); });
});
