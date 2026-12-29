import "server-only";
import { log, type Ctx } from "../context";
import { adminClient } from "../db/supabase";
import { env } from "../env";
import { AppError } from "../errors";
import { assertRoom } from "../services";
import type { AdVideo, Product } from "../types";
import { fetchMedia } from "./files";
import { targetOf, type TargetId } from "./looks";

const text = (h: string) => h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|li|h\d|div)>/gi, ". ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;|&rsquo;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").replace(/(\s*\.\s*){2,}/g, ". ").trim();
export interface Read { title: string; description: string; images: string[]; price: number | null }
/** Reads a product from its page: the shop's own product data first, then what the page tells Google and Facebook about itself. Nothing is guessed. */
export function readPage(html: string, url: string): Read | null {
  const full = (u: unknown) => { try { const x = new URL(String((u as any)?.url ?? u), url); return x.protocol === "https:" || x.protocol === "http:" ? x.href.replace(/^http:/, "https:") : null; } catch { return null; } }, meta = (...k: string[]) => { for (const n of k) { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*>`, "i"))?.[0].match(/content=(["'])([\s\S]*?)\1/i)?.[2]; if (m) return text(m); } return ""; };
  let item: any = null; const walk = (x: any) => { if (item || !x || typeof x !== "object") return; if (Array.isArray(x)) return x.forEach(walk); if ([x["@type"]].flat().some((t: unknown) => t === "Product" || t === "ProductGroup")) { item = x; return; } Object.values(x).forEach(walk); };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) try { walk(JSON.parse(m[1].trim())); } catch { /* a broken block: use the rest */ }
  const offer = [item?.offers ?? item?.hasVariant?.[0]?.offers].flat()[0], images = [...new Set([...[item?.image ?? item?.hasVariant?.[0]?.image ?? []].flat().map(full), ...[...html.matchAll(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]*>/gi)].map((m) => full(m[0].match(/content=(["'])([\s\S]*?)\1/i)?.[2]?.replace(/&amp;/g, "&")))].filter((x): x is string => !!x))].slice(0, 8);
  const title = text(String(item?.name ?? "")) || meta("og:title", "twitter:title") || text(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ""); if (!title) return null; const price = Number(offer?.price ?? offer?.lowPrice ?? meta("product:price:amount", "og:price:amount")); return { title: title.slice(0, 200), description: (text(String(item?.description ?? "")) || meta("og:description", "description")).slice(0, 4000), images, price: price > 0 ? price : null };
}
export async function readLink(link: string): Promise<Read> {
  let u: URL; try { u = new URL(/^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`); } catch { throw new AppError("That isn't a link. Copy it from the top of the product's page.", 422, "bad_url"); } u.protocol = "https:"; u.hash = "";
  const shop = u.pathname.match(/\/products\/([^/]+)\/?$/); if (shop) try { const j = JSON.parse((await fetchMedia(`${u.origin}/products/${shop[1].replace(/\.json$/, "")}.json`, 3)).toString("utf8")).product; if (j?.title) return { title: String(j.title).slice(0, 200), description: text(String(j.body_html ?? "")).slice(0, 4000), images: (j.images ?? []).map((i: any) => String(i.src)).filter((s: string) => s.startsWith("https://")).slice(0, 8), price: Number(j.variants?.[0]?.price) || null }; } catch { /* not a Shopify shop: read the page itself */ }
  const html = await fetchMedia(u.href, 6).then((b) => b.toString("utf8")).catch((e) => { throw new AppError(e instanceof AppError && e.code === "bad_url" ? "I can't open that address." : "That shop didn't let me read the page. Save the product's photos, and add them here instead.", 422, "no_page"); }), r = readPage(html, u.href); if (!r) throw new AppError("I couldn't find a product on that page. Add its photos here instead.", 422, "no_product"); return r;
}
const add = async (ctx: Ctx, r: Read, note: string): Promise<Product> => { await assertRoom(ctx); const p = await ctx.db.insert("products", { title: r.title, description: r.description || null, image_urls: r.images, price: 0, market: ctx.workspace.target_market, source: "manual", evidence: { note } }); await log(ctx, "product.created", `Added “${p.title}” for a video`, { entity_table: "products", entity_id: p.id }); return p; };
export async function fromLink(ctx: Ctx, link: string): Promise<Product> { const r = await readLink(link); if (!r.images.length) throw new AppError(`I found “${r.title}”, but no photos I can use. Add its photos here instead.`, 422, "no_photos"); return add(ctx, r, `Read from ${link.slice(0, 200)}. Made for videos, not checked for selling.`); }

/** One-time addresses, so photos and films go straight to storage. */
export async function slots(ctx: Ctx, files: ("jpg" | "mp4")[]) { return Promise.all(files.map(async (ext) => { const path = `${ctx.workspace.id}/${crypto.randomUUID()}.${ext}`, { data, error } = await adminClient().storage.from("ads").createSignedUploadUrl(path); if (error) { console.error(error); throw new AppError("The storage isn't set up yet.", 502, "storage"); } return { url: data.signedUrl, path }; })); }
export async function fromFiles(ctx: Ctx, i: { title: string; about: string; paths: string[] }): Promise<Product> {
  const mine = new RegExp(`^${ctx.workspace.id}/[0-9a-f-]{36}\\.(jpg|mp4)$`), at = (p: string) => `${env.supabaseUrl}/storage/v1/object/public/ads/${p}`; if (i.paths.some((p) => !mine.test(p))) throw new AppError("That file isn't yours.", 403);
  for (const p of i.paths) { const r = await fetch(at(p), { headers: { Range: "bytes=0-15" }, signal: AbortSignal.timeout(15_000) }).catch(() => null), b = r?.ok ? Buffer.from(await r.arrayBuffer()) : null; if (!b || (p.endsWith("jpg") ? b[0] !== 0xff || b[1] !== 0xd8 : b.toString("latin1", 4, 8) !== "ftyp")) throw new AppError("One of the files didn't arrive. Try again.", 415, "upload"); }
  const photos = i.paths.filter((p) => p.endsWith("jpg")).map(at); if (!photos.length) throw new AppError("Add at least one photo.", 422); const p = await add(ctx, { title: i.title, description: i.about, images: photos, price: null }, "Your own photos. Made for videos, not checked for selling."), films = i.paths.filter((x) => x.endsWith("mp4")).map(at).slice(0, 4); return films.length ? (await ctx.sys.update("products", p.id, { video_urls: films }))! : p;
}
/** The same finished ad in another shape. The words and AI scenes are used again, so it costs nothing. */
export async function reshape(ctx: Ctx, v: AdVideo, target: TargetId): Promise<AdVideo> {
  const t = targetOf(target); if (!["ready", "failed", "render"].includes(v.status)) throw new AppError("Wait until this one is finished.", 409); const old = (await ctx.sys.list("ad_videos", { eq: { product_id: v.product_id }, limit: 200 })).find((x) => x.hook === v.hook && x.format === t.format && x.platform === t.platform && x.status !== "failed" && x.plan.scenes.length === v.plan.scenes.length && x.plan.scenes.every((s, i) => s.say === v.plan.scenes[i].say)); if (old) return old;
  return ctx.sys.insert("ad_videos", { product_id: v.product_id, style: v.style, hook: v.hook, plan: { ...v.plan, note: `The same ad, made for ${t.name}.` }, provider: v.provider, origin: "person", status: "render", clips: v.clips.filter((c) => c.state === "ready"), format: t.format, platform: t.platform, wish: v.wish, next_run_at: new Date().toISOString(), is_demo: v.is_demo });
}
