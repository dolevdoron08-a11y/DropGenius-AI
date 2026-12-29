import "server-only";
import { asData, generate, webResearch } from "./ai/client";
import { campaignSchema, competitorSchema, insightSchema, pageSchema, researchSchema, socialSchema, videoSchema } from "./ai/schemas";
import { demoCampaign, demoInsights, demoPage, demoSocial, demoVideo } from "./ai/templates";
import { isAdmin, log, type Ctx } from "./context";
import { CATALOG, catalogProduct, quoteRows, supplierRows } from "./db/seed";
import { economics, opportunityScore, round2 } from "./economics";
import { claudeConfigured } from "./env";
import { AppError } from "./errors";
import { connectedSupplier, type SupplierAdapter, type SupplierDetail, type SupplierHit } from "./integrations/suppliers";
import { rateFor } from "./fx";
import { countryCode, reasons, work } from "./research";
import { computeMetrics } from "./metrics";
import { PLANS } from "./plans";
import type { Asset, Campaign, Competitor, Product, Quote } from "./types";

const facts = (p: Product) => ({ title: p.title, niche: p.niche, market: p.market, price: p.price, description: p.description, tags: p.tags, delivery_days: p.ship_days_max ? [p.ship_days_min, p.ship_days_max] : null, ...(p.source === "supplier_api" ? { the_one_version_we_sell: p.evidence?.note?.match(/^Sold in one version only: (.+?)\. Say so/)?.[1] } : { notes: p.evidence?.note }), seller_says: p.evidence?.about });
const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…");

export async function assertRoom(ctx: Ctx, adding = 1) {
  const n = (await ctx.db.list("products", { limit: 1000 })).length, max = PLANS[ctx.plan].products;
  if (n + adding > max) throw new AppError(`The ${PLANS[ctx.plan].name} plan holds ${max} products. Delete some or upgrade.`, 409, "quota");
}

