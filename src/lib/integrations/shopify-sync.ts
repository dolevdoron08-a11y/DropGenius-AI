import "server-only";
import { alert, clearAlert } from "../autopilot/engine";
import { log, type Ctx } from "../context";
import { AppError } from "../errors";
import { switchCurrency } from "../fx";
import { PLANS } from "../plans";
import type { Product, Snapshot, Store, StoreVariant } from "../types";
import { fetchOrders, fillVariants, gql, htmlToText, locked, markStore, missingScopes, onShop, PRODUCT, productHtml, readProduct, upsertOrder } from "./shopify";
import { registerWebhooks, TOPICS } from "./shopify-orders";

/**
 * Keeps the two sides the same.
 *   Shopify -> here   messages from Shopify the moment something changes, plus a check every 10 minutes for any that got lost
 *   here -> Shopify   only when a person says yes, or inside rules they switched on (see approvals.ts and autopilot/jobs.ts)
 * `synced` remembers what both sides last agreed on. A field that differs from it in Shopify was changed there, and is copied here.
 * A field that only differs here is an edit that's waiting for a yes, and is left alone.
 */
const num = (x: unknown) => Math.round(Number(x ?? 0) * 100) / 100, dup = (e: unknown) => e instanceof AppError && e.code === "duplicate";
export const myStore = async (ctx: Pick<Ctx, "sys">): Promise<Store | null> => (await ctx.sys.list("stores", { eq: { platform: "shopify", is_demo: false }, limit: 20 })).find((s) => s.status !== "disconnected") ?? null;
export const variantsOf = (r: any): StoreVariant[] => r.variants.nodes.map((v: any) => ({ id: v.id, title: v.title, price: num(v.price), sku: v.sku || null, item: v.inventoryItem.id, tracked: v.inventoryItem.tracked, qty: v.inventoryQuantity }));
const stockOf = (v: StoreVariant[]) => v.some((x) => x.tracked) ? Math.max(0, v.filter((x) => x.tracked).reduce((a, x) => a + (x.qty ?? 0), 0)) : null;
export const snapshot = (r: any): Snapshot => ({ title: r.title, html: r.descriptionHtml ?? "", tags: [...r.tags].sort(), seo_title: r.seo?.title || null, seo_description: r.seo?.description || null, price: Math.min(...r.variants.nodes.map((v: any) => num(v.price))), status: r.status, images: r.media.nodes.map((m: any) => m.image?.url).filter(Boolean) });
const facts = (ctx: Ctx, domain: string, r: any): Partial<Product> => { const variants = variantsOf(r); return { variants, synced: snapshot(r), external_updated_at: r.updatedAt, external_url: `https://${domain}/admin/products/${r.id.split("/").pop()}`, ...(stockOf(variants) !== null ? { inventory_qty: stockOf(variants) } : {}) }; };
const live = onShop;
const DOOR = "password_page";
/** Says once that shoppers still see the password page, and takes it back when it's gone. */
export async function door(ctx: Ctx, r: any) {
  if (locked(r)) await alert(ctx, { key: DOOR, kind: "manager", message: "Your products are in your store, but shoppers still see a password page. In Shopify, choose a plan, then turn the password off under Online Store, Preferences" }); else if (onShop(r)) await clearAlert(ctx, DOOR);
}

