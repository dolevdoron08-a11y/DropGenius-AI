import "server-only";
import { log, type Ctx } from "../context";
import { hmac, safeEqual } from "../crypto";
import { env } from "../env";
import { AppError, ExternalError } from "../errors";
import { callExternal } from "../http";
import type { LineItem, Order, Product } from "../types";
import { readCredential, saveCredential } from "./credentials";

export const API_VERSION = "2026-10";
export const AUTOPILOT_SCOPES = ["read_merchant_managed_fulfillment_orders", "write_merchant_managed_fulfillment_orders", "read_fulfillments", "write_fulfillments", "read_inventory", "write_inventory", "read_locations"];
const PUBLISH_SCOPES = ["read_publications", "write_publications"];
export const SCOPES = ["read_products", "write_products", "read_orders", "write_orders", ...PUBLISH_SCOPES, ...AUTOPILOT_SCOPES].join(",");
/** Shopify leaves out a read scope when the matching write scope is granted. */
export const missingScopes = (granted: string | null) => { const g = new Set((granted ?? "").split(",").map((s) => s.trim())); return [...PUBLISH_SCOPES, ...AUTOPILOT_SCOPES].filter((s) => !g.has(s) && !g.has(s.replace(/^read_/, "write_"))); };
const SHOP = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;
export function shopDomain(input: string) {
  let s = input.trim().toLowerCase().replace(/^https?:\/\//, "");
  s = s.match(/^admin\.shopify\.com\/store\/([a-z0-9-]+)/)?.[1] ?? s.replace(/[/?#].*$/, "");
  if (s && !s.includes(".")) s += ".myshopify.com";
  if (!SHOP.test(s)) throw new AppError("I need the address that ends in myshopify.com. In Shopify, open Settings, then Domains. It looks like my-shop.myshopify.com.", 422, "shop_address");
  return s;
}
export const authorizeUrl = (shop: string, state: string) =>
  `https://${shop}/admin/oauth/authorize?${new URLSearchParams({ client_id: env.shopifyId!, scope: SCOPES, redirect_uri: `${env.appUrl}/api/oauth/shopify/callback`, state })}`;

export function validCallback(params: URLSearchParams) {
  const given = params.get("hmac") ?? "";
  const message = [...params].filter(([k]) => k !== "hmac").sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  return safeEqual(hmac(env.shopifySecret!, message), given);
}
export const validWebhook = (raw: Buffer, header: string | null) => !!header && !!env.shopifySecret && safeEqual(hmac(env.shopifySecret, raw, "base64"), header);

interface Secret { access_token: string; refresh_token: string }
const tokenCall = (shop: string, body: Record<string, string>) => callExternal("Shopify", `https://${shop}/admin/oauth/access_token`, {
  method: "POST", safeToRepeat: false, headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
  body: new URLSearchParams({ client_id: env.shopifyId!, client_secret: env.shopifySecret!, ...body }),
});
const expiry = (t: any) => new Date(Date.now() + Number(t.expires_in ?? 3600) * 1000).toISOString();

export async function connect(ctx: Ctx, shop: string, code: string) {
  const t = await tokenCall(shop, { code, expiring: "1" });
  await saveCredential(ctx, "shopify", { access_token: t.access_token, refresh_token: t.refresh_token }, { account_ref: shop, expires_at: expiry(t), meta: { scope: t.scope, connected_at: new Date().toISOString() } });
  return t.scope as string;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RECONNECT = "Shopify has ended this connection. Connect the store again.";
/** Remembers what's wrong, so every screen can show it. "error" means only signing in again will help. */
export async function markStore(ctx: Pick<Ctx, "sys">, domain: string, error: string | null, broken = false) {
  const [s] = (await ctx.sys.list("stores", { eq: { domain } })).filter((x) => x.status !== "disconnected"); if (!s || (s.error === error && (s.status === "error") === broken)) return;
  await ctx.sys.update("stores", s.id, { error, status: broken ? "error" : "connected" });
  if (error) await log({ sys: ctx.sys }, "shopify.problem", error, { actor_type: "system", is_demo: false });
}

/** Tokens last an hour. Refreshing returns a new pair, and each new pair retires the other ones, so only one refresh may run at a time. */
async function token(ctx: Ctx): Promise<{ shop: string; access: string }> {
  for (let n = 0; n < 40; n++) {
    const c = await readCredential<Secret>(ctx, "shopify");
    if (!c?.account_ref) throw new AppError("Connect a Shopify store first.", 409, "shopify_not_connected");
    const shop = c.account_ref;
    if (c.expires_at && Date.parse(c.expires_at) > Date.now() + 120_000) return { shop, access: c.secret.access_token };
    if (Date.now() - Number(c.meta?.refreshing ?? 0) < 20_000) { await wait(400); continue; } // someone else is on it
    if (!(await ctx.sys.update("integration_credentials", c.id, { meta: { ...c.meta, refreshing: Date.now() } }, { updated_at: c.updated_at }))) { await wait(200); continue; }
    try {
      const t = await tokenCall(shop, { grant_type: "refresh_token", refresh_token: c.secret.refresh_token });
      const { refreshing: _r, ...meta } = c.meta ?? {};
      await saveCredential(ctx, "shopify", { access_token: t.access_token, refresh_token: t.refresh_token }, { expires_at: expiry(t), meta });
      return { shop, access: t.access_token as string };
    } catch (e) {
      const { refreshing: _r, ...meta } = c.meta ?? {}; await ctx.sys.update("integration_credentials", c.id, { meta });
      if (e instanceof ExternalError && e.http && e.http >= 400 && e.http < 500 && e.http !== 429) { await markStore(ctx, shop, RECONNECT, true); throw new AppError(RECONNECT, 409, "shopify_reconnect"); }
      throw e;
    }
  }
  throw new ExternalError("Shopify is slow right now. Try again in a minute.");
}

/** What a refusal from Shopify means for the owner. */
const TROUBLE: Record<number, [string, boolean]> = { 401: [RECONNECT, true], 402: ["Shopify has paused this store because a bill isn't paid. Sort it out in Shopify, under Settings, then Billing.", false], 403: ["Shopify didn't allow that. Connect the store again to give permission.", false], 404: ["Shopify can't find this store any more. If you closed it, disconnect it here.", false], 423: ["Shopify has locked this store. Contact Shopify to open it again.", false] };
export async function gql(ctx: Ctx, query: string, variables: unknown, safeToRepeat: boolean) {
  const { shop, access } = await token(ctx); let r: any;
  for (let tries = 1; ; tries++) {
    try { r = await callExternal("Shopify", `https://${shop}/admin/api/${API_VERSION}/graphql.json`, { method: "POST", safeToRepeat, headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": access }, body: JSON.stringify({ query, variables }) }); }
    catch (e) { const t = e instanceof ExternalError && e.http ? TROUBLE[e.http] : null; if (!t) throw e; await markStore(ctx, shop, ...t); throw new AppError(t[0], 409, t[1] ? "shopify_reconnect" : "shopify_blocked"); }
    // Too fast: Shopify did nothing, so it's always safe to ask again.
    if (r?.errors?.some?.((e: any) => e.extensions?.code === "THROTTLED") && tries < 6) { await wait(1000 * tries); continue; }
    break;
  }
  if (r?.errors?.length) {
    const denied = r.errors.some((e: any) => e.extensions?.code === "ACCESS_DENIED");
    throw denied ? new AppError(`Shopify didn't give permission for that: ${r.errors[0].message}`.slice(0, 300), 409, "shopify_permission") : new ExternalError(`Shopify refused the request: ${r.errors.map((e: any) => e.message).join("; ").slice(0, 300)}`);
  }
  return { data: r.data, shop };
}
export const check = (errors: any[]) => { if (errors?.length) throw new ExternalError(`Shopify refused the request: ${errors.map((e) => e.message).join("; ").slice(0, 300)}`); };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const productHtml = (p: Pick<Product, "description" | "page">) => [
  ...(p.description ?? p.page?.description ?? "").split(/\n\s*\n/).filter(Boolean).map((t) => `<p>${esc(t)}</p>`),
  p.page?.benefits?.length ? `<ul>${p.page.benefits.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : "",
  ...(p.page?.faq ?? []).map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`),
].join("");

export const PRODUCT = `id title handle descriptionHtml status updatedAt createdAt productType tags totalInventory tracksInventory onlineStoreUrl seo { title description }
  resourcePublicationsV2(first: 10, onlyPublished: true) { nodes { isPublished publication { id catalog { ... on AppCatalog { apps(first: 1) { nodes { handle title } } } } } } }
  media(first: 8) { nodes { ... on MediaImage { image { url } } } }
  variants(first: 30) { pageInfo { hasNextPage endCursor } nodes { id title price sku inventoryQuantity inventoryItem { id tracked unitCost { amount } } } }`;
const isShopfront = (pub: any) => !!pub?.catalog?.apps?.nodes.some((a: any) => a.handle === "online_store" || a.title === "Online Store");
/** Is it in the shop window? While a store has its password page, Shopify gives no web address for anything, so the address alone can't tell. */
export const onShop = (r: any) => r?.status === "ACTIVE" && (!!r.onlineStoreUrl || !!r.resourcePublicationsV2?.nodes.some((n: any) => n.isPublished && isShopfront(n.publication)));
/** It's in the window, but there's a password on the door. */
export const locked = (r: any) => onShop(r) && !r.onlineStoreUrl;
export interface Published { external_id: string; url: string; remote: any; /** Shopify says it's on the Online Store. */ visible: boolean; /** But the store still has its password page. */ locked?: boolean; note?: string }

/** Puts it on the Online Store. Creating a product isn't enough: until this is done, shoppers can't see it. */
async function show(ctx: Ctx, id: string): Promise<{ remote: any; note?: string }> {
  const { data: d } = await gql(ctx, `query Channels { publications(first: 30, catalogType: APP) { nodes { id catalog { ... on AppCatalog { apps(first: 1) { nodes { handle title } } } } } } }`, {}, true);
  const shopfront = d.publications.nodes.find(isShopfront); let note: string | undefined;
  if (!shopfront) note = "Your Shopify account has no Online Store, so shoppers can't see it yet";
  else { const { data } = await gql(ctx, `mutation Show($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { field message } } }`, { id, input: [{ publicationId: shopfront.id }] }, true); check(data.publishablePublish.userErrors); }
  return { remote: await readProduct(ctx, id), note };
}
export async function readProduct(ctx: Ctx, id: string) {
  const { data } = await gql(ctx, `query OneProduct($id: ID!) { product(id: $id) { ${PRODUCT} } }`, { id }, true); return data.product ? fillVariants(ctx, data.product) : null;
}
export async function fillVariants(ctx: Ctx, p: any) {
  let info = p.variants.pageInfo; while (info.hasNextPage && p.variants.nodes.length < 2000) {
    const { data }: any = await gql(ctx, `query MoreVariants($id: ID!, $after: String) { product(id: $id) { variants(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { id title price sku inventoryQuantity inventoryItem { id tracked unitCost { amount } } } } } }`, { id: p.id, after: info.endCursor }, true);
    if (!data.product) break; p.variants.nodes.push(...data.product.variants.nodes); info = data.product.variants.pageInfo;
  }
  return p;
}

/** The handle is derived from our product id, so a repeat updates the same listing instead of adding a second one. */
export const ourHandle = (p: Pick<Product, "id" | "title">) => `${p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}-${p.id.slice(0, 8)}`;
export async function publishProduct(ctx: Ctx, p: Product): Promise<Published> {
  const images = p.image_urls.filter((u) => u.startsWith("https://")), text = { title: p.title, descriptionHtml: productHtml(p), status: "ACTIVE", tags: p.tags, seo: { title: p.seo_title ?? p.title, description: p.seo_description ?? "" } };
  const files = images.length ? { files: images.map((originalSource) => ({ originalSource, contentType: "IMAGE", alt: p.title })) } : {};
  let id = p.external_id;
  if (id) {
    // Already in the store: change only what this app knows about, and never touch its versions, stock or anything added in Shopify.
    const { data } = await gql(ctx, `mutation UpdateProduct($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id } userErrors { field message } } }`, { product: { id, ...text, ...(p.synced && !p.page && p.description === htmlToText(p.synced.html) ? { descriptionHtml: undefined } : {}) } }, true);
    check(data.productUpdate.userErrors); if (!data.productUpdate.product?.id) throw new ExternalError("Shopify can't find that product any more.");
    if (!p.synced || Number(p.price) !== Number(p.synced.price)) await setVariantPrices(ctx, id, Number(p.price));
    if (p.synced && images.length && images.join() !== p.synced.images.join()) { const r = await gql(ctx, `mutation Photos($input: ProductSetInput!, $identifier: ProductSetIdentifiers) { productSet(synchronous: true, input: $input, identifier: $identifier) { product { id } userErrors { field message } } }`, { identifier: { id }, input: files }, true); check(r.data.productSet.userErrors); }
  } else {
    const handle = ourHandle(p);
    const { data } = await gql(ctx, `mutation Publish($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
    productSet(synchronous: true, input: $input, identifier: $identifier) { product { id handle status } userErrors { field message } }
  }`, { identifier: { handle }, input: { ...text, handle, productOptions: [{ name: "Title", position: 1, values: [{ name: "Default Title" }] }], variants: [{ optionValues: [{ optionName: "Title", name: "Default Title" }], price: Number(p.price).toFixed(2) }], ...files } }, true);
    check(data.productSet.userErrors); id = data.productSet.product?.id; if (!id) throw new ExternalError("Shopify didn't confirm the product.", true);
  }
  const shop = (await readCredential<Secret>(ctx, "shopify"))!.account_ref!, url = `https://${shop}/admin/products/${id!.split("/").pop()}`;
  try { const { remote, note } = await show(ctx, id!); return { external_id: id!, url, remote, visible: onShop(remote), locked: locked(remote), note }; }
  // It exists, so that's kept. But nobody is told that shoppers can see it.
  catch (e) { if (!(e instanceof AppError)) throw e; return { external_id: id!, url, remote: null, visible: false, note: `It's in Shopify, but I couldn't put it on your Online Store: ${e.message}` }; }
}

/** One price for every version. If versions have different prices, changing them all to one is a mistake, so it's refused. */
export async function setVariantPrices(ctx: Ctx, product: string, price: number, variant?: string | null) {
  const { data } = await gql(ctx, `query Prices($id: ID!) { product(id: $id) { variants(first: 250) { pageInfo { hasNextPage } nodes { id title price } } } }`, { id: product }, true), all = data.product?.variants.nodes as { id: string; title: string; price: string }[] | undefined;
  if (!all?.length) throw new ExternalError("Shopify can't find that product any more.");
  const mine = variant ? all.filter((v) => v.id === variant) : all; if (!mine.length) throw new AppError("That version isn't in Shopify any more.", 404, "not_found");
  if (!variant && new Set(all.map((v) => Number(v.price))).size > 1) throw new AppError("The versions of this product have different prices, so I need to know which one to change.", 409, "mixed_prices");
  if (data.product.variants.pageInfo.hasNextPage) throw new AppError("This product has more than 250 versions. Change its price in Shopify.", 409, "too_many");
  const r = await gql(ctx, `mutation SetPrice($productId: ID!, $variants: [ProductVariantsBulkInput!]!) { productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id price } userErrors { field message } } }`, { productId: product, variants: mine.map((v) => ({ id: v.id, price: price.toFixed(2) })) }, true);
  check(r.data.productVariantsBulkUpdate.userErrors); const said = r.data.productVariantsBulkUpdate.productVariants ?? [];
  if (said.length !== mine.length || said.some((v: any) => Number(v.price) !== Math.round(price * 100) / 100)) throw new ExternalError("Shopify didn't confirm the new price.", true);
}
/** Takes it out of the shop window. It stays in Shopify as a draft. */
export async function hideProduct(ctx: Ctx, id: string) {
  const { data } = await gql(ctx, `mutation Hide($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id status } userErrors { field message } } }`, { product: { id, status: "DRAFT" } }, true);
  check(data.productUpdate.userErrors); if (data.productUpdate.product?.status !== "DRAFT") throw new ExternalError("Shopify didn't confirm it.", true);
}
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const htmlToText = (h: string) => h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<li[^>]*>/gi, "\n- ").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|h\d|ul|ol|table|tr)>/gi, "\n\n").replace(/<[^>]+>/g, "").replace(/&(#x?[\da-f]+|\w+);/gi, (m, e: string) => e[0] === "#" ? String.fromCodePoint(Math.min(0x10ffff, e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) || 32 : parseInt(e.slice(1), 10) || 32)) : ENT[e.toLowerCase()] ?? m).replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

export async function fetchOrders(ctx: Ctx, since: string | null) {
  const out: any[] = []; let after: string | null = null;
  for (let page = 0; page < 10; page++) {
    const { data }: any = await gql(ctx, `query Orders($after: String, $q: String) { orders(first: 50, after: $after, sortKey: UPDATED_AT, query: $q) {
      pageInfo { hasNextPage endCursor }
      nodes { id name createdAt updatedAt cancelledAt displayFulfillmentStatus displayFinancialStatus currencyCode email
        totalPriceSet { shopMoney { amount } } totalRefundedSet { shopMoney { amount } }
        customer { displayName } customerJourneySummary { lastVisit { utmParameters { source content } } firstVisit { utmParameters { source content } } } shippingAddress { countryCodeV2 } fulfillments(first: 1) { trackingInfo(first: 1) { number company } }
        lineItems(first: 50) { nodes { title quantity originalUnitPriceSet { shopMoney { amount } } product { id } } } } } }`,
      { after, q: since ? `updated_at:>='${since}'` : null }, true);
    out.push(...data.orders.nodes);
    if (!data.orders.pageInfo.hasNextPage) return { orders: out, complete: true, lastUpdated: null };
    after = data.orders.pageInfo.endCursor;
  }
  return { orders: out, complete: false, lastUpdated: (out.at(-1)?.updatedAt as string) ?? null };
}

/** Shared by "Sync orders" and the webhook. Never moves an order backwards or overwrites supplier details. */
export async function upsertOrder(ctx: Pick<Ctx, "sys">, storeId: string | null, o: any, products: Product[]) {
  const money = (s: any) => Number(s?.shopMoney?.amount ?? 0);
  const items: LineItem[] = o.lineItems.nodes.map((l: any) => ({ title: l.title, quantity: l.quantity, unit_price: money(l.originalUnitPriceSet), product_id: products.find((p) => p.external_id && p.external_id === l.product?.id)?.id ?? null }));
  const mapped = items.map((i) => products.find((p) => p.id === i.product_id));
  const total = money(o.totalPriceSet), refunded = money(o.totalRefundedSet), track = o.fulfillments?.[0]?.trackingInfo?.[0];
  const [old] = await ctx.sys.list("orders", { eq: { external_id: o.id }, limit: 1 });
  const status: Order["status"] | null = o.cancelledAt ? "cancelled" : refunded > 0 && refunded >= total ? "refunded" : o.displayFulfillmentStatus === "FULFILLED" && old?.status !== "delivered" ? "shipped" : null;
  const visit = [o.customerJourneySummary?.lastVisit, o.customerJourneySummary?.firstVisit].map((x) => x?.utmParameters?.content).find((c) => typeof c === "string" && /^dg[a-z0-9]{8}$/.test(c));
  const facts: Partial<Order> = {
    ...(visit ? { ad_code: visit } : {}),
    total, refunded_total: refunded, currency: o.currencyCode, line_items: items, quantity: Math.max(1, items.reduce((a, i) => a + i.quantity, 0)),
    ...(status ? { status } : {}), ...(track?.number ? { tracking_number: track.number, carrier: track.company ?? null } : {}),
  };
  if (old) return void (await ctx.sys.update("orders", old.id, facts));
  try { await ctx.sys.insert("orders", {
    status: "new", ...facts, external_id: o.id, store_id: storeId, order_number: o.name, customer_name: o.customer?.displayName ?? null, customer_email: o.email ?? null,
    shipping_country: o.shippingAddress?.countryCodeV2 ?? null, placed_at: o.createdAt, source: "shopify", product_id: items[0]?.product_id ?? null,
    supplier_id: mapped[0]?.supplier_id ?? null, exception: mapped.some((p) => !p) ? "A product in this order isn't linked to your catalogue" : null,
    cost_total: mapped.every(Boolean) ? items.reduce((a, i, k) => a + i.quantity * (Number(mapped[k]!.unit_cost) + Number(mapped[k]!.shipping_cost)), 0) : null,
  }); }
  // Two messages about one new order at the same moment: the other one saved it, so this one only adds the newest facts.
  catch (e) { if (!(e instanceof AppError && e.code === "duplicate")) throw e; const [o2] = await ctx.sys.list("orders", { eq: { external_id: o.id }, limit: 1 }); if (o2) await ctx.sys.update("orders", o2.id, facts); }
}
export async function fetchOrder(ctx: Ctx, id: string) {
  const { data } = await gql(ctx, `query One($id: ID!) { order(id: $id) { id name createdAt cancelledAt displayFulfillmentStatus displayFinancialStatus currencyCode email
    totalPriceSet { shopMoney { amount } } totalRefundedSet { shopMoney { amount } } customer { displayName } customerJourneySummary { lastVisit { utmParameters { source content } } firstVisit { utmParameters { source content } } } shippingAddress { countryCodeV2 } fulfillments(first: 1) { trackingInfo(first: 1) { number company } }
    lineItems(first: 50) { nodes { title quantity originalUnitPriceSet { shopMoney { amount } } product { id } } } } }`, { id }, true);
  return data.order;
}

/** Shopify de-duplicates on the idempotency key, so repeating the same approval can't refund twice. */
export async function refund(ctx: Ctx, orderId: string, amount: number, note: string, key: string) {
  const { data } = await gql(ctx, `query Tx($id: ID!) { order(id: $id) { transactions(first: 20) { id kind status gateway amountSet { shopMoney { amount } } } } }`, { id: orderId }, true);
  const sale = data.order?.transactions?.find((t: any) => ["SALE", "CAPTURE"].includes(t.kind) && t.status === "SUCCESS" && Number(t.amountSet.shopMoney.amount) >= amount);
  if (!sale) throw new AppError("Shopify has no captured payment large enough for this refund. Refund it in Shopify instead.", 409, "no_payment");
  const r = await gql(ctx, `mutation Refund($input: RefundInput!) { refundCreate(input: $input) @idempotent(key: ${JSON.stringify(key)}) { refund { id totalRefundedSet { shopMoney { amount } } } userErrors { field message } } }`,
    { input: { orderId, note, transactions: [{ orderId, parentId: sale.id, kind: "REFUND", gateway: sale.gateway, amount: amount.toFixed(2) }] } }, true);
  check(r.data.refundCreate.userErrors);
  if (!r.data.refundCreate.refund?.id) throw new ExternalError("Shopify didn't confirm the refund.", true);
  return r.data.refundCreate.refund.id as string;
}
/** Gives the access back to Shopify, so the key is dead there too. */
export async function uninstall(ctx: Ctx) { const { data } = await gql(ctx, `mutation Leave { appUninstall { app { id } userErrors { field message } } }`, {}, false); check(data.appUninstall.userErrors); }
