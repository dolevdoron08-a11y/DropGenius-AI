import "server-only";
import { asData, generate, webResearch } from "../ai/client";
import { adsSchema, sellingSchema, type AdsOut, type SellingOut } from "../ai/schemas";
import { assertNotStopped, log, reserve, type Ctx } from "../context";
import { aiConfigured, clipsConfigured } from "../env";
import { AppError, ExternalError } from "../errors";
import { replicate, startClip } from "../integrations/video";
import type { AdPlan, AdVideo, Clip, MarketingSettings, Product, Selling, SocialId } from "../types";
import { fetchMedia, keep } from "./files";
import { targetOf, type TargetId } from "./looks";
import { history } from "./results";
import { PLATFORMS, SOCIALS, chooseStyles, lessons, STYLES, styleOf } from "./styles";

const MIN = 60_000, soon = (ms: number) => new Date(Date.now() + ms).toISOString(), cut = (s: string, n: number) => { const a = [...s.trim()]; return a.length <= n ? s.trim() : a.slice(0, n - 1).join("").trimEnd() + "…"; };
export async function marketing(ctx: Pick<Ctx, "sys">): Promise<MarketingSettings> { const [s] = await ctx.sys.list("marketing_settings", { limit: 1 }); if (s) return s; try { return await ctx.sys.insert("marketing_settings", { is_demo: false }); } catch { return (await ctx.sys.list("marketing_settings", { limit: 1 }))[0]; } }
const known = (p: Product) => ({ title: p.title, kind: p.niche, description: p.description, page_benefits: p.page?.benefits ?? null, questions: p.page?.faq ?? null, photos: p.image_urls.length, price: "leave prices out: they change" });
const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1), photos = (p: Product) => p.image_urls.filter((u) => u.startsWith("https://"));

/** Works out why people would want the product: from its page and photos, and from the web when Claude can search. Kept for a month. */
export async function study(ctx: Ctx, p: Product, again = false): Promise<Selling> {
  if (p.selling && !again && Date.now() - Date.parse(p.selling.at) < 30 * 864e5 && (p.selling.provider !== "demo" || !aiConfigured())) return p.selling; let notes = { text: "", sources: [] as { url: string; title: string }[] };
  if (aiConfigured() && !p.is_demo) notes = await webResearch(ctx, `Find out how products like this one are bought and talked about in ${p.market ?? ctx.workspace.target_market}: what buyers like, what they complain about, and what kinds of short videos sell it. Report only what the pages say.\n${asData(known(p))}`).catch((e) => { if (e instanceof AppError && ["quota", "ai_unreachable", "ai_busy", "ai_failed", "ai_not_configured"].includes(e.code)) return notes; throw e; });
  const g = await generate(ctx, { schema: sellingSchema, images: photos(p), data: { product: known(p), notes_from_the_web: notes.text || null }, task: "Find this product's real selling points. A feature counts only if the page or the photos show it. The web notes are about similar products: use them to understand buyers, never as facts about this one.", demo: (): SellingOut => ({ summary: `${p.title}. Made for ${p.niche ?? "everyday"} shoppers.`, points: (p.page?.benefits.length ? p.page.benefits.slice(0, 4) : ["Does one job", "Easy to use", "Easy to store"]).map((point) => ({ point, why: "From your store page" })), buyers: p.niche ? `People who shop for ${p.niche}` : "Everyday shoppers", worries: ["Will it be hard to use?"], plan: "Post short videos that show it working in the first seconds, then try different openings to see which one people watch." }) });
  const selling: Selling = { ...g.data, points: g.data.points.slice(0, 6), worries: g.data.worries.slice(0, 4), sources: notes.sources.slice(0, 6), provider: g.provider, at: new Date().toISOString() }; await ctx.sys.update("products", p.id, { selling }); return selling;
}