/** Copies one product from Shopify. Returns what happened, for the counters. */
export async function mergeProduct(ctx: Ctx, domain: string, r: any): Promise<"added" | "changed" | "same" | "full"> {
  let [p] = await ctx.sys.list("products", { eq: { external_id: r.id, is_demo: false }, limit: 1 }); const now = snapshot(r), base = facts(ctx, domain, r);
  if (!p) {
    // Sent from here, but the answer got lost: our id is in the address, so it's recognised instead of being added twice.
    const mark = r.handle.match(/-([0-9a-f]{8})$/)?.[1]; if (mark) { const mine = (await ctx.sys.list("products", { eq: { external_id: null, is_demo: false }, limit: 1000 })).find((x) => x.id.startsWith(mark)); if (mine) p = (await ctx.sys.update("products", mine.id, { external_id: r.id }, { external_id: null }))!; }
  }
  if (!p) {
    if (r.status === "ARCHIVED") return "same";
    if ((await ctx.sys.list("products", { limit: 1001 })).length >= PLANS[ctx.plan].products) return "full";
    const cost = r.variants.nodes.map((v: any) => num(v.inventoryItem.unitCost?.amount)).find((c: number) => c > 0) ?? 0;
    try { await ctx.sys.insert("products", { ...base, external_id: r.id, title: r.title, description: htmlToText(now.html) || null, tags: r.tags, image_urls: now.images, price: now.price, unit_cost: cost, niche: r.productType || null, seo_title: now.seo_title, seo_description: now.seo_description, source: "shopify", status: live(r) ? "published" : "ready", published_at: live(r) ? r.updatedAt : null, is_demo: false }); return "added"; }
    catch (e) { if (dup(e)) return "same"; throw e; } // another message was faster
  }
  const old = p.synced, patch: Partial<Product> = { ...base }, changed: string[] = [], lost: Record<string, unknown> = {};
  const take = (key: string, moved: boolean, next: Partial<Product>, what: string) => { if (!moved) return; const k = Object.keys(next)[0] as keyof Product; if (JSON.stringify(p[k]) === JSON.stringify(next[k])) return; lost[key] = p[k]; Object.assign(patch, next); changed.push(what); };
  // Our own update coming back: Shopify's message can arrive before we've written down what we sent.
  const flat = (h: string) => htmlToText(h).replace(/\s+/g, " ").trim(), echo = !!old && now.title === p.title && num(now.price) === num(p.price) && flat(now.html) === flat(productHtml(p)) && now.html !== old.html;
  if (old && !echo) {
    take("title", now.title !== old.title, { title: now.title }, "name"); take("price", num(now.price) !== num(old.price), { price: now.price }, `price (${num(p.price)} to ${now.price})`);
    take("description", now.html !== old.html, { description: htmlToText(now.html) || null, page: null }, "description"); take("tags", now.tags.join() !== old.tags.join(), { tags: r.tags }, "tags");
    take("seo_title", now.seo_title !== old.seo_title, { seo_title: now.seo_title }, "search title"); take("seo_description", now.seo_description !== old.seo_description, { seo_description: now.seo_description }, "search text");
    take("images", now.images.join() !== old.images.join() && now.images.length > 0, { image_urls: now.images }, "photos");
  }
  const status = live(r) ? "published" : r.status === "ARCHIVED" ? "archived" : p.status === "published" ? "ready" : p.status;
  if (status !== p.status) { patch.status = status; if (status === "published") patch.published_at = p.published_at ?? r.updatedAt; changed.push(status === "published" ? "now in the store" : "taken out of the store"); }
  await ctx.sys.update("products", p.id, patch);
  if (!changed.length) return "same";
  await log({ sys: ctx.sys }, "shopify.product", `Changed in Shopify: “${now.title}”: ${changed.join(", ")}`, { actor_type: "webhook", entity_table: "products", entity_id: p.id, is_demo: false, metadata: { before: Object.fromEntries(Object.entries(lost).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 2000) : v])) } });
  return "changed";
}
/** Deleted in Shopify. Things written here are kept, so nothing the owner made is lost. */
export async function productGone(ctx: Ctx, externalId: string) {
  const [p] = await ctx.sys.list("products", { eq: { external_id: externalId, is_demo: false }, limit: 1 }); if (!p) return;
  await ctx.sys.update("products", p.id, { external_id: null, external_url: null, published_at: null, synced: null, variants: [], status: p.source === "shopify" ? "archived" : "ready" });
  await log({ sys: ctx.sys }, "shopify.product", `Deleted in Shopify: “${p.title}”`, { actor_type: "webhook", entity_table: "products", entity_id: p.id, is_demo: false });
}
export async function refreshProduct(ctx: Ctx, domain: string, externalId: string) { const r = await readProduct(ctx, externalId); if (!r) return productGone(ctx, externalId); return mergeProduct(ctx, domain, r); }
/** Shopify tells us which stock item moved, not which product it belongs to. */
export async function refreshStock(ctx: Ctx, domain: string, itemId: string) {
  const { data } = await gql(ctx, `query StockItem($id: ID!) { inventoryItem(id: $id) { variants(first: 1) { nodes { product { id } } } } }`, { id: itemId }, true), id = data.inventoryItem?.variants?.nodes[0]?.product.id; if (id) await refreshProduct(ctx, domain, id);
}

