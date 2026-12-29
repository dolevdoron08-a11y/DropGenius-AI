import "server-only";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assertNotStopped, log, type Ctx } from "../context";
import { adminClient } from "../db/supabase";
import { env, voiceConfigured } from "../env";
import { AppError } from "../errors";
import type { AdVideo } from "../types";
import { fetchMedia } from "./files";
import { SIZES, type Look } from "./looks";
import { packReady, tokensFor } from "./sounds";
import { marketing } from "./studio";
import { styleOf, type Style } from "./styles";
import type { Word } from "./timing";

/** Making a video needs about 1.6 GB. A smaller server leaves that part to the owner's phone, which does it for free. */
let mb: number | null = null;
const memory = () => (mb ??= (() => { let n = os.totalmem(); for (const f of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) try { const x = Number(readFileSync(f, "utf8").trim()); if (x > 0) n = Math.min(n, x); } catch { /* not in a container */ } return n / 1048576; })());
export const phoneMakes = () => (process.env.VIDEO_MAKER === "phone" ? true : process.env.VIDEO_MAKER === "server" ? false : memory() < 1700);

/** Whose job the file is. What a person asked for is made on their own device: it's quicker and looks better. Autopilot uses the server, when that's big enough. */
export const onDevice = (v: Pick<AdVideo, "origin" | "format">) => phoneMakes() || (process.env.VIDEO_MAKER !== "server" && (v.origin === "person" || v.format !== "9:16"));

const KEEP = 10 * 60_000, iso = (ms: number) => new Date(Date.now() + ms).toISOString(), photosOf = (l: string[]) => l.filter((u) => u.startsWith("https://")).slice(0, 8);
export interface Kit { id: string; lock: string; style: Style; W: number; H: number; product: string; cta: string; photos: number; scenes: { say: string; show: string; look: Look; points: string[]; photo: number; clip: string | null }[]; music: Style["music"] | null; voice: "eleven" | "device" | null; /** The free voice's files are on this server. */ free: boolean; /** Also make the one without a button, for TikTok. */ clean: boolean; put: { full: string; clean: string; poster: string } }
const names = (ctx: Ctx, lock: string) => { const k = Buffer.from(lock).toString("hex"); return { full: `${ctx.workspace.id}/${k}-full.mp4`, clean: `${ctx.workspace.id}/${k}-clean.mp4`, poster: `${ctx.workspace.id}/${k}-poster.jpg` }; };
/** How each scene is drawn: what the writer chose, or the style's own order. The last one is always the ending. */
export const looksFor = (v: Pick<AdVideo, "style" | "plan">): Look[] => { const st = styleOf(v.style), n = v.plan.scenes.length; return v.plan.scenes.map((s, i) => { if (i === n - 1) return "end"; const l = s.look && s.look !== "end" ? s.look : st.looks[i % st.looks.length], many = s.points?.length ?? 0; return (l === "points" && !many) || (l === "split" && many < 2) ? "float" : l; }); };