export const PAGE_RULES = 2;
/** Words about our data, or from the seller's back office, that a shopper should never read. */
const OFFICE = /not (?:listed|provided|specified|included|available) (?:in|here)|(?:current|provided|product|seller'?s?) data\b|no minimum|listed delivery estimate|sold in one version only|\b(?:no )?other (?:designs|colou?r combinations|colou?rs|versions|variants)\b[^.]*(?:available|included|sold)|\b(?:yunexpress|luwei|cjpacket|cj ?dropshipping|dropship\w*|supplier|logistics)\b|packing list|category\b|categori[sz]ed/i;
export function tidyPage<T extends { headline: string; description: string; benefits: string[]; faq: { q: string; a: string }[] }>(d: T): T {
  const clean = (s: string) => s.split(/\n+/).map((l) => l.split(/(?<=[.!?])\s+/).filter((x) => !OFFICE.test(x)).join(" ")).filter(Boolean).join("\n\n");
  return { ...d, description: clean(d.description) || d.description, benefits: d.benefits.filter((b) => !OFFICE.test(b)), faq: d.faq.filter((f) => !OFFICE.test(f.a) && !OFFICE.test(f.q)) };
}
export async function writePage(ctx: Ctx, p: Product, task_id: string | null = null): Promise<Product> {
  const write = (images: string[]) => generate(ctx, { schema: pageSchema, data: facts(p), images, demo: () => demoPage(p), task: `Write the product page a good small online shop would have. The reader is a shopper, not the shop.
- Start with the moment they'd use it and what it does for them, in warm everyday words. Speak to "you". Two or three short paragraphs.
- Use the data and what you can plainly see in the photos (shape, colours, parts, how it's held or used). Don't guess size, weight, material or strength.
- Give 3 to 5 benefits. Each says what a part or feature means for the buyer, not just that it exists.
- Give 2 or 3 questions buyers really ask, and only ones the data or photos answer. Leave a question out instead of saying the answer isn't known.
- If only one colour or design is sold, name it naturally once. Don't explain that others aren't sold.
- If you mention delivery, say "usually" and use only delivery_days. Never name a delivery company or a seller, and never mention data, categories, listings or packing lists.
- The seller's English is often a bad translation: work out what the thing is and say it properly. Leave out health claims, comparisons, guarantees and big promises. Don't say it can't be broken or is safe to chew.
- Title: short and clear, what it is and one thing that sets it apart. Not a list of search words.` }), photos = p.image_urls.slice(0, 4);
  const g = await write(photos).catch((e) => { if (photos.length && e instanceof AppError && e.code === "ai_failed") return write([]); throw e; }); // a photo it can't open shouldn't stop the page
  const d = tidyPage(g.data);
  const next = await ctx.db.update("products", p.id, {
    title: cut(d.title, 120), description: d.description, page: { headline: d.headline, description: d.description, benefits: d.benefits.slice(0, 6), faq: d.faq.slice(0, 6), provider: g.provider, v: PAGE_RULES },
    seo_title: cut(d.seo_title, 70), seo_description: cut(d.seo_description, 160), tags: d.tags.slice(0, 10).map((t) => cut(t, 40)), ...(p.status === "draft" ? { status: "ready" } : {}),
  });
  if (!next) throw new AppError("That product was deleted.", 404);
  await ctx.db.insert("generated_assets", { kind: "product_page", title: `Page for ${next.title}`, content: d, product_id: p.id, task_id, provider: g.provider, model: g.model, is_demo: p.is_demo });
  return next;
}
export async function writeVideo(ctx: Ctx, p: Product, i = 0, notes = "", task_id: string | null = null): Promise<Asset> {
  const g = await generate(ctx, { schema: videoSchema, data: { product: facts(p), notes_from_owner: notes || null }, demo: () => demoVideo(p, i), task: `Write a 15 to 25 second vertical video ad. Use creative angle ${i + 1}: ${["show a problem, then the fix", "one continuous demonstration", "a first-person recommendation in general terms, never posing as a real customer", "answer the most common doubt"][i % 4]}. Give 4 to 6 script beats.` });
  return ctx.db.insert("generated_assets", { kind: "video", title: cut(g.data.title, 120), content: g.data, product_id: p.id, task_id, provider: g.provider, model: g.model, is_demo: p.is_demo });
}
export async function writeSocial(ctx: Ctx, p: Product, count: number, task_id: string | null = null): Promise<Asset[]> {
  const g = await generate(ctx, { schema: socialSchema, data: facts(p), demo: () => demoSocial(p, count), task: `Write exactly ${count} social posts, spread across Instagram, TikTok, Facebook and Pinterest. Make each one a different idea. Give 2 to 5 hashtags each, without the # sign.` });
  return Promise.all(g.data.posts.slice(0, count).map((x) => ctx.db.insert("generated_assets", { kind: "social_post", title: cut(x.title, 120), channel: x.channel, content: { text: x.text, hashtags: x.hashtags.map((h) => h.replace(/^#/, "")), image_idea: x.image_idea }, product_id: p.id, task_id, provider: g.provider, model: g.model, is_demo: p.is_demo })));
}
export async function writeCampaign(ctx: Ctx, p: Product, daily_budget: number, days = 7, variant = 0): Promise<Campaign> {
  const market = p.market ?? ctx.workspace.target_market;
  const g = await generate(ctx, { schema: campaignSchema, data: { product: facts(p), market, daily_budget }, demo: () => demoCampaign(p, market, variant), task: `Draft one Meta ad campaign to test this product.${variant ? " The owner has already seen one idea and wants a clearly different one." : ""}` });
  const { name, audience, ...copy } = g.data;
  return ctx.db.insert("campaigns", { name: cut(name, 100), audience, daily_budget, days, product_id: p.id, copy: { ...copy, provider: g.provider }, is_demo: p.is_demo });
}
export async function writeInsights(ctx: Ctx, task_id: string | null = null): Promise<Asset> {
  const [orders, products, campaigns] = await Promise.all([ctx.db.list("orders", { order: "placed_at", limit: 1000 }), ctx.db.list("products"), ctx.db.list("campaigns")]);
  const m = computeMetrics(orders, products, campaigns);
  const { series: _s, ...numbers } = m;
  const g = await generate(ctx, {
    schema: insightSchema, demo: () => demoInsights(m, products), task: "Suggest 2 to 5 improvements for this shop, most valuable first. Each must be backed by figures in the data. If the data is too thin to support a suggestion, say what to record instead.",
    data: { last_30_days: numbers, products: products.slice(0, 40).map((p) => ({ title: p.title, price: p.price, profit_per_order: economics(p).profit, margin_percent: Math.round(economics(p).margin), stock: p.inventory_qty, reorder_point: p.reorder_point, status: p.status })), campaigns: campaigns.slice(0, 20).map(({ name, spend, clicks, conversions, revenue, status }) => ({ name, spend, clicks, conversions, revenue, status })) },
  });
  return ctx.db.insert("generated_assets", { kind: "insight", title: "Business review", content: { items: g.data.items.slice(0, 5) }, task_id, provider: g.provider, model: g.model, is_demo: m.hasSample });
}

export async function findCompetitors(ctx: Ctx, p: Product): Promise<{ product: Product; summary: string; added: number }> {
  if (!claudeConfigured()) throw new AppError("Automatic competitor research needs a Claude API key. You can add competitor prices by hand below.", 409, "ai_not_configured");
  const market = p.market ?? ctx.workspace.target_market;
  const r = await webResearch(ctx, `Find shops in ${market} currently selling products comparable to the one below. For each, note the shop, the exact page URL and the listed price in ${ctx.workspace.currency}. Only report prices you can see in the search results.\n${asData(facts(p))}`);
  const g = await generate(ctx, { schema: competitorSchema, data: { research_notes: r.text, pages_found: r.sources }, demo: () => ({ competitors: [], summary: "" }), task: "List the competitors from these notes. Use only prices and URLs that appear in the notes." });
  const real = new Set(r.sources.map((s) => s.url));
  const found: Competitor[] = g.data.competitors.filter((c) => c.price > 0 && real.has(c.url)).slice(0, 8).map((c) => ({ name: cut(c.name, 80), url: c.url, price: c.price, note: cut(c.note, 200), source: "ai_estimate" }));
  const keep = p.competitors.filter((c) => !found.some((f) => f.url === c.url));
  const product = await ctx.db.update("products", p.id, { competitors: [...keep, ...found].slice(0, 20) });
  if (!product) throw new AppError("That product was deleted.", 404);
  return { product, summary: g.data.summary, added: found.length };
}

const dollars = (ctx: Ctx) => rateFor(ctx);
const cashIn = (ctx: Ctx) => (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: ctx.workspace.currency }).format(n);
async function sellerRow(ctx: Ctx, a: SupplierAdapter) { const [s] = await ctx.db.list("suppliers", { eq: { platform: a.id }, limit: 1 }); return s ?? ctx.db.insert("suppliers", { name: a.name, platform: a.id, url: "https://cjdropshipping.com", is_demo: false }); }
const saveOffer = (ctx: Ctx, product_id: string, supplier_id: string, h: SupplierHit, d: SupplierDetail | null, rate: number, similar = false) => ctx.db.insert("supplier_quotes", { product_id, supplier_id, unit_cost: round2((d?.unit_cost ?? h.unit_cost) * rate), shipping_cost: d?.ship ? round2(d.ship.price * rate) : 0, shipping_known: !!d?.ship, days_max: d?.ship?.days ?? null, source: "supplier_api", external_ref: h.external_ref, label: similar ? h.title : null, is_demo: false });

/** Saves one real item with its photos, numbers and reasons. `version` = the only kind that will be sold, said to shoppers. */
export async function insertItem(ctx: Ctx, supplier: SupplierAdapter, h: SupplierHit & { images: string[]; text: string; kind: string | null }, d: SupplierDetail, rate: number, version = ""): Promise<Product> {
  await assertRoom(ctx); const market = ctx.workspace.target_market, s = await sellerRow(ctx, supplier), n = work(h, d, rate), why = reasons(n, h, d, { market, cash: cashIn(ctx) });
  const product = await ctx.db.insert("products", { ...n, title: h.title, niche: h.kind, market, image_urls: h.images, supplier_id: s.id, source: "supplier_api", is_demo: false, evidence: { note: `${version ? `Sold in one version only: ${version}. Say so clearly on the page. ` : ""}Prices from ${supplier.name} on ${new Date().toISOString().slice(0, 10)}${rate === 1 ? "" : `, changed from dollars at ${rate}`}. ${d.ship ? `Sent with ${d.ship.name}.` : "Sending it isn't included."}`, points: why.good, risks: why.bad, ...(h.text ? { about: h.text } : {}), sources: [{ url: h.url, title: h.title }] } });
  await saveOffer(ctx, product.id, s.id, h, d, rate); await log(ctx, "product.added", `Added “${product.title}” from ${supplier.name}`, { entity_table: "products", entity_id: product.id }); return product;
}

/** Adds the item a person picked in the catalogue. Everything is read from the seller again, so nothing the browser says about it is trusted. */
export async function addItem(ctx: Ctx, ref: string): Promise<{ product: Product; already: boolean }> {
  const supplier = await connectedSupplier(ctx); if (!supplier) throw new AppError("Connect your seller first.", 409, "supplier_not_connected");
  const [old] = await ctx.db.list("supplier_quotes", { eq: { external_ref: ref, label: null }, limit: 1 }), had = old && (await ctx.db.get("products", old.product_id)); if (had) return { product: had, already: true };
  await assertRoom(ctx); const rate = await dollars(ctx), market = ctx.workspace.target_market, h = await supplier.about(ctx, ref), d = h && (await supplier.detail(ctx, ref, countryCode(market))); if (!h || !d) throw new AppError("The seller doesn't sell this any more. Pick another one.", 404, "gone"); if (!d.stock) throw new AppError("This is sold out at the seller right now. Pick another one.", 409, "sold_out");
const product = await insertItem(ctx, supplier, h, d, rate); return { product, already: false };
}

/** Looks for the same kind of thing from other sellers in the catalogue, with the real price of sending each one. Whether it IS the same thing is for a person to say. */
export async function findOffers(ctx: Ctx, p: Product, want = 4): Promise<{ added: number; note: string }> {
  if (p.is_demo) throw new AppError("This is a practice product. Pick a real one first.", 409); const supplier = await connectedSupplier(ctx); if (!supplier) throw new AppError("Link your seller first, so I can compare real prices.", 409, "supplier_not_connected");
  const rate = await dollars(ctx), old = await ctx.db.list("supplier_quotes", { eq: { product_id: p.id } }), words = p.title.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((w) => w.length > 2).slice(0, 5).join(" "), hits = (await supplier.search(ctx, words || p.title, 15)).filter((h) => !old.some((q) => q.external_ref === h.external_ref)), s = await sellerRow(ctx, supplier), code = countryCode(p.market ?? ctx.workspace.target_market); let added = 0;
  for (const h of hits) { if (added >= want) break; const d = await supplier.detail(ctx, h.external_ref, code); if (!d?.stock) continue; await saveOffer(ctx, p.id, s.id, h, d, rate, true); added++; }
  return { added, note: added ? `Found ${added} similar ${added === 1 ? "offer" : "offers"} on ${supplier.name}. Look at each one before you switch: it may not be the same thing.` : `${supplier.name} has nothing else like this in stock.` };
}

/** Finds products from the best source available, and labels where each number came from. */
export async function discover(ctx: Ctx, q: { niche: string; market: string; count: number }): Promise<{ products: Product[]; note: string }> {
  const count = Math.min(Math.max(1, Math.round(q.count)), 20);
  await assertRoom(ctx, count);
  const supplier = await connectedSupplier(ctx);
  if (supplier && q.niche) {
    const rate = await dollars(ctx), have = new Set((await ctx.db.list("supplier_quotes", { eq: { source: "supplier_api" }, limit: 1000 })).map((x) => x.external_ref)), fresh: SupplierHit[] = [];
    // What's already on the list is skipped, so keep turning pages until there's something new.
    for (let page = 1; page <= 4 && fresh.length < count * 2; page++) { const size = Math.min(count * 2, 40), hits = await supplier.search(ctx, q.niche, size, page); fresh.push(...hits.filter((h) => !have.has(h.external_ref) && !fresh.some((x) => x.external_ref === h.external_ref))); if (hits.length < size) break; }
    const s = await sellerRow(ctx, supplier), code = countryCode(q.market), found: { h: SupplierHit; d: SupplierDetail | null }[] = [], start = Date.now(); let trouble = "";
    // The seller answers about one question a second. The first ones are checked in full; when time runs out, the rest say so.
    for (const h of fresh) { if (found.length >= count) break; let d: SupplierDetail | null = null; if (!trouble && Date.now() - start < 90_000) { try { d = await supplier.detail(ctx, h.external_ref, code); if (!d || !d.stock) continue; } catch (e) { if (!(e instanceof AppError)) throw e; trouble = e.message; } } found.push({ h, d }); }
    const products: Product[] = [], day = new Date().toISOString().slice(0, 10), cash = cashIn(ctx);
    for (const { h, d } of found) {
      const n = work(h, d, rate), why = reasons(n, h, d, { market: q.market, cash });
      const p = await ctx.db.insert("products", { ...n, title: h.title, niche: q.niche, market: q.market, image_urls: h.image ? [h.image] : [], supplier_id: s.id, source: "supplier_api", is_demo: false, evidence: { note: `Prices from ${supplier.name} on ${day}${rate === 1 ? "" : `, changed from dollars at ${rate}`}. ${d?.ship ? `Sent with ${d.ship.name}.` : "Sending it isn't included."}`, points: why.good, risks: why.bad, sources: [{ url: h.url, title: h.title }] } });
      await saveOffer(ctx, p.id, s.id, h, d, rate); products.push(p);
    }
    products.sort((a, b) => Number(!!b.shipping_cost) - Number(!!a.shipping_cost) || economics(b).profit - economics(a).profit); const full = found.filter((x) => x.d?.ship).length;
    return { products, note: `Found ${products.length} new ${products.length === 1 ? "thing" : "things"} on ${supplier.name}. ${full === products.length ? "The price, sending cost and stock all come from them." : `${products.length - full} of them have no sending cost yet.`}${trouble ? ` ${trouble}` : ""}` };
  }
  if (claudeConfigured()) {
    const r = await webResearch(ctx, `Research ${count} specific physical products a small dropshipping shop could sell in ${q.market}${q.niche ? `, in this niche: ${asData(q.niche)}` : ""}. For each: who sells it now, at what price (${ctx.workspace.currency}), what suppliers appear to charge, how crowded it is, and any risk (trademark, safety rules, returns). Avoid branded, counterfeit, medical, weapon and age-restricted products. Say plainly when you couldn't find a number.`);
    const g = await generate(ctx, { schema: researchSchema, maxTokens: 8000, data: { research_notes: r.text, pages_found: r.sources }, demo: () => ({ products: [] }), task: `Turn these notes into at most ${count} products. Use null for any number the notes don't support. source_urls and competitor urls must come from pages_found.` });
    const title = new Map(r.sources.map((s) => [s.url, s.title]));
    const products: Product[] = [];
    for (const x of g.data.products.slice(0, count)) products.push(await ctx.db.insert("products", {
      title: cut(x.title, 140), niche: q.niche || null, market: q.market, price: Math.max(0, x.typical_price ?? 0), unit_cost: Math.max(0, x.estimated_unit_cost ?? 0), shipping_cost: Math.max(0, x.estimated_shipping ?? 0), source: "ai_estimate", is_demo: false,
      competitors: x.competitors.filter((c) => c.price > 0 && title.has(c.url)).slice(0, 6).map((c) => ({ name: cut(c.name, 80), url: c.url, price: c.price, source: "ai_estimate" as const })),
      evidence: { note: x.why, competition: x.competition, risks: x.risks, sources: x.source_urls.filter((u) => title.has(u)).map((u) => ({ url: u, title: title.get(u)! })) },
    }));
    return { products, note: `Found ${products.length} from ${r.sources.length} web pages. Costs and prices are estimates: confirm them with a supplier.` };
  }
  // A real account only ever gets real products.
  if (!ctx.demo) throw new AppError("I can only show you real products, so I need somewhere to look. Link your seller first. It's free.", 409, "no_source");
  // Practice: the invented sample catalogue, marked as such on every row.
  const n = q.niche.toLowerCase().replace(/s$/, ""), have = new Set((await ctx.db.list("products")).map((p) => p.title));
  const pool = CATALOG.filter(([t, niche]) => !n || niche.startsWith(n) || t.toLowerCase().includes(n));
  if (!pool.length) throw new AppError(`The sample catalogue has nothing for “${q.niche}”. Try pets, home, fitness, beauty or kitchen, or sign in to a real account for real results.`, 404, "no_sample");
  const picks = pool.filter(([t]) => !have.has(t)).slice(0, count), existing = (await ctx.db.list("products")).filter((p) => pool.some(([t]) => t === p.title)).slice(0, count - picks.length);
  let suppliers = await ctx.db.list("suppliers", { eq: { platform: "demo" }, desc: false });
  if (suppliers.length < 3) suppliers = await Promise.all(supplierRows().map((s) => ctx.db.insert("suppliers", { ...s, is_demo: true })));
  const byName = supplierRows().map((s) => suppliers.find((x) => x.name === s.name) ?? suppliers[0]);
  const made: Product[] = [];
  for (const c of picks) {
    const p = await ctx.db.insert("products", { ...catalogProduct(c, q.market), is_demo: true });
    await Promise.all(quoteRows(p).map((r, i) => ctx.db.insert("supplier_quotes", { ...r, product_id: p.id, supplier_id: byName[i].id, is_demo: true })));
    made.push(p);
  }
  const all = [...made, ...existing];
  return { products: all, note: `Sample catalogue: ${made.length} added${existing.length ? `, ${existing.length} already in your list` : ""}${all.length < count ? ` (only ${all.length} of the ${count} you asked for exist in the samples)` : ""}. These are invented examples, not market data.` };
}

export const landed = (q: Quote) => Number(q.unit_cost) + Number(q.shipping_cost);
export async function chooseQuote(ctx: Ctx, p: Product, q: Quote): Promise<Product> {
  if (q.external_ref && !isAdmin(ctx) && (await ctx.sys.list("supplier_links", { eq: { product_id: p.id } })).some((l) => l.supplier_product_id !== q.external_ref)) throw new AppError("Only the owner can change what gets bought.", 403);
  const r = await ctx.db.update("products", p.id, { supplier_id: q.supplier_id, unit_cost: q.unit_cost, ...(q.shipping_known ? { shipping_cost: q.shipping_cost } : {}), ship_days_min: q.days_min, ship_days_max: q.days_max });
  if (!r) throw new AppError("That product was deleted.", 404);
  if (q.external_ref) { // from now on this is the item, and whatever was bought before is not
    const links = (await ctx.sys.list("supplier_links", { eq: { product_id: p.id } })).filter((l) => l.supplier_product_id !== q.external_ref);
    for (const l of links) await ctx.sys.remove("supplier_links", l.id);
    if (links.length) await log(ctx, "link.removed", `Changed the seller's item for “${p.title}”. Say which kind to buy before the next order`, { entity_table: "products", entity_id: p.id });
    for (const o of await ctx.db.list("supplier_quotes", { eq: { product_id: p.id, label: null } })) if (o.id !== q.id && o.external_ref) await ctx.db.update("supplier_quotes", o.id, { label: "What you sold before" });
    if (q.label) await ctx.db.update("supplier_quotes", q.id, { label: null });
  }
  return r;
}
export const scoreOf = (p: Product, quotes: Quote[]) => opportunityScore({ ...p, quotes: quotes.filter((q) => q.product_id === p.id && !q.label).length });