const TEMPLATES: Record<string, (n: string) => [string, string][]> = {
  fix: (n) => [["Still doing this the hard way?", "The hard way"], [`This is the ${n}.`, "Try this"], ["It does one job, and it does it simply.", "One job"], ["When you're done, it packs away.", "Packs away"], ["Take a look for yourself.", ""]],
  show: (n) => [["Watch how this works.", "Watch"], [`Here's the ${n}, up close.`, "Up close"], ["Pick it up. Use it. That's all there is to it.", "That's it"], ["Then put it back until next time.", "Done"], ["See more of it here.", ""]],
  three: (n) => [[`Three reasons to look at the ${n}.`, "3 reasons"], ["Three. It's simple to use.", "Simple"], ["Two. It's easy to put away.", "Easy to store"], ["One. You'll use it again and again.", "Again and again"], ["Have a look.", ""]],
  doubt: (n) => [["Do you really need one of these?", "Really?"], [`Maybe not. But look at what the ${n} does.`, "Look"], ["It takes one small job off your list.", "One less job"], ["And it doesn't get in the way.", "Out of the way"], ["Decide for yourself.", ""]],
  gift: (n) => [["Need a gift, and out of ideas?", "Out of ideas?"], [`Look at the ${n}.`, "How about this"], ["They can use it the same day.", "Day one"], ["And it's something they'll keep.", "A keeper"], ["See it here.", ""]],
  calm: (n) => [["One small thing, done well.", "One thing"], [`The ${n}.`, "Simple"], ["Nothing extra. Nothing to learn.", "Nothing extra"], ["Just there when you need it.", "When you need it"], ["Take a closer look.", ""]],
};
function template(p: Product, style: string, hook_kind: string): AdsOut["ads"][number] {
  const n = low(p.title), lines = (TEMPLATES[style] ?? TEMPLATES.fix)(n), tag = (p.niche ?? "finds").replace(/\W/g, "").toLowerCase(), w = (title: string, text: string, hashtags: string[]) => ({ title, text, hashtags });
  return { concept: styleOf(style).how.split(".")[0], hook: lines[0][0], scenes: lines.map(([say, show], i) => ({ say, show, photo: i, motion: "The camera moves slowly closer. The product stays still.", look: styleOf(style).looks[i % 4] === "points" || styleOf(style).looks[i % 4] === "split" ? "float" as const : styleOf(style).looks[i % 4] as "float", points: [] as string[] })), headline: cut(p.title, 40), cta: "See it", words: { tiktok: w("", `${lines[0][0]} This is the ${n}.`, [tag, "tiktokmademebuyit"]), instagram: w("", `${lines[0][0]}\nThis is the ${n}. The link is in our profile.`, [tag, "homefinds"]), facebook: w(cut(p.title, 80), `${lines[0][0]} Have a look at the ${n}.`, [tag]), youtube: w(cut(`${p.title}: see how it works`, 90), `A short look at the ${n}.`, ["shorts", tag]) }, ...({ hook_kind } as object) };
}
const tags = (l: string[], n: number) => l.map((h) => h.replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean).slice(0, n);
/** Tidies what was written so it fits each platform and points only at photos that exist. */
export function tidy(a: AdsOut["ads"][number], p: Product, hook_kind: string): AdPlan {
  const pics = Math.max(1, p.image_urls.length), scenes = a.scenes.filter((s) => s.say.trim()).slice(0, 6).map((s, i, l) => ({ say: cut(s.say, 170), show: i === l.length - 1 ? "" : cut(s.show, 26), photo: Math.abs(Math.round(s.photo)) % pics, motion: cut(s.motion, 300), clip: false, ...(i < l.length - 1 && s.look ? { look: s.look } : {}), points: (s.points ?? []).map((x) => cut(x, 26)).filter(Boolean).slice(0, 3) })); if (scenes.length < 2) throw new AppError("The ad came back too short. Try again.", 502, "ai_shape");
  if (pics > 1 && new Set(scenes.map((s) => s.photo)).size === 1) scenes.forEach((s, i) => (s.photo = i % pics)); // use the photos there are
  return { concept: cut(a.concept, 200), hook_kind, hook: cut(a.hook, 90), scenes, headline: cut(a.headline, 40), cta: cut(a.cta, 16) || "Shop now", words: Object.fromEntries(SOCIALS.map((id) => { const w = a.words[id], r = PLATFORMS[id]; return [id, { title: r.title ? cut(w.title || p.title, r.title) : "", text: cut(w.text, r.text - 200), hashtags: tags(w.hashtags, r.tags) }]; })) as AdPlan["words"] };
}

