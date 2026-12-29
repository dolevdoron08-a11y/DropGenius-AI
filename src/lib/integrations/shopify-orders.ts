import "server-only";
import type { Ctx } from "../context";
import { env } from "../env";
import { ExternalError } from "../errors";
import type { StoreOrder, StorePort } from "../autopilot/ports";
import { check, gql, setVariantPrices } from "./shopify";

/** Every query and mutation here is checked against Shopify's published schema by scripts/check-shopify.mjs. */
export const Q = {
  order: `query AutopilotOrder($id: ID!) { order(id: $id) {
    id name createdAt cancelledAt test displayFinancialStatus displayFulfillmentStatus currencyCode email phone
    totalPriceSet { shopMoney { amount } } totalRefundedSet { shopMoney { amount } } risk { recommendation }
    shippingAddress { name firstName lastName company address1 address2 city province provinceCode zip country countryCodeV2 phone }
    lineItems(first: 100) { pageInfo { hasNextPage } nodes { id title sku unfulfilledQuantity requiresShipping isGiftCard product { id } variant { id title } } }
    fulfillments(first: 20) { id status deliveredAt trackingInfo(first: 5) { number } } } }`,
  fulfillmentOrders: `query AutopilotFulfillmentOrders($id: ID!) { order(id: $id) {
    fulfillments(first: 20) { id status trackingInfo(first: 5) { number } }
    fulfillmentOrders(first: 20) { nodes { id status supportedActions { action } lineItems(first: 100) { nodes { id remainingQuantity } } } } } }`,
  fulfill: `mutation AutopilotFulfill($fulfillment: FulfillmentInput!) { fulfillmentCreate(fulfillment: $fulfillment) { fulfillment { id status } userErrors { field message } } }`,
  event: `mutation AutopilotDelivered($event: FulfillmentEventInput!) { fulfillmentEventCreate(fulfillmentEvent: $event) { fulfillmentEvent { id status } userErrors { field message } } }`,
  variants: `query AutopilotVariants($id: ID!) { product(id: $id) { variants(first: 100) { nodes { id title price inventoryItem { id tracked inventoryLevels(first: 1) { nodes { location { id } } } } } } } }`,
  track: `mutation AutopilotTrack($id: ID!, $input: InventoryItemInput!) { inventoryItemUpdate(id: $id, input: $input) { inventoryItem { id } userErrors { field message } } }`,
  stock: (key: string) => `mutation AutopilotStock($input: InventorySetQuantitiesInput!) { inventorySetQuantities(input: $input) @idempotent(key: ${JSON.stringify(key)}) { inventoryAdjustmentGroup { id } userErrors { field message } } }`,
  hooks: `query AutopilotHooks { webhookSubscriptions(first: 100) { nodes { topic uri } } }`,
  hook: `mutation AutopilotHook($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) { webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id } userErrors { field message } } }`,
};
const num = (s: any) => Number(s?.shopMoney?.amount ?? 0);

