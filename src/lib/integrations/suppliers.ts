import "server-only";
import type { Ctx } from "../context";
import type { Address } from "../autopilot/ports";
import { ExternalError } from "../errors";
import { callExternal } from "../http";
import { CJ, cjLogin, cjSupplier, cjToken, registerCjWebhook } from "./cj";
import { saveCredential } from "./credentials";

/** Costs are in US dollars, because that's what CJ charges in. `listed` = how many shops put it on their list there. */
export interface SupplierHit { external_ref: string; title: string; unit_cost: number; image: string | null; url: string; listed: number | null }
/** One item, checked for real: the version we'd buy, its price, its stock and the cheapest way to send it to the customer's country. */
export interface SupplierDetail { vid: string; label: string; versions: number; unit_cost: number; stock: number; near: number; from: string; ship: { price: number; days: number | null; name: string } | null }
/** Add a supplier by implementing this and listing it in `adapters`. */
export interface SupplierAdapter { id: string; name: string; connect(ctx: Ctx, apiKey: string): Promise<void>; search(ctx: Ctx, keyword: string, limit: number, page?: number): Promise<SupplierHit[]>;
  /** One page of the seller's catalogue, for a person to look through. */ browse(ctx: Ctx, o: { q: string; show: "best" | "trending" | "new"; page: number }): Promise<{ items: SupplierHit[]; more: boolean }>;
  /** Everything the seller says about one item. Null when it isn't sold any more. */ about(ctx: Ctx, ref: string): Promise<(SupplierHit & { images: string[]; text: string; kind: string | null }) | null>; detail(ctx: Ctx, ref: string, country: string | null, /** Only this version, instead of the dearest one. */ only?: string): Promise<SupplierDetail | null> }

/** CJ's list price can be a range such as "2.10 -- 4.80". The higher end is used, so profit is never overstated. */
export const cjPrice = (v: unknown) => Math.max(0, ...String(v ?? "").split(/--|~/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n)));

const photo = (u: unknown): u is string => typeof u === "string" && u.startsWith("https://") && u.length < 1000;
/** The seller's own words without the page code around them. */
export const plain = (h: unknown) => String(h ?? "").replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<(br|\/p|\/div|\/li|\/tr)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, 2500);
const hit = (p: any): SupplierHit => ({ external_ref: String(p.id), title: String(p.nameEn ?? "Untitled").slice(0, 140), unit_cost: cjPrice(p.sellPrice), image: photo(p.bigImage) ? p.bigImage : null, url: `https://cjdropshipping.com/product/p-${encodeURIComponent(p.id)}.html`, listed: Number.isFinite(Number(p.listedNum ?? NaN)) ? Number(p.listedNum) : null });
async function get(ctx: Ctx, path: string, missingOk = false) {
  const token = await cjToken(ctx);
  for (let n = 0; ; n++) {
    const r = await callExternal("CJdropshipping", `${CJ}${path}`, { safeToRepeat: true, readErrors: true, headers: { "CJ-Access-Token": token } });
    if (r?.code === 1600200 && n < 4) { await new Promise((x) => setTimeout(x, 1100)); continue; } // one question a second
    if (r?.code !== 200) { if (missingOk && [1602001, 1602002].includes(r?.code)) return null; throw new ExternalError(`CJdropshipping refused the search${r?.message ? `: ${String(r.message).slice(0, 200)}` : "."}`); } return r;
  }
}
async function list(ctx: Ctx, q: Record<string, string>) { const r = await get(ctx, `/product/listV2?${new URLSearchParams(q)}`), all: any[] = (r.data?.content ?? []).flatMap((x: any) => x.productList ?? []); return { items: all.map(hit).filter((p) => p.unit_cost > 0), more: Number(r.data?.totalPages ?? 0) > Number(q.page) }; }

const cj: SupplierAdapter = {
  id: "cj", name: "CJdropshipping",
  async connect(ctx, apiKey) { const { secret, expires_at } = await cjLogin(apiKey); await saveCredential(ctx, "cj", secret, { account_ref: `ends in ${apiKey.slice(-4)}`, expires_at }); await registerCjWebhook(ctx).catch((e) => console.error("cj webhook", e)); },
  async search(ctx, keyword, limit, page = 1) { return (await list(ctx, { page: String(page), size: String(Math.min(limit, 100)), keyWord: keyword })).items.slice(0, limit); },
  async browse(ctx, o) { return list(ctx, { page: String(o.page), size: "20", ...(o.q ? { keyWord: o.q } : {}), ...(o.show === "best" ? {} : { productFlag: o.show === "trending" ? "0" : "1" }) }); },
  async about(ctx, ref) {
    const r = await get(ctx, `/product/query?${new URLSearchParams({ pid: ref })}`, true), d = r?.data; if (!d?.pid) return null; const pics = [d.bigImage, ...(Array.isArray(d.productImageSet) ? d.productImageSet : [])].filter(photo);
    return { ...hit({ ...d, id: d.pid, nameEn: d.productNameEn }), images: [...new Set<string>(pics)].slice(0, 8), text: plain(d.description), kind: String(d.categoryName ?? "").split(">").pop()?.trim() || null };
  },
  async detail(ctx, ref, country, only) {
    const all = (await cjSupplier.variants(ctx, ref)).filter((v) => v.price > 0).sort((a, b) => a.price - b.price); if (!all.length) return null;
    // The dearest version is what profit is worked out from, unless there's only one: a customer may pick any of them.
    const v = only ? all.find((x) => x.vid === only) : all[all.length - 1]; if (!v) return null; const live = await cjSupplier.item(ctx, v.vid); if (!live) return null;
    const stock = Object.values(live.stock).reduce((a, b) => a + b, 0), near = country ? live.stock[country] ?? 0 : 0, from = near > 0 ? country! : live.stock.CN ? "CN" : Object.entries(live.stock).find(([, n]) => n > 0)?.[0] ?? "CN";
    const ways = country && stock > 0 ? await cjSupplier.freight(ctx, from, { country_code: country, zip: "" } as Address, [{ vid: v.vid, quantity: 1 }]) : [], best = ways.sort((a, b) => a.price - b.price)[0];
    return { vid: v.vid, label: v.label, versions: only ? 1 : all.length, unit_cost: live.price, stock, near, from, ship: best ?? null };
  },
};
export const adapters: Record<string, SupplierAdapter> = { cj };
export const connectedSupplier = async (ctx: Ctx) => { for (const a of Object.values(adapters)) if ((await ctx.sys.list("integration_credentials", { eq: { provider: a.id }, limit: 1 })).length) return a; return null; };