/** Gives one phone or computer the job, and only that one, for ten minutes. */
export async function claim(ctx: Ctx, v: AdVideo): Promise<Kit> {
  await assertNotStopped(ctx); if (v.status !== "render") throw new AppError("This video isn't waiting to be made.", 409, "not_waiting"); if (v.run_lock && Date.parse(v.run_lock) > Date.now()) throw new AppError("Another phone or tab is making this one right now.", 409, "busy");
  const p = await ctx.sys.get("products", v.product_id); if (!p) throw new AppError("That product is gone.", 404); const photos = photosOf(p.image_urls).length; if (!photos) throw new AppError(`Add a photo of “${p.title}” first. I only show the real thing.`, 409, "need_photo");
  const lock = iso(KEEP), got = await ctx.sys.update("ad_videos", v.id, { run_lock: lock }, { run_lock: v.run_lock ?? null, status: "render" }); if (!got?.run_lock) throw new AppError("Another phone or tab is making this one right now.", 409, "busy");
  try {
    const put = names(ctx, got.run_lock), sign = async (f: string) => { const { data, error } = await adminClient().storage.from("ads").createSignedUploadUrl(f); if (error) { console.error(error); throw new AppError("I can't save videos yet, because the storage isn't set up.", 502, "storage"); } return data.signedUrl; }, s = await marketing(ctx), looks = looksFor(v), [W, H] = SIZES[v.format] ?? SIZES["9:16"], own = p.video_urls, n = v.plan.scenes.length;
    return { id: v.id, lock: got.run_lock, style: styleOf(v.style), W, H, product: p.title.slice(0, 60), cta: v.plan.cta, photos, scenes: v.plan.scenes.map((x, i) => ({ say: x.say, show: x.show, look: looks[i], points: x.points ?? [], photo: x.photo % photos, clip: v.clips.find((c) => c.scene === i && c.state === "ready")?.url ?? (i >= 1 && i <= own.length && i < n - 1 && looks[i] !== "split" ? own[i - 1] : null) })), music: s.music ? styleOf(v.style).music : null, voice: voiceConfigured() ? "eleven" : packReady() ? "device" : null, free: packReady(), clean: v.format === "9:16", put: { full: await sign(put.full), clean: await sign(put.clean), poster: await sign(put.poster) } };
  } catch (e) { await ctx.sys.update("ad_videos", v.id, { run_lock: null }, { run_lock: got.run_lock }); throw e; }
}
/** One piece of the kit: a photo, a line to say, the music or the letters. */
export async function piece(ctx: Ctx, id: string, part: string): Promise<{ body: Buffer | string; type: string }> {
  const v = await ctx.db.get("ad_videos", id), p = v && (await ctx.db.get("products", v.product_id)); if (!v || !p || v.status !== "render") throw new AppError("That video isn't waiting to be made.", 404); const st = styleOf(v.style), file = (...f: string[]) => readFile(path.join(/* turbopackIgnore: true */ process.cwd(), "assets", ...f));
  if (part === "music") return { body: await file("music", `${st.music}.m4a`), type: "audio/mp4" }; if (part === "font") return { body: await file("fonts", `${st.font.replace(" ", "")}.ttf`), type: "font/ttf" };
  const m = part.match(/^(photo|voice|say)-(\d)$/), n = Number(m?.[2]); if (!m) throw new AppError("There's no such part.", 404);
  if (m[1] === "photo") { const u = photosOf(p.image_urls)[n]; if (!u) throw new AppError("There's no such photo.", 404); return { body: await (await import("sharp")).default(await fetchMedia(u, 20)).rotate().resize(1500, 1500, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer().catch(() => { throw new AppError("One of the photos can't be read.", 415, "bad_photo"); }), type: "image/jpeg" }; }
  const sc = v.plan.scenes[n]; if (!sc) throw new AppError("There's no such part.", 404); if (m[1] === "say") return { body: JSON.stringify(tokensFor(sc.say)), type: "application/json" };
  if (!v.run_lock || Date.parse(v.run_lock) < Date.now()) throw new AppError("That video isn't being made.", 409); const { narrate, voiceKind } = await import("./speak"), a = voiceKind() === "eleven" ? await narrate(sc.say).catch((e) => { console.error("ad voice", e instanceof AppError ? e.message : e); return null; }) : null; return { body: JSON.stringify(a && { pcm: a.pcm.toString("base64"), seconds: a.seconds, words: a.words satisfies Word[] }), type: "application/json" };
}
/** The phone says it's done. It counts only when all three files are really there. */
export async function finish(ctx: Ctx, v: AdVideo, o: { lock: string; seconds: number; voice: string | null }): Promise<AdVideo> {
  if (v.status !== "render" || v.run_lock !== o.lock) throw new AppError("Someone else has taken this video since. Open it again.", 409, "stale"); const f = names(ctx, o.lock), at = (x: string) => `${env.supabaseUrl}/storage/v1/object/public/ads/${x}`, marketingRules = await marketing(ctx);
  const good = async (x: string, video: boolean) => { const r = await fetch(at(x), { headers: { Range: "bytes=0-15" }, signal: AbortSignal.timeout(20_000) }).catch(() => null); if (!r?.ok) return false; const b = Buffer.from(await r.arrayBuffer()), size = Number(r.headers.get("content-range")?.split("/")[1] ?? r.headers.get("content-length") ?? 0); return video ? b.toString("latin1", 4, 8) === "ftyp" && (size === 0 || size > 50_000 || b.length > 16) : b[0] === 0xff && b[1] === 0xd8; };
  if (!(await Promise.all([good(f.full, true), v.format === "9:16" ? good(f.clean, true) : true, good(f.poster, false)])).every(Boolean)) throw new AppError("The video didn't arrive completely. Try again.", 502, "upload");
  const n = await ctx.sys.update("ad_videos", v.id, { status: "ready", url: at(f.full), clean_url: v.format === "9:16" ? at(f.clean) : null, poster_url: at(f.poster), seconds: o.seconds, error: null, tries: 0, run_lock: null, made_with: { voice: o.voice ?? "no voice", music: marketingRules.music ? styleOf(v.style).music : undefined, clips: v.clips.filter((c) => c.state === "ready").length }, ...(v.origin === "autopilot" && !marketingRules.ask_first && v.provider !== "demo" ? { approved_at: new Date().toISOString() } : {}) }, { run_lock: o.lock, status: "render" });
  if (!n) throw new AppError("Someone else has taken this video since. Open it again.", 409, "stale"); const p = await ctx.sys.get("products", v.product_id); await log(ctx, "ad.made", `Made a ${Math.round(o.seconds)} second video for “${p?.title}” on your own device, for free`, { entity_table: "ad_videos", entity_id: v.id, is_demo: false }); return n;
}
export const release = async (ctx: Ctx, v: AdVideo, lock: string, why: string) => { const tries = v.tries + (why ? 1 : 0); /* leaving the app is not a failure */ return (await ctx.sys.update("ad_videos", v.id, { run_lock: null, tries, error: why.slice(0, 300) || null }, { run_lock: lock, status: "render" })) ?? v; };