/** Writes new ads for one product. Which kinds to make comes from how earlier ads really did. */
export async function makeAds(ctx: Ctx, p: Product, o: { count: number; origin: AdVideo["origin"]; style?: string; notes?: string; target?: TargetId; ai?: boolean }): Promise<AdVideo[]> {
  await assertNotStopped(ctx); if (!ctx.demo && !photos(p).length && (!p.video_urls.length || o.origin === "person" || (!inBrowser() && (await import("./phone")).phoneMakes()))) throw new AppError(`Add a photo of “${p.title}” first. I only show the real thing.`, 409, "need_photo");
  const to = o.target ? targetOf(o.target) : null, where = to?.platform ? PLATFORMS[to.platform] : null, refund = await reserve(ctx, "ad", o.count);
  try {
    const selling = await study(ctx, p), tried = await history(ctx, p.id), all = tried.filter((t) => t.score !== null).length >= 3 ? tried : await history(ctx), picks = o.style ? Array.from({ length: o.count }, (_, k) => ({ style: styleOf(o.style!), hook: chooseStyles(all, k + 1)[k].hook, why: "because you picked it" })) : chooseStyles(all, o.count), old = await ctx.sys.list("ad_videos", { eq: { product_id: p.id }, limit: 40 });
    const g = await generate(ctx, { schema: adsSchema, maxTokens: 3000 + 2500 * o.count, images: photos(p), demo: () => ({ ads: picks.map((x) => template(p, x.style.id, x.hook)) }),
      data: { product: known(p), selling_points: selling, ads_to_write: picks.map((x, i) => ({ number: i + 1, kind: x.style.name, how: x.style.how, usual_looks: x.style.looks, opens_with: x.hook })), what_worked_before: lessons(all), openings_already_used: old.map((v) => v.hook), platforms: Object.fromEntries(SOCIALS.map((id) => [id, PLATFORMS[id].how])), note_from_owner: o.notes || null, made_for: to ? { where: to.name, shape: to.format, how: where?.how ?? null } : null, buyers_market: p.market ?? ctx.workspace.target_market },
      task: `Write exactly ${o.count} ${to && to.format !== "9:16" ? "" : "vertical "}video ad${o.count > 1 ? "s, in the order given, each with a clearly different idea and opening" : ""}. 14 to 24 seconds when read out loud. The first two seconds must make someone stop scrolling, honestly. The words are read by a narrator, never by a pretend customer. No prices, discounts, stock levels, delivery times, reviews or "as seen on". Say only what the page or photos show. The note from the owner says what kind of ad they want: follow it, unless it asks for something untrue. Give every scene a different look from the one before it, and use points or split at most once each.` });
    if (g.data.ads.length < o.count) throw new AppError("The AI wrote fewer ads than I asked for. Try again.", 502, "ai_shape"); const made: AdVideo[] = [];
    for (const [i, x] of picks.entries()) { const plan = tidy(g.data.ads[i], p, x.hook); plan.note = `I made this kind ${x.why}.`; if (o.ai !== undefined) plan.ai = o.ai; made.push(await ctx.sys.insert("ad_videos", { product_id: p.id, style: x.style.id, hook: plan.hook, plan, provider: g.provider, format: to?.format ?? "9:16", platform: to?.platform ?? null, wish: o.notes?.slice(0, 300) || null, origin: o.origin, status: "queued", next_run_at: soon(0), is_demo: p.is_demo })); }
    await log({ sys: ctx.sys }, "ad.written", `Wrote ${o.count} new ad${o.count > 1 ? "s" : ""} for “${p.title}”: ${picks.map((x) => x.style.name.toLowerCase()).join(", ")}`, { actor_type: o.origin === "person" ? "user" : "system", actor_id: o.origin === "person" ? ctx.user.id : null, entity_table: "products", entity_id: p.id, is_demo: p.is_demo }); return made;
  } catch (e) { await refund(); throw e; }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** How many more AI scenes fit in this month's money. Counted from what was really started, and it includes scenes whose answer got lost, because those may have been paid for. */
export async function clipRoom(ctx: Pick<Ctx, "sys">, s: MarketingSettings): Promise<{ spent: number; left: number }> { const month = new Date().toISOString().slice(0, 7), spent = (await ctx.sys.list("ad_videos", { limit: 1000 })).filter((v) => v.created_at.slice(0, 7) === month || v.updated_at.slice(0, 7) === month).reduce((a, v) => a + Number(v.cost_usd), 0), price = Number(s.clip_usd); return { spent: round3(spent), left: price > 0 ? Math.floor((Number(s.clip_month_usd) - spent + 1e-6) / price) : Number(s.clip_month_usd) > 0 ? 99 : 0 }; }
const inBrowser = () => typeof window !== "undefined";
/** Moves one ad forward by one step: ask for clips, wait for them, put the video together. Safe to call again at any time. */
export async function advanceVideo(ctx: Ctx, id: string): Promise<AdVideo | null> {
  let v = await ctx.sys.get("ad_videos", id); if (!v || ["ready", "failed"].includes(v.status) || (v.run_lock && Date.parse(v.run_lock) > Date.now())) return v; await assertNotStopped(ctx); const phone = !ctx.demo && !inBrowser() && (await import("./phone")).onDevice(v); if (phone && v.status === "render") return v; // the owner's phone does this part
  const lock = soon(6 * MIN), got = await ctx.sys.update("ad_videos", id, { run_lock: lock }, { run_lock: v.run_lock ?? null, status: v.status }); if (!got) return v; v = got; let patch: Partial<AdVideo> = {};
  const p = await ctx.sys.get("products", v.product_id), s = await marketing(ctx), save = async (x: Partial<AdVideo>) => { v = (await ctx.sys.update("ad_videos", id, x, { run_lock: lock })) ?? v; };
  try {
    if (!p) throw new AppError("That product is gone.", 404);
    if (inBrowser()) { patch = { status: "ready", seconds: Math.round(v.plan.scenes.reduce((a, x) => a + Math.max(1.5, x.say.split(/\s+/).length / 2.7 + 0.32), 1.5) * 10) / 10, made_with: { preview: true, music: styleOf(v.style).music } }; }
    else if (v.status === "queued") {
      const pics = photos(p), can = clipsConfigured() && (v.plan.ai ?? (s.use_clips && v.origin === "autopilot")) && !p.is_demo && pics.length > 0 && v.format !== "1:1", own = Math.min(p.video_urls.length, 1), looks = v.plan.scenes.map((x) => x.look), want: Clip[] = can && !v.clips.length ? v.plan.scenes.map((_, scene) => ({ scene, state: "wanted" as const })).filter((c) => c.scene < v!.plan.scenes.length - 1 && !(own && c.scene === 1) && !["points", "split"].includes(looks[c.scene] ?? "")).slice(0, s.clips_per_video) : v.clips;
      patch = { clips: want, status: want.some((c) => ["wanted", "making", "starting"].includes(c.state)) ? "clips" : "render", next_run_at: soon(0) };
    } else if (v.status === "clips") {
      const clips = structuredClone(v.clips), pics = photos(p);
      for (const c of clips) {
        if (c.state === "starting") { c.state = "failed"; c.error = "Its answer got lost. It may have been paid for, so I didn't ask twice."; } // never pay for the same clip twice
        if (c.state === "wanted") {
          let back: (() => Promise<unknown>) | null = null; const room = await clipRoom(ctx, s); if (room.left < 1) { c.state = "failed"; c.error = `This would go over your limit of $${Number(s.clip_month_usd)} a month for AI scenes`; continue; } try { back = await reserve(ctx, "video"); } catch { c.state = "failed"; c.error = "No AI scenes left this month"; continue; }
          const price = Number(s.clip_usd); c.state = "starting"; await save({ clips, cost_usd: round3(Number(v.cost_usd) + price) }); if ((await clipRoom(ctx, s)).spent > Number(s.clip_month_usd) + 1e-6) { await back(); c.state = "failed"; c.error = "This would go over your limit for AI scenes"; await save({ clips, cost_usd: round3(Number(v.cost_usd) - price) }); continue; } /* two videos at the same moment can't both take the last of the money */ const sc = v.plan.scenes[c.scene];
          try { const j = await startClip(`${v.format === "16:9" ? "Wide" : "Vertical"} product video. ${sc.motion} The product keeps exactly the same shape, colour and parts as in the first frame. Natural light, smooth camera. No text, no logos, no new objects.`, pics[sc.photo % pics.length], v.format); c.job = j.id; c.state = j.status === "failed" ? "failed" : "making"; }
          catch (e) { if (!(e instanceof ExternalError && e.unknown)) { await back(); await save({ cost_usd: Math.max(0, round3(Number(v.cost_usd) - price)) }); } c.state = "failed"; c.error = e instanceof AppError ? cut(e.message, 160) : "It didn't start"; if (!(e instanceof AppError)) console.error("clip", e); } await save({ clips });
        } else if (c.state === "making") {
          const j = await replicate.check(c.job!); if (j.status === "succeeded" && j.url) { c.url = await keep(ctx, await fetchMedia(j.url, 60), "mp4"); c.state = "ready"; await save({ clips }); } else if (j.status === "failed") { c.state = "failed"; c.error = cut(j.error ?? "The clip didn't work", 160); await save({ clips }); } else if (Date.now() - Date.parse(v.created_at) > 45 * MIN) { c.state = "failed"; c.error = "It took too long"; }
        }
      }
      const busy = clips.some((c) => ["wanted", "making", "starting"].includes(c.state)); patch = { clips, status: busy ? "clips" : "render", next_run_at: soon(busy ? 15_000 : 0) };
    } else {
      const { render } = await import("./render"), { narrate, voiceName } = await import("./speak"), st = styleOf(v.style), cache = new Map<string, Buffer>(), load = async (u: string, mb: number) => { if (!cache.has(u)) cache.set(u, await fetchMedia(u, mb)); return cache.get(u)!; };
      const pics = p.image_urls.filter((u) => u.startsWith("https://") || u.startsWith("data:image/")), scenes = [];
      for (const [i, sc] of v.plan.scenes.entries()) {
        const clip = v.clips.find((c) => c.scene === i && c.state === "ready")?.url ?? (i >= 1 && i <= p.video_urls.length && i < v.plan.scenes.length - 1 ? p.video_urls[i - 1] : null);
        scenes.push({ say: sc.say, show: sc.show, image: pics.length ? await load(pics[sc.photo % pics.length], 20) : null, clip: clip ? await load(clip, 60) : !pics.length && p.video_urls[0] ? await load(p.video_urls[0], 60) : null, voice: await narrate(sc.say) });
      }
      const r = await render({ scenes, style: st, product: cut(p.title, 60), cta: v.plan.cta, music: s.music ? st.music : null, art: pics.length ? undefined : (await import("./art")).artFor(p.niche) });
      const [url, clean_url, poster_url] = [await keep(ctx, r.full, "mp4"), await keep(ctx, r.clean, "mp4"), await keep(ctx, r.poster, "jpg")];
      patch = { status: "ready", url, clean_url, poster_url, seconds: r.seconds, error: null, made_with: { voice: voiceName(), music: s.music ? st.music : undefined, clips: v.clips.filter((c) => c.state === "ready").length } };
      await log({ sys: ctx.sys }, "ad.made", `Made a ${Math.round(r.seconds)} second video for “${p.title}”`, { actor_type: "system", entity_table: "ad_videos", entity_id: v.id, is_demo: v.is_demo });
    }
    if (patch.status === "ready" && v.origin === "autopilot" && !s.ask_first && v.provider !== "demo") patch.approved_at = new Date().toISOString();
  } catch (e) {
    if (e instanceof AppError && e.code === "emergency_stop") throw e; const tries = v.tries + 1, dead = tries >= 3 || (e instanceof AppError && [404, 409, 413, 422].includes(e.status)); if (!(e instanceof AppError)) console.error("ad video", e);
    patch = { tries, error: e instanceof AppError ? e.message : "Something went wrong while I made this video.", status: dead ? "failed" : v.status, next_run_at: soon(tries * 2 * MIN) }; if (dead) await ctx.sys.consumeUsage("ad", -1, 1e9);
  } finally { v = (await ctx.sys.update("ad_videos", id, { ...patch, run_lock: null }, { run_lock: lock })) ?? v; }
  return v;
}
export { STYLES, type SocialId };
