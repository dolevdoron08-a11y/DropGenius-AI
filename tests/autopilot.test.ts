import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { advance, enqueue, release, settings } from "@/lib/autopilot/engine";
import { facts, syncCatalog, tick } from "@/lib/autopilot/jobs";
import { answer, guess } from "@/lib/autopilot/support";
import { decide, requestApproval } from "@/lib/approvals";
import type { Ctx } from "@/lib/context";
import { saveCredential } from "@/lib/integrations/credentials";
import { upsertOrder, fetchOrder } from "@/lib/integrations/shopify";
import type { AutopilotSettings, Order, Purchase } from "@/lib/types";
import { createWorld } from "./fakes.mjs";
import { makeCtx } from "./helpers";

const DAY = 864e5; let w: any, ctx: Ctx, prod: any;
const MIN = 60_000;
beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50, toFake: ["Date"] }); vi.spyOn(console, "error").mockImplementation(() => {});
  for (const [k, v] of Object.entries({ ENCRYPTION_KEY: randomBytes(32).toString("base64"), SHOPIFY_CLIENT_ID: "c", SHOPIFY_CLIENT_SECRET: "s", APP_URL: "https://app.example", RESEND_API_KEY: "re", EMAIL_FROM: "shop@example.com", NEXT_PUBLIC_SUPABASE_URL: "http://x", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k", SUPABASE_SECRET_KEY: "k" })) vi.stubEnv(k, v);
  w = createWorld(); vi.stubGlobal("fetch", async (u: any, i: any) => (await w.fetch(u, i)) ?? Promise.reject(new Error("unexpected " + u)));
  ctx = await makeCtx(true); const raw = ctx.sys.insert.bind(ctx.sys); ctx.sys.insert = ((t: any, r: any) => raw(t, { is_demo: false, ...r })) as any; // real accounts default to real rows
  const far = new Date(Date.now() + 90 * DAY).toISOString();
  await saveCredential(ctx, "shopify", { access_token: "a", refresh_token: "b" }, { account_ref: "x.myshopify.com", expires_at: far }); await saveCredential(ctx, "cj", { apiKey: "k", token: "t", openId: "777001" }, { expires_at: far });
  await ctx.sys.insert("stores", { platform: "shopify", name: "x", domain: "x.myshopify.com", status: "connected", scopes: "", last_synced_at: null, is_demo: false });
  prod = await ctx.sys.insert("products", { title: "Paw cup", price: 30, unit_cost: 5, shipping_cost: 3, external_id: "gid://shopify/Product/1", status: "published", is_demo: false });
  await link("V1", 0); await cfg({ enabled: true, enabled_at: new Date(Date.now() - 1000).toISOString(), mode: "live" });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const link = (vid: string, position: number, more = {}) => ctx.sys.insert("supplier_links", { product_id: prod.id, supplier_product_id: w.items[vid].pid, supplier_variant_id: vid, label: vid, position, is_demo: false, ...more });
const cfg = async (p: Partial<AutopilotSettings>) => ctx.sys.update("autopilot_settings", (await settings(ctx)).id, p);
const arrive = async (id: number, o = {}): Promise<Order> => { const s = w.addOrder(id, o); await upsertOrder(ctx, null, await fetchOrder(ctx, s.id), await ctx.sys.list("products")); const [mine] = await ctx.sys.list("orders", { eq: { external_id: s.id } }); await enqueue(ctx, mine); return (await ctx.sys.get("orders", mine.id))!; };
const later = (ms: number) => vi.setSystemTime(Date.now() + ms), get = async (o: Order) => (await ctx.sys.get("orders", o.id))!, buys = (o: Order): Promise<Purchase[]> => ctx.sys.list("supplier_orders", { eq: { order_id: o.id } });
const cj = (n = 0) => Object.values(w.cj)[n] as any, count = (n: string) => w.calls.filter((c: string) => c === n).length;

describe("one normal order, start to finish", () => {
  it("buys, pays once, waits for real shipment, tells the customer, and finishes on delivery", async () => {
    let o = await arrive(1); o = (await advance(ctx, o.id))!;
    expect([o.status, o.autopilot, o.cost_total]).toEqual(["supplier_ordered", "watching", 8]); expect(w.charges).toHaveLength(1); expect(w.wallet).toBe(992);
    expect(cj().sent).toMatchObject({ shippingCustomerName: "Maya Chen", shippingAddress: "1 Main St", shippingCity: "Austin", shippingZip: "78701", shippingCountryCode: "US", payType: 3, isSandbox: 0, products: [{ vid: "V1", quantity: 1 }] });
    // A label number alone is not a shipment
    cj().trackNumber = "TRK1"; later(7 * 36e5); o = (await advance(ctx, o.id))!; expect(o.status).toBe("supplier_ordered"); expect(w.orders[o.external_id!].fulfillments).toHaveLength(0);
    cj().orderStatus = "SHIPPED"; o = (await advance(ctx, o.id))!; expect([o.status, o.tracking_number]).toEqual(["shipped", "TRK1"]); expect(w.emails.filter((e: any) => e.kind === "shopify-shipped")).toHaveLength(1);
    cj().orderStatus = "DELIVERED"; o = (await advance(ctx, o.id))!; expect([o.status, o.autopilot]).toEqual(["delivered", "done"]); expect(w.orders[o.external_id!].events).toEqual(["DELIVERED"]); expect(w.emails.some((e: any) => e.subject === "Your order has arrived")).toBe(true);
    expect(w.charges).toHaveLength(1); const logs = (await ctx.sys.list("activity_logs")).map((l) => l.action); for (const a of ["ordered", "paid", "shipped", "done"]) expect(logs).toContain(`autopilot.${a}`);
  });
  it("runs from the regular check alone, with no message from Shopify", async () => { w.addOrder(5); await tick(ctx); const [o] = await ctx.sys.list("orders"); expect(o.status).toBe("supplier_ordered"); });
  it("never stores the customer's street address", async () => { const o = await arrive(1); await advance(ctx, o.id); const all = JSON.stringify([await ctx.sys.list("orders"), await buys(o), await ctx.sys.list("activity_logs"), await ctx.sys.list("alerts")]); expect(all).not.toContain("1 Main St"); });
});

describe("never twice", () => {
  it("20 runs at the same moment buy once", async () => { const o = await arrive(1); await Promise.all(Array.from({ length: 20 }, () => advance(ctx, o.id))); expect(w.charges).toHaveLength(1); expect(Object.keys(w.cj)).toHaveLength(1); });
  it("a lost answer to 'create' finds the same order", async () => { const o = await arrive(1); w.fail("/shopping/order/createOrderV2", "after", 3); await advance(ctx, o.id); later(3 * MIN); await advance(ctx, o.id); expect(Object.keys(w.cj)).toHaveLength(1); expect(w.charges).toHaveLength(1); });
  it("a lost answer to 'pay' that went through is never paid again", async () => { let o = await arrive(1); w.fail("/shopping/pay/payBalanceV2", "after"); o = (await advance(ctx, o.id))!; expect((await buys(o))[0].status).toBe("paying"); later(3 * MIN); o = (await advance(ctx, o.id))!; expect(o.status).toBe("supplier_ordered"); expect(w.charges).toHaveLength(1); expect(count("/shopping/pay/payBalanceV2")).toBe(1); });
  it("a lost 'pay' that never arrived is paid once, after checking", async () => { let o = await arrive(1); w.fail("/shopping/pay/payBalanceV2", "before"); await advance(ctx, o.id); later(3 * MIN); await advance(ctx, o.id); expect(w.charges).toHaveLength(0); later(12 * MIN); o = (await advance(ctx, o.id))!; expect(o.status).toBe("supplier_ordered"); expect(w.charges).toHaveLength(1); });
  it("a crash halfway through getting ready to pay picks up where it stopped", async () => { let o = await arrive(1); w.fail("/shopping/order/addCartConfirm", "after"); await advance(ctx, o.id); expect(w.charges).toHaveLength(0); later(3 * MIN); o = (await advance(ctx, o.id))!; expect(o.status).toBe("supplier_ordered"); expect(w.charges).toHaveLength(1); });
  it("a lost answer to 'mark as shipped' doesn't email the customer twice", async () => { let o = await arrive(1); await advance(ctx, o.id); Object.assign(cj(), { orderStatus: "SHIPPED", trackNumber: "T9" }); w.fail("AutopilotFulfill", "after"); await advance(ctx, o.id); later(3 * MIN); o = (await advance(ctx, o.id))!; expect(o.status).toBe("shipped"); expect(w.emails.filter((e: any) => e.kind === "shopify-shipped")).toHaveLength(1); });
  it("a person and the autopilot can't both buy", async () => { const o = await arrive(1); await expect(requestApproval(ctx, { action_type: "place_supplier_order", entity_id: o.id })).rejects.toThrow(/already looking after/); });
  it("doesn't buy an order that was already sent by hand", async () => { const o = await arrive(1); await ctx.sys.update("orders", o.id, { status: "shipped" }); await advance(ctx, o.id); expect(w.charges).toHaveLength(0); });
});

describe("asks instead of buying", () => {
  const stops = async (code: string, order = {}, rules: Partial<AutopilotSettings> = {}) => { await cfg(rules); const o = (await advance(ctx, (await arrive(1, order)).id))!; expect([o.autopilot, o.hold_code]).toEqual(["held", code]); expect(w.charges).toHaveLength(0); expect((await ctx.sys.list("alerts", { eq: { resolved_at: null } })).length).toBe(1); expect(w.emails.filter((e: any) => e.subject === "Your store needs you")).toHaveLength(1); return o; };
  it("possible fraud", async () => { await stops("suspicious", { risk: "INVESTIGATE" }); });
  it("a very big order", async () => { await stops("many", { qty: 9, total: 270 }); });
  it("over the limit for one order, then buys when told to", async () => { let o = await stops("over", {}, { max_order: 7 }); o = (await release(ctx, o.id, "allow"))!; expect(o.status).toBe("supplier_ordered"); expect(w.charges).toHaveLength(1); expect(await ctx.sys.list("alerts", { eq: { resolved_at: null } })).toHaveLength(0); });
  it("over the limit for one day", async () => { await cfg({ max_day: 10 }); await advance(ctx, (await arrive(1)).id); const o = (await advance(ctx, (await arrive(2)).id))!; expect(o.hold_code).toBe("over"); expect(w.charges).toHaveLength(1); });
  it("a sale that would lose money", async () => { await stops("loss", { total: 7 }); });
  it("a price that jumped at the last moment", async () => { w.cjMarkup = 6; await stops("price_up"); });
  it("a missing address", async () => { await stops("address", { address: null }); });
  it("an item nobody has matched", async () => { await stops("unlinked", { product: "gid://shopify/Product/404" }); });
  it("a product made in Shopify: remembers it, and buys once it's matched", async () => { let o = await stops("unlinked", { product: "gid://shopify/Product/404" }); const p = (await ctx.sys.list("products", { eq: { external_id: "gid://shopify/Product/404" } }))[0]; expect(p.source).toBe("shopify"); await ctx.sys.insert("supplier_links", { product_id: p.id, supplier_product_id: "PID1", supplier_variant_id: "V1", label: "Black", position: 0 }); o = (await release(ctx, o.id, "again"))!; expect(o.status).toBe("supplier_ordered"); });
  it("buys the exact size once it's matched", async () => { await link("V2", 0, { store_variant_id: "gid://shopify/ProductVariant/1" }); const o = (await advance(ctx, (await arrive(1, { variant: "XL" })).id))!; expect(o.status).toBe("supplier_ordered"); expect(cj().sent.products[0].vid).toBe("V2"); });
  it("a size or colour nobody has matched", async () => { await stops("option", { variant: "XL" }); });
  it("delivery that's too slow", async () => { await stops("slow", {}, { max_days: 2 }); });
  it("a refunded order", async () => { await stops("money_back", { refunded: 5 }); });
  it("a test order when real money is on", async () => { await stops("test_order", { test: true }); });
  it("another currency with no rate", async () => { await stops("rate", { currencyCode: "ILS", total: 110 }); });
  it("things that must be fixed can't be waved through", async () => { const o = await stops("address", { address: null }); await expect(release(ctx, o.id, "allow")).rejects.toThrow(/fixed first/); });
  it("waits for a payment that hasn't arrived, then buys", async () => { let o = await arrive(1, { displayFinancialStatus: "PENDING" }); o = (await advance(ctx, o.id))!; expect([o.autopilot, w.charges.length]).toEqual(["queued", 0]); w.orders[o.external_id!].displayFinancialStatus = "PAID"; o = (await advance(ctx, o.id))!; expect(o.status).toBe("supplier_ordered"); });
  it("an order from before it was switched on is left alone", async () => { const o = await arrive(1, { createdAt: new Date(Date.now() - DAY).toISOString() }); expect(o.autopilot).toBeNull(); await tick(ctx); expect(w.charges).toHaveLength(0); });
});

describe("handles problems", () => {
  it("uses the approved backup when the main item is sold out", async () => { await link("V2", 1); w.items.V1.stock.CN = 0; const o = (await advance(ctx, (await arrive(1)).id))!; expect(o.status).toBe("supplier_ordered"); expect(cj().sent.products[0].vid).toBe("V2"); });
  it("asks when it's sold out and there's no backup, then carries on when stock returns", async () => { w.items.V1.stock.CN = 0; let o = (await advance(ctx, (await arrive(1)).id))!; expect(o.hold_code).toBe("stock"); w.items.V1.stock.CN = 5; later(7 * 36e5); await tick(ctx); o = await get(o); expect(o.status).toBe("supplier_ordered"); });
  it("a supplier refusal buys nothing and gets one clean second try", async () => { let o = await arrive(1); w.fail("/shopping/order/createOrderV2", { code: 1603000, message: "Order not created" }, 1); o = (await advance(ctx, o.id))!; expect(o.hold_code).toBe("refused"); o = (await release(ctx, o.id, "again"))!; expect(o.status).toBe("supplier_ordered"); expect((await buys(o)).map((p) => p.status).sort()).toEqual(["failed", "paid"]); expect(w.charges).toHaveLength(1); });
  it("an empty wallet waits, and carries on when money is added", async () => { w.wallet = 2; let o = (await advance(ctx, (await arrive(1)).id))!; expect(o.hold_code).toBe("balance"); w.wallet = 100; later(31 * MIN); await tick(ctx); o = await get(o); expect(o.status).toBe("supplier_ordered"); expect(w.charges).toHaveLength(1); });
  it("retries when the supplier is down, then asks, then recovers", async () => { let o = await arrive(1); w.fail("/product/variant/queryByVid", 503, 18); for (let i = 0; i < 6; i++) { o = (await advance(ctx, o.id))!; } expect(o.hold_code).toBe("supplier_down"); o = (await advance(ctx, o.id))!; expect(o.status).toBe("supplier_ordered"); expect(o.exception).toBeNull(); }, 30_000);
  it("a customer who cancels just before payment isn't charged for", async () => { let o = await arrive(1); w.fail("/shopping/order/addCart", "before"); await advance(ctx, o.id); w.orders[o.external_id!].cancelledAt = w.now(); later(3 * MIN); o = (await advance(ctx, o.id))!; expect([o.status, o.autopilot]).toEqual(["cancelled", "done"]); expect(w.charges).toHaveLength(0); expect((await buys(o))[0].status).toBe("cancelled"); });
  it("tells the customer once when a parcel is late", async () => { let o = await arrive(1); await advance(ctx, o.id); later(6 * DAY); await advance(ctx, o.id); later(DAY); await advance(ctx, o.id); expect(w.emails.filter((e: any) => e.subject === "Your order is running late")).toHaveLength(1); expect((await ctx.sys.list("alerts", { eq: { kind: "late" } }))).toHaveLength(1); });
  it("a supplier that cancels after payment is caught", async () => { let o = await arrive(1); await advance(ctx, o.id); cj().orderStatus = "CANCELLED"; o = (await advance(ctx, o.id))!; expect([o.hold_code, o.status]).toEqual(["supplier_cancelled", "new"]); });
  it("copies stock to the shop and warns when it's low or gone", async () => { w.items.V1.stock.CN = 4; await syncCatalog(ctx, await settings(ctx)); expect(w.stockSet).toEqual([4]); expect((await ctx.sys.list("alerts")).map((a) => a.kind)).toEqual(["low_stock"]); w.items.V1.stock.CN = 0; await syncCatalog(ctx, await settings(ctx)); expect(w.stockSet).toEqual([4, 0]); expect((await ctx.sys.get("products", prod.id))!.inventory_qty).toBe(0); });
  it("follows a cost rise, and changes the shop price only when allowed", async () => { w.items.V1.price = 9; await syncCatalog(ctx, await settings(ctx)); expect((await ctx.sys.get("products", prod.id))!.unit_cost).toBe(9); expect(w.prices).toEqual([]); await cfg({ raise_prices: true }); w.items.V1.price = 11; await syncCatalog(ctx, await settings(ctx)); expect(w.prices).toHaveLength(1); expect(Number(w.prices[0])).toBeGreaterThan(30); expect(Number(w.prices[0])).toBeLessThanOrEqual(36); });
});

describe("stops when told", () => {
  it("emergency stop: nothing is bought until it's off", async () => { const o = await arrive(1); await ctx.sys.update("workspaces", ctx.workspace.id, { emergency_stop: true }); await advance(ctx, o.id); expect(Object.keys(w.cj)).toHaveLength(0); await ctx.sys.update("workspaces", ctx.workspace.id, { emergency_stop: false }); await advance(ctx, o.id); expect(w.charges).toHaveLength(1); });
  it("a stop pressed while an order is being prepared blocks the payment", async () => { const o = await arrive(1), f = w.fetch; w.fetch = async (u: any, i: any) => { const r = await f(u, i); if (String(u).includes("saveGenerateParentOrder")) await ctx.sys.update("workspaces", ctx.workspace.id, { emergency_stop: true }); return r; }; await advance(ctx, o.id); expect(w.charges).toHaveLength(0); expect((await buys(o))[0].status).toBe("created"); });
  it("switched off: buys nothing new, but still follows what was bought", async () => { const a = await arrive(1), b = await arrive(2); await advance(ctx, a.id); await cfg({ enabled: false }); await advance(ctx, b.id); expect(w.charges).toHaveLength(1); Object.assign(cj(), { orderStatus: "SHIPPED", trackNumber: "T1" }); later(7 * 36e5); await tick(ctx); expect([(await get(a)).status, (await get(b)).status, w.charges.length]).toEqual(["shipped", "new", 1]); });
  it("test mode goes through the real steps but moves no money and never says it shipped", async () => { await cfg({ mode: "test" }); const o = (await advance(ctx, (await arrive(1)).id))!; expect(cj().isSandbox).toBe(1); expect(w.charges).toHaveLength(0); expect(w.wallet).toBe(1000); expect([o.status, o.autopilot]).toEqual(["new", "manual"]); expect(w.orders[o.external_id!].fulfillments).toHaveLength(0); });
});

describe("customers and reports", () => {
  const ask = (body: string, email = "maya@example.com") => answer(ctx, { order: "1", email, body });
  it("sorts messages", () => { expect(["where is my stuff", "I want my money back", "please change my address", "do you sell hats"].map(guess)).toEqual(["where", "refund", "change", "other"]); });
  it("answers only with facts, and only the right person", async () => { const o = await arrive(1); expect(await ask("where is it?", "thief@example.com")).toMatch(/couldn't find/); expect(await ask("where is it?")).toMatch(/getting it ready/); await advance(ctx, o.id); expect(await ask("where is it?")).toMatch(/being packed/); });
  it("a refund request stops the purchase and waits for the owner", async () => { let o = await arrive(1); expect(await ask("I want a refund")).toMatch(/shop owner/); await advance(ctx, o.id); o = await get(o); expect(o.hold_code).toBe("asked_refund"); expect(w.charges).toHaveLength(0); const [a] = await ctx.sys.list("approvals"); expect([a.action_type, a.status, w.orders[o.external_id!].refunded]).toEqual(["issue_refund", "pending", 0]); await decide(ctx, a.id, "approve"); await tick(ctx); o = await get(o); expect([o.status, o.autopilot]).toEqual(["refunded", "done"]); expect(w.charges).toHaveLength(0); });
  it("gives small refunds by itself only if allowed, and only before buying", async () => { await cfg({ refund_max: 50 }); const o = await arrive(1); expect(await ask("cancel please")).toMatch(/sent your money back/); expect([(await get(o)).status, w.orders[o.external_id!].refunded]).toEqual(["refunded", 30]); await advance(ctx, o.id); expect(w.charges).toHaveLength(0); });
  it("never refunds by itself once the item is bought", async () => { await cfg({ refund_max: 50 }); const o = await arrive(1); await advance(ctx, o.id); expect(await ask("refund now")).toMatch(/shop owner/); expect(w.orders[o.external_id!].refunded).toBe(0); });
  it("counts the day correctly", async () => { await advance(ctx, (await arrive(1)).id); await advance(ctx, (await arrive(2, { risk: "CANCEL" })).id); const f = await facts(ctx, await settings(ctx)); expect(f).toMatchObject({ orders: 2, sales: 60, bought: 1, spent: 8, waiting: 1, kept: 20.83 }); });
});