export const shopifyStore: StorePort = {
  /** Read fresh every time. The delivery address is passed straight to the supplier and never stored here. */
  async read(ctx, id) {
    const { data } = await gql(ctx, Q.order, { id }, true), o = data.order; if (!o) return null;
    const a = o.shippingAddress;
    return {
      id: o.id, name: o.name, placed_at: o.createdAt, cancelled: !!o.cancelledAt, test: !!o.test, money: o.displayFinancialStatus, risk: o.risk?.recommendation ?? null, currency: o.currencyCode, total: num(o.totalPriceSet), refunded: num(o.totalRefundedSet), email: o.email ?? null, incomplete: !!o.lineItems.pageInfo.hasNextPage,
      address: a ? { name: a.name || [a.firstName, a.lastName].filter(Boolean).join(" "), company: a.company ?? "", address1: a.address1 ?? "", address2: a.address2 ?? "", city: a.city ?? "", province: a.province ?? a.provinceCode ?? "", zip: a.zip ?? "", country: a.country ?? "", country_code: a.countryCodeV2 ?? "", phone: a.phone ?? o.phone ?? "" } : null,
      lines: o.lineItems.nodes.map((l: any) => ({ id: l.id, title: l.title, quantity: l.unfulfilledQuantity, ships: l.requiresShipping && !l.isGiftCard, product: l.product?.id ?? null, variant: l.variant?.id ?? null, variant_title: l.variant?.title && l.variant.title !== "Default Title" ? l.variant.title : null })),
    } satisfies StoreOrder;
  },
  /** Marks the order shipped, which also makes Shopify email the tracking number. If that number is already on the order, nothing is sent twice. */
  async ship(ctx, id, t) {
    const { data } = await gql(ctx, Q.fulfillmentOrders, { id }, true), o = data.order; if (!o) throw new ExternalError("Shopify can't find that order any more.");
    const mine = o.fulfillments.find((f: any) => f.status !== "CANCELLED" && f.trackingInfo.some((x: any) => x.number === t.number)); if (mine) return mine.id;
    const open = o.fulfillmentOrders.nodes.filter((f: any) => f.supportedActions.some((x: any) => x.action === "CREATE_FULFILLMENT") && f.lineItems.nodes.some((l: any) => l.remainingQuantity > 0));
    if (!open.length) throw new ExternalError("Shopify has nothing left to mark as shipped on this order.");
    const r = await gql(ctx, Q.fulfill, { fulfillment: { lineItemsByFulfillmentOrder: open.map((f: any) => ({ fulfillmentOrderId: f.id })), trackingInfo: { number: t.number, ...(t.carrier ? { company: t.carrier } : {}), ...(t.url ? { url: t.url } : {}) }, notifyCustomer: t.tell } }, false);
    check(r.data.fulfillmentCreate.userErrors); if (!r.data.fulfillmentCreate.fulfillment?.id) throw new ExternalError("Shopify didn't confirm the shipment.", true);
    return r.data.fulfillmentCreate.fulfillment.id;
  },
  async delivered(ctx, fulfillment) { const { data } = await gql(ctx, Q.event, { event: { fulfillmentId: fulfillment, status: "DELIVERED" } }, false); check(data.fulfillmentEventCreate.userErrors); },
  async setStock(ctx, product, stock, key) {
    const { data } = await gql(ctx, Q.variants, { id: product }, true); const quantities: any[] = [];
    for (const v of data.product?.variants.nodes ?? []) {
      const qty = stock(v.id), loc = v.inventoryItem.inventoryLevels.nodes[0]?.location.id; if (qty === null || !loc) continue;
      if (!v.inventoryItem.tracked) { const t = await gql(ctx, Q.track, { id: v.inventoryItem.id, input: { tracked: true } }, true); check(t.data.inventoryItemUpdate.userErrors); }
      quantities.push({ inventoryItemId: v.inventoryItem.id, locationId: loc, quantity: qty, changeFromQuantity: null });
    }
    if (!quantities.length) return 0;
    const r = await gql(ctx, Q.stock(key), { input: { name: "available", reason: "correction", quantities } }, true); check(r.data.inventorySetQuantities.userErrors); return quantities.length;
  },
  async setPrice(ctx, product, price) {
    await setVariantPrices(ctx, product, price);
  },
};

export const TOPICS = ["ORDERS_CREATE", "ORDERS_UPDATED", "ORDERS_PAID", "ORDERS_CANCELLED", "PRODUCTS_CREATE", "PRODUCTS_UPDATE", "PRODUCTS_DELETE", "INVENTORY_LEVELS_UPDATE", "SHOP_UPDATE", "APP_SCOPES_UPDATE", "APP_UNINSTALLED"];
/** Asks Shopify to tell us about changes straight away. Safe to run again: it only adds what's missing.
 *  Messages about orders need a yes to see buyers' details, which the owner gives in Shopify. Until then the others still work. */
export async function registerWebhooks(ctx: Ctx) {
  if (!env.appUrl.startsWith("https://")) return { on: 0, added: 0 };
  const uri = `${env.appUrl}/api/webhooks/shopify`, { data } = await gql(ctx, Q.hooks, {}, true), have = new Set(data.webhookSubscriptions.nodes.filter((h: any) => h.uri === uri).map((h: any) => h.topic)); let added = 0;
  let closed = 0;
  for (const topic of TOPICS) if (!have.has(topic)) {
    try { const r = await gql(ctx, Q.hook, { topic, sub: { uri, format: "JSON" } }, true); check(r.data.webhookSubscriptionCreate.userErrors); added++; }
    catch (e) { if (!/protected customer data/i.test((e as Error).message)) throw e; closed++; }
  }
  return { on: TOPICS.length - closed, added };
}
