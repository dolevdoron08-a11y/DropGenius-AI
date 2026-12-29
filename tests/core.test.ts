import { beforeAll, describe, expect, it } from "vitest";
import { demoPlan } from "@/lib/ai/templates";
import { hashPayload, hmac, open, readState, seal, signState } from "@/lib/crypto";
import { economics, opportunityScore, priceForMargin } from "@/lib/economics";
import { cjPrice } from "@/lib/integrations/suppliers";
import { productHtml, shopDomain, validCallback, validWebhook } from "@/lib/integrations/shopify";
import { validSignature } from "@/lib/integrations/stripe";
import { computeMetrics } from "@/lib/metrics";

beforeAll(() => { process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64"); process.env.SHOPIFY_CLIENT_SECRET = "shh"; process.env.STRIPE_WEBHOOK_SECRET = "whsec"; });
const c = { price: 100, unit_cost: 20, shipping_cost: 10, fee_percent: 3, fee_fixed: 0.5, ad_cost: 25 };

describe("economics", () => {
  it("works out profit, margin and break-even", () => { const e = economics(c); expect(e.fees).toBe(3.5); expect(e.profit).toBe(41.5); expect(e.margin).toBeCloseTo(41.5); expect(e.breakEvenRoas).toBeCloseTo(100 / 66.5); });
  it("has no break-even when each sale loses money before ads", () => expect(economics({ ...c, price: 20 }).breakEvenRoas).toBeNull());
  it("suggests a price that really reaches the margin", () => { for (const m of [10, 30, 50, 70]) for (const u of [0.5, 7.13, 88]) { const p = priceForMargin({ ...c, unit_cost: u }, m)!; const got = economics({ ...c, unit_cost: u, price: p }).margin; expect(got).toBeGreaterThanOrEqual(m - 0.05); expect(got).toBeLessThan(m + 8); expect(Math.round((p % 1) * 100)).toBe(99); } });
  it("refuses an impossible margin", () => expect(priceForMargin(c, 98)).toBeNull());
  it("scores between 0 and 100 and gives nothing for missing data", () => { expect(opportunityScore({ ...c, price: 0, unit_cost: 0, ship_days_max: null, competitors: [], quotes: 0 }).total).toBe(0); expect(opportunityScore({ ...c, ad_cost: 0, ship_days_max: 5, competitors: [{ price: 200 }], quotes: 9 }).total).toBe(100); });
});
describe("crypto", () => {
  it("round-trips and is bound to its workspace", () => { const s = seal({ t: "abc" }, "ws1"); expect(open(s, "ws1")).toEqual({ t: "abc" }); expect(() => open(s, "ws2")).toThrow(); expect(s).not.toContain("abc"); });
  it("hashes payloads regardless of key order", () => { expect(hashPayload({ a: 1, b: { c: 2, d: 3 } })).toBe(hashPayload({ b: { d: 3, c: 2 }, a: 1 })); expect(hashPayload({ a: 1 })).not.toBe(hashPayload({ a: 2 })); });
  it("rejects a changed OAuth state", () => { const s = signState({ user: "1" }); expect(readState(s)?.user).toBe("1"); expect(readState("x" + s)).toBeNull(); expect(readState("nonsense")).toBeNull(); });
});
describe("signatures", () => {
  it("checks Shopify callbacks", () => { const q = new URLSearchParams({ shop: "a.myshopify.com", code: "1", timestamp: "2" }); q.set("hmac", hmac("shh", "code=1&shop=a.myshopify.com&timestamp=2")); expect(validCallback(q)).toBe(true); q.set("code", "9"); expect(validCallback(q)).toBe(false); });
  it("checks Shopify webhooks", () => { const b = Buffer.from("{}"); expect(validWebhook(b, hmac("shh", b, "base64"))).toBe(true); expect(validWebhook(b, "bad")).toBe(false); expect(validWebhook(b, null)).toBe(false); });
  it("checks Stripe webhooks and their age", () => { const t = Math.floor(Date.now() / 1000), h = `t=${t},v1=${hmac("whsec", `${t}.{}`)}`; expect(validSignature("{}", h)).toBe(true); expect(validSignature("{ }", h)).toBe(false); expect(validSignature("{}", h, Date.now() + 6e5)).toBe(false); expect(validSignature("{}", null)).toBe(false); });
  it("only accepts real shop addresses", () => { expect(shopDomain("https://My-Shop.myshopify.com/admin")).toBe("my-shop.myshopify.com"); expect(shopDomain("my-shop")).toBe("my-shop.myshopify.com"); for (const bad of ["a.myshopify.com.evil.com", "evil.com", "a@b.myshopify.com", ""]) expect(() => shopDomain(bad)).toThrow(); });
});
describe("parsing", () => {
  it("uses the dearer end of a supplier price range", () => { expect(cjPrice("2.10 -- 4.80")).toBe(4.8); expect(cjPrice(3)).toBe(3); expect(cjPrice("n/a")).toBe(0); });
  it("escapes product text sent to a store", () => expect(productHtml({ description: "<script>x</script>", page: null })).toBe("<p>&lt;script&gt;x&lt;/script&gt;</p>"));
  it("plans the example request from the brief", () => { const p = demoPlan("Find 10 profitable pet products for the US market, compare suppliers, create product pages and prepare three advertising videos.", "Canada"); expect(p.steps.map((s) => [s.kind, s.count])).toEqual([["find_products", 10], ["compare_suppliers", null], ["create_product_pages", 10], ["create_video_ads", 3]]); expect(p.steps[0]).toMatchObject({ niche: "pets", market: "United States" }); });
  it("says when it doesn't understand", () => expect(demoPlan("hello there", "US").steps).toHaveLength(0));
  it("doesn't publish or launch unless asked", () => expect(demoPlan("write product pages and draft a campaign", "US").steps.map((s) => s.kind)).toEqual(["create_product_pages", "draft_campaign"]));
});
describe("metrics", () => {
  const o = (d: number, x = {}) => ({ id: String(d), total: 50, refunded_total: 0, cost_total: 20, status: "new", exception: null, line_items: [], quantity: 1, product_id: null, placed_at: new Date(Date.now() - d * 864e5).toISOString(), ...x }) as any;
  it("counts net revenue in the right window", () => { const m = computeMetrics([o(0), o(29), o(30), o(1, { refunded_total: 10 }), o(2, { status: "cancelled" }), o(3, { cost_total: null })], [], []); expect(m.revenue).toBe(190); expect(m.orders).toBe(4); expect(m.previousRevenue).toBe(50); expect(m.grossProfit).toBe(80); expect(m.uncosted).toBe(1); expect(m.series.reduce((a, s) => a + s.value, 0)).toBe(190); });
});