async function page(ctx: Ctx, after: string | null, since: string | null) {
  const { data } = await gql(ctx, `query SyncProducts($after: String, $q: String) { products(first: 10, after: $after, sortKey: UPDATED_AT, query: $q) { pageInfo { hasNextPage endCursor } nodes { ${PRODUCT} } } }`, { after, q: since ? `updated_at:>='${since}'` : null }, true); return data.products;
}
/** Products that changed since the last look. A little overlap is harmless and catches changes made while looking. */
async function changedProducts(ctx: Ctx, s: Store, budgetMs: number) {
  const start = Date.now(), began = new Date().toISOString(), since = new Date(Date.parse(s.products_synced_at!) - 120_000).toISOString(); let after: string | null = null, n = 0, full = 0, last: string | null = null;
  for (;;) { const l: any = await page(ctx, after, since); for (const r of l.nodes) { const w = await mergeProduct(ctx, s.domain, await fillVariants(ctx, r)); if (w === "full") full++; else if (w !== "same") n++; last = r.updatedAt; }
    if (!l.pageInfo.hasNextPage) { await ctx.sys.update("stores", s.id, { products_synced_at: began }); break; } after = l.pageInfo.endCursor;
    if (Date.now() - start > budgetMs) { if (last) await ctx.sys.update("stores", s.id, { products_synced_at: last }); break; } }
  return { changed: n, full };
}
/** Once a day: are the products we think are in Shopify still there? Finds deletions whose message got lost. */
async function findGone(ctx: Ctx, s: Store) {
  const mine = (await ctx.sys.list("products", { limit: 1000 })).filter((p) => p.external_id?.startsWith("gid://shopify/Product/") && !p.is_demo);
  for (let i = 0; i < mine.length; i += 100) { const ids = mine.slice(i, i + 100).map((p) => p.external_id!), { data } = await gql(ctx, `query StillThere($ids: [ID!]!) { nodes(ids: $ids) { id } }`, { ids }, true), have = new Set(data.nodes.filter(Boolean).map((n: any) => n.id)); for (const id of ids) if (!have.has(id)) await productGone(ctx, id); }
  await ctx.sys.update("stores", s.id, { full_check_at: new Date().toISOString() });
}

export async function readShop(ctx: Ctx) {
  const { data } = await gql(ctx, `query ShopInfo { shop { id name myshopifyDomain url currencyCode ianaTimezone plan { publicDisplayName } } currentAppInstallation { accessScopes { handle } } }`, {}, true);
  return { ...data.shop, scopes: data.currentAppInstallation.accessScopes.map((x: any) => x.handle).join(",") } as { id: string; name: string; myshopifyDomain: string; url: string; currencyCode: string; ianaTimezone: string; plan: { publicDisplayName: string }; scopes: string };
}
/** Name, plan and permissions, straight from Shopify. */
export async function refreshStore(ctx: Ctx, s: Store) {
  const i = await readShop(ctx); return (await ctx.sys.update("stores", s.id, { name: i.name, shop_id: i.id, url: i.url, plan_name: i.plan.publicDisplayName, currency: i.currencyCode, scopes: i.scopes }))!;
}

export interface SyncStep { phase: "products" | "orders" | "done"; products: number; orders: number; skipped: number }
/** The first copy, in small pieces, so the screen can show how far it is and a break is no problem. */
export async function firstCopy(ctx: Ctx, budgetMs = 12_000): Promise<SyncStep> {
  const s = await need(ctx), start = Date.now(), z = { phase: "products" as "products" | "orders" | "done", cursor: null as string | null, products: 0, orders: 0, skipped: 0, started: new Date().toISOString(), ...s.sync };
  const keep = () => ctx.sys.update("stores", s.id, { sync: z });
  while (z.phase === "products" && Date.now() - start < budgetMs) {
    const l = await page(ctx, z.cursor, null); for (const r of l.nodes) { const w = await mergeProduct(ctx, s.domain, await fillVariants(ctx, r)); if (w === "full") z.skipped++; else z.products++; }
    if (l.pageInfo.hasNextPage) z.cursor = l.pageInfo.endCursor; else { z.phase = "orders"; z.cursor = null; await ctx.sys.update("stores", s.id, { products_synced_at: z.started }); } await keep();
  }
  while (z.phase === "orders" && Date.now() - start < budgetMs) { const r = await syncOrders(ctx); z.orders += r.count; if (r.complete) { z.phase = "done"; await relink(ctx); await log(ctx, "shopify.synced", `Copied ${z.products} products and ${z.orders} orders from ${s.domain}`, { is_demo: false }); } await keep(); }
  if (z.phase === "done") { await markStore(ctx, s.domain, null); await ctx.sys.update("stores", s.id, { checked_at: new Date().toISOString() }); }
  return { phase: z.phase, products: z.products, orders: z.orders, skipped: z.skipped };
}
export async function need(ctx: Ctx): Promise<Store> { const s = await myStore(ctx); if (!s) throw new AppError("Connect a Shopify store first.", 409, "shopify_not_connected"); return s; }

