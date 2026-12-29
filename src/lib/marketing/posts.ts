import "server-only";
import { alert, clearAlert } from "../autopilot/engine";
import { assertNotStopped, log, type Ctx } from "../context";
import { env } from "../env";
import { AppError } from "../errors";
import { accounts, ports, PostError, providerOf } from "../integrations/social";
import type { AdVideo, Product, SocialId, SocialPost, TrackLink } from "../types";
import { fetchMedia } from "./files";
import { PLATFORMS } from "./styles";

const MIN = 60_000, HOUR = 60 * MIN, at = (ms: number) => new Date(Date.now() + ms).toISOString();
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"; export const newCode = () => "dg" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => LETTERS[b % LETTERS.length]).join("");
/** The product's page in the store, marked so the store's own order shows which post or ad it came from. */
export function storeLink(p: Pick<Product, "external_url">, platform: string, kind: "organic" | "paid", code: string) { if (!p.external_url) return null; const u = new URL(p.external_url); for (const [k, v] of [["utm_source", platform], ["utm_medium", kind === "paid" ? "paid" : "social"], ["utm_campaign", "dropgenius"], ["utm_content", code]]) u.searchParams.set(k, v); return u.href; }
export const goLink = (code: string) => `${env.appUrl}/go/${code}`;
const publicSite = () => env.appUrl.startsWith("https://");
/** One link per account for the profile page, because Instagram and TikTok don't allow links under a post. It always leads to the newest product posted there. */
export async function profileLink(ctx: Ctx, platform: SocialId, p?: Product): Promise<TrackLink | null> {
  const [old] = await ctx.sys.list("track_links", { eq: { kind: "profile", platform }, limit: 1 }), url = p && storeLink(p, platform, "organic", old?.code ?? "x"); if (old) { if (url && url !== old.url) return ctx.sys.update("track_links", old.id, { url }); return old; }
  if (!p?.external_url) return null; const code = newCode(); return ctx.sys.insert("track_links", { code, kind: "profile", platform, url: storeLink(p, platform, "organic", code)!, is_demo: ctx.demo });
}
export async function schedulePost(ctx: Ctx, v: AdVideo, platform: SocialId, when: Date, who: "user" | "system"): Promise<SocialPost> {
  const p = await ctx.sys.get("products", v.product_id); if (!p) throw new AppError("That product is gone.", 404); if (v.status !== "ready" || (!ctx.demo && !v.url)) throw new AppError("This video isn't finished yet.", 409, "not_ready");
  if (!ctx.demo && (v.is_demo || v.provider === "demo")) throw new AppError("This is an example ad. Make a new one with the AI switched on before posting it.", 409, "example");
  const acc = ctx.demo ? null : (await accounts(ctx)).find((a) => a.id === platform); if (!ctx.demo && !acc?.linked) throw new AppError(`Link your ${PLATFORMS[platform].name} first.`, 409, "not_linked");
  const w = v.plan.words[platform], code = newCode(), url = storeLink(p, platform, "organic", code) ?? (ctx.demo ? "https://example.com/" : null); if (url) await ctx.sys.insert("track_links", { code, kind: "post", platform, url, is_demo: v.is_demo });
  const link = url && publicSite() ? goLink(code) : url, body = [w.text, platform === "facebook" || platform === "youtube" ? link && `See it here: ${link}` : null, w.hashtags.map((h) => `#${h}`).join(" ")].filter(Boolean).join("\n\n");
  const post = await ctx.sys.insert("social_posts", { video_id: v.id, product_id: p.id, platform, account: acc?.name ?? "Practice account", title: w.title || null, body, code, scheduled_at: when.toISOString(), next_run_at: when.toISOString(), is_demo: v.is_demo, remote: platform === "youtube" ? { ai: (v.made_with.clips ?? 0) > 0 } : {} }).catch((e) => { throw e instanceof AppError && e.code === "duplicate" ? new AppError(`This video is already going to ${PLATFORMS[platform].name}.`, 409, "duplicate") : e; });
  if (!v.approved_at && who === "user") await ctx.sys.update("ad_videos", v.id, { approved_at: at(0) }); await profileLink(ctx, platform, p);
  await log({ sys: ctx.sys }, "post.scheduled", `Planned “${v.hook}” for ${PLATFORMS[platform].name}`, { actor_type: who, actor_id: who === "user" ? ctx.user.id : null, entity_table: "social_posts", entity_id: post.id, is_demo: v.is_demo, metadata: { paid: false } }); return post;
}
const WAITS = [5, 30, 120, 360]; // minutes between tries
/** Moves one post forward. It is only marked as published once the platform has confirmed it. */
export async function advancePost(ctx: Ctx, id: string): Promise<SocialPost | null> {
  let p = await ctx.sys.get("social_posts", id); if (!p || !["scheduled", "sending", "inbox"].includes(p.status) || (p.next_run_at && Date.parse(p.next_run_at) > Date.now()) || (p.run_lock && Date.parse(p.run_lock) > Date.now())) return p; await assertNotStopped(ctx);
  const lock = at(6 * MIN), got = await ctx.sys.update("social_posts", id, { run_lock: lock }, { run_lock: p.run_lock ?? null, status: p.status }); if (!got) return p; p = got; let patch: Partial<SocialPost> = {}; const name = PLATFORMS[p.platform].name, key = `mkt:post:${p.id}`, sys = { actor_type: "system" as const, entity_table: "social_posts", entity_id: p.id, is_demo: p.is_demo };
  try {
    if (ctx.demo) { patch = { status: "practice", next_run_at: null }; await log({ sys: ctx.sys }, "post.practice", `Pretended to post “${p.body.split("\n")[0]}” on ${name}`, sys); }
    else {
      const v = await ctx.sys.get("ad_videos", p.video_id); if (!v?.url) throw new PostError("The video is gone."); const file = p.platform === "tiktok" ? v.clean_url ?? v.url : v.url;
      const w = await ports[p.platform].step(ctx, p, { url: file, bytes: () => fetchMedia(file, 60) }, async (remote) => { const n = await ctx.sys.update("social_posts", id, { remote, status: "sending" }, { run_lock: lock }); if (!n) throw new PostError("Another worker took over.", false); p = n; });
      if (w.state === "wait") { if (Date.now() - Date.parse(p.scheduled_at) > 24 * HOUR && p.status === "sending") throw new PostError(`${name} still hasn't confirmed it after a day. Look there before trying again.`); patch = { status: p.status === "inbox" ? "inbox" : "sending", next_run_at: at(w.after * 1000) }; }
      else if (w.state === "inbox") {
        if (p.status !== "inbox") await log({ sys: ctx.sys }, "post.inbox", `Sent a draft to your TikTok inbox: “${v.hook}”. It isn't posted until you press post`, sys);
        const old = Date.now() - Date.parse(p.scheduled_at) > 7 * 24 * HOUR; patch = old ? { status: "cancelled", next_run_at: null, error: "You didn't post this draft" } : { status: "inbox", next_run_at: at(HOUR), tries: 0, error: null };
      } else { patch = { status: w.state, external_id: w.id, external_url: w.url, confirmed_at: at(0), next_run_at: null, error: null }; await log({ sys: ctx.sys }, "post.published", w.state === "published" ? `${name} confirmed: “${v.hook}” is live` : `${name} took “${v.hook}”, but only you can see it`, { ...sys, metadata: { id: w.id, url: w.url, paid: false } }); }
    } await clearAlert(ctx, key); if (patch.confirmed_at) await clearAlert(ctx, `mkt:link:${providerOf(p.platform)}`);
  } catch (e) {
    if (!(e instanceof AppError)) console.error("post", e); const tries = p.tries + 1, never = (e instanceof PostError && e.never) || tries > WAITS.length, message = e instanceof AppError ? e.message : "Something went wrong on my side.";
    patch = never ? { status: "failed", error: message, tries, next_run_at: null } : { error: message, tries, next_run_at: at(WAITS[tries - 1] * MIN) };
    if (e instanceof PostError && e.relink) { const pr = providerOf(p.platform), [c] = await ctx.sys.list("integration_credentials", { eq: { provider: pr }, limit: 1 }); if (c) await ctx.sys.update("integration_credentials", c.id, { meta: { ...c.meta, broken: "Link it again" } }); await alert(ctx, { key: `mkt:link:${pr}`, kind: "mkt_link", message: message.replace(/\.$/, "") }); }
    else if (never) await alert(ctx, { key, kind: "mkt_post", message: `I couldn't post on ${name}. ${message.replace(/\.$/, "")}` });
    await log({ sys: ctx.sys }, never ? "post.failed" : "post.retry", never ? `Not posted on ${name}: ${message}` : `${name} didn't take it yet: ${message} I'll try again in ${WAITS[tries - 1]} minutes`, sys);
  } finally { p = (await ctx.sys.update("social_posts", id, { ...patch, run_lock: null }, { run_lock: lock })) ?? p; }
  return p;
}
/** Reads views and reactions for posts from the last month. A number a platform doesn't give stays empty. */
export async function readStats(ctx: Ctx, limit = 40) {
  const due = (await ctx.sys.list("social_posts", { in: { status: ["published", "private"] }, gte: { confirmed_at: at(-30 * 24 * HOUR) }, limit: 500 })).filter((p) => !p.stats_at || Date.now() - Date.parse(p.stats_at) > (Date.now() - Date.parse(p.confirmed_at!) < 3 * 24 * HOUR ? 5 : 20) * HOUR).slice(0, limit); let done = 0;
  for (const p of due) { try { const s = await ports[p.platform].stats(ctx, p); await ctx.sys.update("social_posts", p.id, { ...(s ?? {}), stats_at: at(0) }); done++; } catch (e) { if (!(e instanceof AppError)) console.error("stats", e); await ctx.sys.update("social_posts", p.id, { stats_at: at(0) }); if (e instanceof PostError && e.relink) break; } } return done;
}
