import "server-only";
import type { SupplierPort, SupplierState } from "../autopilot/ports";
import type { Ctx } from "../context";
import { env } from "../env";
import { AppError, ExternalError } from "../errors";
import { callExternal } from "../http";
import { round2 } from "../economics";
import { readCredential, saveCredential } from "./credentials";

/** CJdropshipping API 2.0. Reference: https://developers.cjdropshipping.com/en/api/api2/api/shopping.html */
export const CJ = "https://developers.cjdropshipping.com/api2.0/v1";
export interface CjSecret { apiKey: string; token: string; openId?: string }
/** The supplier said no, with a reason. Nothing was charged. */
export class SupplierRefused extends ExternalError { constructor(message: string, public reason: "refused" | "balance" | "expired" | "gone" = "refused") { super(message, false); } }

export async function cjLogin(apiKey: string) {
  const r = await callExternal("CJdropshipping", `${CJ}/authentication/getAccessToken`, { method: "POST", safeToRepeat: true, readErrors: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey }) });
  if (!r?.data?.accessToken) throw new AppError(`CJdropshipping didn't accept that API key${r?.message ? `: ${r.message}` : "."}`, 422, "bad_key");
  const secret: CjSecret = { apiKey, token: String(r.data.accessToken), openId: r.data.openId != null ? String(r.data.openId) : undefined };
  return { secret, expires_at: r.data.accessTokenExpiryDate ? new Date(r.data.accessTokenExpiryDate).toISOString() : new Date(Date.now() + 14 * 864e5).toISOString() };
}
export async function cjToken(ctx: Pick<Ctx, "sys" | "workspace">) {
  const c = await readCredential<CjSecret>(ctx, "cj"); if (!c) throw new AppError("Connect CJdropshipping in Settings first.", 409, "supplier_not_connected");
  if (c.expires_at && Date.parse(c.expires_at) > Date.now() + 864e5) return c.secret.token;
  const f = await cjLogin(c.secret.apiKey); await saveCredential(ctx, "cj", f.secret, { expires_at: f.expires_at }); return f.secret.token;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Returns the whole reply. CJ puts its real answer in `code`, so an HTTP 200 can still be a refusal. */
async function call(ctx: Ctx, path: string, o: { query?: Record<string, string>; body?: unknown; method?: string; repeat: boolean; slow?: boolean }) {
  const token = await cjToken(ctx), url = `${CJ}${path}${o.query ? `?${new URLSearchParams(o.query)}` : ""}`;
  for (let i = 0; ; i++) {
    const r = await callExternal("CJdropshipping", url, { method: o.method ?? (o.body ? "POST" : "GET"), safeToRepeat: o.repeat, timeoutMs: o.slow ? 60_000 : 25_000, readErrors: true, headers: { "CJ-Access-Token": token, "Content-Type": "application/json" }, ...(o.body ? { body: JSON.stringify(o.body) } : {}) });
    if (r?.code === 1600200 && i < 4) { await wait(1100); continue; } // over the per-second limit: CJ did nothing
    if (!r || typeof r.code !== "number") throw new ExternalError("CJdropshipping sent an answer I couldn't read.", !o.repeat);
    return r;
  }
}
const say = (r: any) => String(r.message ?? "no reason given").slice(0, 200);
const need = (r: any) => { if (r.code !== 200) throw new ExternalError(`CJdropshipping refused the request: ${say(r)}`); return r.data; };
const reasons = (d: any) => { const list = [...(d?.interceptOrders ?? []), d ?? {}].flatMap((x: any) => x.interceptOrderReasons ?? x.reasons ?? x.interceptReasons ?? []).map((x: any) => x.message).filter(Boolean); return list.length ? list.join("; ").slice(0, 300) : null; };

const STATE: Record<string, SupplierState> = { CREATED: "unpaid", IN_CART: "unpaid", UNPAID: "unpaid", UNSHIPPED: "paid", PENDING: "paid", PROCESSING: "paid", SHIPPED: "shipped", DELIVERED: "delivered", CANCELLED: "cancelled", TRASH: "cancelled" };
/** Looks an order up by our own number, because CJ's number can change. */
async function detail(ctx: Ctx, key: string) {
  const r = await call(ctx, "/shopping/order/getOrderDetail", { query: { orderId: key }, repeat: true }); const d = need(r);
  if (!d) return null; const state = STATE[String(d.orderStatus).toUpperCase()]; if (!state) throw new ExternalError(`CJdropshipping reported a status I don't know: ${d.orderStatus}.`);
  return { ...d, state } as any;
}
const days = (v: unknown) => { const n = String(v ?? "").match(/\d+/g)?.map(Number); return n?.length ? Math.max(...n) : null; };

export const cjSupplier: SupplierPort = {
  id: "cj", name: "CJdropshipping",
  async variants(ctx, pid) { return (need(await call(ctx, "/product/variant/query", { query: { pid }, repeat: true })) ?? []).map((v: any) => ({ vid: String(v.vid), label: String(v.variantKey || v.variantNameEn || v.variantSku), price: Number(v.variantSellPrice) })); },
  async item(ctx, vid) {
    const r = await call(ctx, "/product/variant/queryByVid", { query: { vid, features: "enable_inventory" }, repeat: true });
    if ([1602001, 1602002].includes(r.code)) return null; const v = need(r); if (!v || !(Number(v.variantSellPrice) > 0)) return null;
    const stock: Record<string, number> = {}; for (const s of v.inventories ?? []) if (s.countryCode) stock[s.countryCode] = (stock[s.countryCode] ?? 0) + Number(s.totalInventory ?? 0);
    return { price: Number(v.variantSellPrice), stock };
  },
  async freight(ctx, from, to, products) {
    const d = need(await call(ctx, "/logistic/freightCalculate", { body: { startCountryCode: from, endCountryCode: to.country_code, zip: to.zip || undefined, products }, repeat: true })) ?? [];
    return d.map((f: any) => ({ name: String(f.logisticName), price: round2(Number(f.totalPostageFee ?? NaN) > 0 ? Number(f.totalPostageFee) : Number(f.logisticPrice) + Number(f.taxesFee ?? 0) + Number(f.clearanceOperationFee ?? 0)), days: days(f.logisticAging) })).filter((f: any) => f.price >= 0);
  },
  /** CJ treats orderNumber as an idempotency key: sending it again returns the order that already exists. */
  async create(ctx, p, to, items) {
    const r = await call(ctx, "/shopping/order/createOrderV2", { repeat: true, slow: true, body: {
      orderNumber: p.request_key, payType: 3, isSandbox: p.test ? 1 : 0, fromCountryCode: p.from_country, logisticName: p.shipping_method,
      shippingCustomerName: to.name.slice(0, 50), shippingAddress: to.address1.slice(0, 500), shippingAddress2: [to.address2, to.company].filter(Boolean).join(", ").slice(0, 500), shippingCity: to.city.slice(0, 50), shippingProvince: to.province || to.city, shippingZip: to.zip, shippingCountry: to.country, shippingCountryCode: to.country_code, shippingPhone: to.phone,
      products: items.map((i) => ({ vid: i.vid, quantity: i.quantity, storeLineItemId: i.line_id })),
    } });
    if (r.code !== 200 || !r.data?.orderId) throw new SupplierRefused(`CJdropshipping didn't accept the order: ${reasons(r.data) ?? say(r)}`);
    if (r.data.logisticsMiss) throw new SupplierRefused("CJdropshipping couldn't use that delivery method.");
    return { external_id: String(r.data.orderId) };
  },
  async prepare(ctx, p) {
    let d = await detail(ctx, p.request_key); if (!d) throw new ExternalError("CJdropshipping can't find the order yet.");
    if (d.state === "cancelled") throw new SupplierRefused("CJdropshipping cancelled the order.", "gone");
    if (d.state !== "unpaid") return { paid: true };
    // Belt and braces: a test purchase must be a CJ sandbox order, and a real one must not be.
    if (d.isSandbox !== undefined && d.isSandbox !== null && !!Number(d.isSandbox) !== p.test) throw new SupplierRefused("The order's test setting doesn't match, so I didn't pay.");
    let shipment = p.shipment_id;
    if (d.orderStatus !== "UNPAID") {
      if (d.orderStatus === "CREATED") { const c = await call(ctx, "/shopping/order/addCart", { body: { cjOrderIdList: [String(d.orderId)] }, repeat: false, slow: true }); if (c.code !== 200 || c.data?.interceptOrders?.length) throw new SupplierRefused(`CJdropshipping stopped the order: ${reasons(c.data) ?? say(c)}`); }
      const c = await call(ctx, "/shopping/order/addCartConfirm", { body: { cjOrderIdList: [String(d.orderId)] }, repeat: false, slow: true });
      if (c.code !== 200 || Number(c.data?.result) !== 0 || !c.data?.shipmentsId) throw new SupplierRefused(`CJdropshipping stopped the order: ${reasons(c.data) ?? say(c)}`);
      shipment = String(c.data.shipmentsId);
    }
    shipment ??= d.cjOrderId ? String(d.cjOrderId) : null; if (!shipment) throw new SupplierRefused("CJdropshipping didn't say how to pay for this order.");
    const g = await call(ctx, "/shopping/order/saveGenerateParentOrder", { body: { shipmentOrderId: shipment }, repeat: false, slow: true });
    if (g.code !== 200 || !g.data?.payId) { if ([5, 9].includes(Number(g.data?.result))) throw new ExternalError("CJdropshipping is still getting the payment ready."); throw new SupplierRefused(`CJdropshipping stopped the order: ${reasons(g.data) ?? say(g)}`); }
    return { paid: false, shipment_id: shipment, pay_id: String(g.data.payId), amount: round2(Number(g.data.orderMoney)) };
  },
  /** Never repeated blindly. Anything that isn't a clear yes or a clear no is reported as unknown, and the engine looks before it acts. */
  async pay(ctx, p) {
    const r = await call(ctx, "/shopping/pay/payBalanceV2", { body: { shipmentOrderId: p.shipment_id, payId: p.pay_id }, repeat: false, slow: true });
    if (r.code === 200) return;
    if (r.code === 1604000) throw new SupplierRefused("Your CJdropshipping balance is too low.", "balance");
    if (r.code === 1603100) throw new SupplierRefused("The payment request ran out of time.", "expired");
    if (r.code === 1604001) throw new SupplierRefused("CJdropshipping has blocked paying from your balance. Pay for this order on their website.");
    throw new ExternalError(`CJdropshipping gave an unclear answer about the payment: ${say(r)}`, true);
  },
  async status(ctx, p) { const d = await detail(ctx, p.request_key); return d ? { state: d.state, number: d.trackNumber || null, carrier: d.trackingProvider || d.logisticName || null, url: typeof d.trackingUrl === "string" && d.trackingUrl.startsWith("https://") ? d.trackingUrl : null } : { state: "missing", number: null, carrier: null, url: null }; },
  async balance(ctx) { return Number(need(await call(ctx, "/shopping/pay/getBalance", { repeat: true }))?.amount ?? 0); },
  async discard(ctx, p) { const d = await detail(ctx, p.request_key); if (d && ["CREATED", "IN_CART"].includes(d.orderStatus)) await call(ctx, "/shopping/order/deleteOrder", { method: "DELETE", query: { orderId: String(d.orderId) }, repeat: true }); },
};

/** Asks CJ to tell us when an order or parcel changes. CJ never resends a missed message, so the regular check still runs. */
export async function registerCjWebhook(ctx: Ctx) {
  if (!env.appUrl.startsWith("https://")) return false;
  const topic = { type: "ENABLE", callbackUrls: [`${env.appUrl}/api/webhooks/cj/${ctx.workspace.id}`] };
  need(await call(ctx, "/webhook/set", { body: { product: topic, stock: topic, order: topic, logistics: topic }, repeat: true })); return true;
}