/** Copies orders that changed in the shop. Messages from Shopify usually get here first, so this catches the ones that went missing. */
export async function syncOrders(ctx: Ctx) {
  const store = await need(ctx), started = new Date().toISOString(), r = await fetchOrders(ctx, store.last_synced_at), products = await ctx.sys.list("products", { limit: 1000 });
  for (const o of r.orders) await upsertOrder(ctx, store.id, o, products).catch((e) => { if (!dup(e)) throw e; });
  await ctx.sys.update("stores", store.id, { last_synced_at: r.lastUpdated ?? started }); return { count: r.orders.length, complete: r.complete, domain: store.domain };
}
const UNLINKED = "A product in this order isn't linked to your catalogue";
/** Orders that came in before their product did. */
async function relink(ctx: Ctx) { for (const o of await ctx.sys.list("orders", { eq: { exception: UNLINKED }, limit: 500 })) if (o.line_items.length && o.line_items.every((l) => l.product_id)) await ctx.sys.update("orders", o.id, { exception: null }); }

/** Everything that changed on either side since the last look. Run by the clock, by "Check now", and by the assistant. */
export async function syncAll(ctx: Ctx, budgetMs = 60_000) {
  const s = await need(ctx); if (s.sync.phase !== "done") { const r = await firstCopy(ctx, budgetMs); return { products: r.products, orders: r.orders, skipped: r.skipped, finished: r.phase === "done" }; }
  const p = await changedProducts(ctx, s, budgetMs), o = await syncOrders(ctx);
  if (!s.full_check_at || Date.now() - Date.parse(s.full_check_at) > 864e5) { await findGone(ctx, s); await refreshStore(ctx, s); s.hooks = 0; }
  // Also right after the owner said yes to something in Shopify. A no here never stops the rest.
  if (s.hooks < TOPICS.length) { try { const h = await registerWebhooks(ctx); await ctx.sys.update("stores", s.id, { hooks: h.on }); } catch (e) { console.error("shopify messages", e); } }
  if ((await ctx.sys.list("alerts", { eq: { key: DOOR, resolved_at: null }, limit: 1 })).length) { const [x] = (await ctx.sys.list("products", { eq: { status: "published" }, limit: 50 })).filter((y) => y.external_id && !y.is_demo), r = x && (await readProduct(ctx, x.external_id!)); if (r) await door(ctx, r); }
  await markStore(ctx, s.domain, null); await ctx.sys.update("stores", s.id, { checked_at: new Date().toISOString() });
  if (p.changed || o.count) await log({ sys: ctx.sys }, "shopify.synced", `Checked ${s.domain}: ${p.changed} products and ${o.count} orders changed`, { actor_type: "system", is_demo: false });
  return { products: p.changed, orders: o.count, skipped: p.full, finished: o.complete };
}
/** Shopify sends messages about products, but keeps orders closed until the owner allows buyers' details for this app. */
export const buyersClosed = (s: Pick<Store, "hooks" | "status">) => s.status === "connected" && s.hooks > 0 && s.hooks < TOPICS.length;
/** What still gets in the way, in the owner's words. */
export function storeHealth(s: Store, o: { currency: string; https: boolean }) {
  const l: { say: string; fix?: "connect" | "currency" | "buyers" }[] = [];
  if (s.error) l.push({ say: s.error, ...(s.status === "error" || /permission/.test(s.error) ? { fix: "connect" as const } : {}) });
  if (s.status === "connected" && missingScopes(s.scopes).length && !l.some((x) => x.fix === "connect")) l.push({ say: "I need one more permission from Shopify. Connect again and press yes there.", fix: "connect" });
  if (s.currency && s.currency !== o.currency) l.push({ say: `Your store sells in ${s.currency}, but this app is counting in ${o.currency}.`, fix: "currency" });
  if (!s.hooks && s.status === "connected") l.push({ say: o.https ? "Shopify isn't sending me messages yet, so I look for changes every few minutes." : "The app isn't on the internet yet, so Shopify can't tell me about changes straight away. Press “Check now” to look." });
  if (buyersClosed(s)) l.push({ say: "One yes is missing in Shopify. Until you give it, I can't see who bought something or where to send it.", fix: "buyers" });
  if (s.sync.skipped) l.push({ say: `${s.sync.skipped} products didn't fit in your plan.` });
  return l;
}

/** Right after a sign-in: remembers the store, sets things up, and leaves the copying to firstCopy. */
export async function adopt(ctx: Ctx, domain: string, scopes: string): Promise<Store> {
  const all = await ctx.sys.list("stores", { eq: { platform: "shopify", is_demo: false }, limit: 50 }), before = all.find((s) => s.domain === domain);
  for (const s of all) if (s.id !== before?.id && s.status !== "disconnected") await ctx.sys.update("stores", s.id, { status: "disconnected" });
  // Another store than last time: links to the old one would point nowhere, so those products go back to "ready to publish".
  if (all.length && !before) for (const p of await ctx.sys.list("products", { limit: 1000 })) if (p.external_id?.startsWith("gid://shopify/")) await ctx.sys.update("products", p.id, { external_id: null, external_url: null, published_at: null, synced: null, variants: [], status: p.source === "shopify" ? "archived" : "ready" });
  let s: Store; try { s = before ? (await ctx.sys.update("stores", before.id, { status: "connected", scopes, error: null, ...(before.sync.phase === "done" ? {} : { sync: {} }) }))! : await ctx.sys.insert("stores", { name: domain.replace(".myshopify.com", ""), domain, scopes, platform: "shopify", is_demo: false }); }
  catch (e) { throw dup(e) ? new AppError("That store is already connected to another store page or account. Switch to it, or disconnect it there first.", 409, "store_taken") : e; }
  await log(ctx, "integration.connected", `Connected Shopify store ${domain}`, { is_demo: false });
  try {
    s = await refreshStore(ctx, s); const w = ctx.workspace, patch: Record<string, string> = {};
    if (/(^|’|')s? workspace$|^New store$/.test(w.name)) patch.name = s.name.slice(0, 80);
    // Prices and limits are changed at the day's rate. Without a rate it's only renamed while there's no price to misread; otherwise the store page asks.
    if (s.currency && s.currency !== w.currency) try { await switchCurrency(ctx, s.currency); } catch (e) { console.error("currency", e); if (!(await ctx.sys.list("products", { eq: { is_demo: false }, limit: 1000 })).some((p) => Number(p.price) > 0 || Number(p.unit_cost) > 0) && !(await ctx.sys.list("manager_settings", { eq: { enabled: true }, limit: 1 })).length) patch.currency = s.currency; }
    if (Object.keys(patch).length) { await ctx.sys.update("workspaces", w.id, patch); Object.assign(w, patch); }
    const h = await registerWebhooks(ctx); s = (await ctx.sys.update("stores", s.id, { hooks: h.on }))!;
  } catch (e) { console.error("shopify setup", e); } // connected all the same: the regular check tries these again
  return s;
}
/** Shopify asks for this by law: forget these customers. The sale itself stays, without the person. */
export async function forgetCustomers(ctx: Pick<Ctx, "sys">, orderIds: string[] | null, email?: string | null) {
  for (const o of await ctx.sys.list("orders", { ...(orderIds ? { in: { external_id: orderIds } } : email ? { eq: { customer_email: email } } : { eq: { source: "shopify" } }), limit: 1000 })) {
    if (o.customer_name || o.customer_email) await ctx.sys.update("orders", o.id, { customer_name: null, customer_email: null });
    for (const m of await ctx.sys.list("support_messages", { eq: { order_id: o.id }, limit: 500 })) await ctx.sys.remove("support_messages", m.id);
  }
}
