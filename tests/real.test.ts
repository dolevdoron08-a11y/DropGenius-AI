import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actions } from "@/lib/actions";
import { appChecks, ask, businessChecks } from "@/lib/checks";
import type { Ctx } from "@/lib/context";
import { economics } from "@/lib/economics";
import { saveCredential } from "@/lib/integrations/credentials";
import { countryCode, reasons, work } from "@/lib/research";
import { addItem, chooseQuote, discover, findOffers, writePage } from "@/lib/services";
import { trySupabase } from "@/lib/first";
import { env, isConfigured, isDemoMode, savedKeys } from "@/lib/env";
import { POST as setupPost } from "@/app/api/setup/route";
import { setupState } from "@/lib/setup";
import { createWorld } from "./fakes.mjs";
import { addProduct, json, makeCtx } from "./helpers";

let w: any, ctx: Ctx; const far = new Date(Date.now() + 90 * 864e5).toISOString(), on = (o: Record<string, string>) => { for (const [k, v] of Object.entries(o)) vi.stubEnv(k, v); };
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {}); on({ ENCRYPTION_KEY: randomBytes(32).toString("base64"), NEXT_PUBLIC_SUPABASE_URL: "https://db.example", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k", SUPABASE_SECRET_KEY: "k", APP_URL: "https://app.example", ANTHROPIC_API_KEY: "" });
  w = createWorld(); vi.stubGlobal("fetch", async (u: any, i: any) => (await w.fetch(u, i)) ?? Promise.reject(new Error("unexpected " + u))); ctx = await makeCtx(true);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const cj = () => saveCredential(ctx, "cj", { apiKey: "k", token: "t", openId: "1" }, { expires_at: far });
const two = () => { w.catalog = [{ id: "PID1", nameEn: "Paw cup", sellPrice: "5.00", bigImage: "https://cf.cjdropshipping.com/a.jpg", listedNum: 40 }, { id: "PID2", nameEn: "Paw washer", sellPrice: "6.00", bigImage: null, listedNum: 900 }]; };

describe("a real account never gets anything invented", () => {
  it("won't show sample products", async () => { await expect(discover(ctx, { niche: "pets", market: "US", count: 3 })).rejects.toThrow("only show you real products"); expect(await ctx.db.list("products")).toHaveLength(0); });
  it("won't write from a template, and doesn't count it", async () => { const p = await addProduct(ctx); await expect(writePage(ctx, p)).rejects.toThrow("the AI isn't switched on"); expect((await ctx.db.get("products", p.id))!.page).toBeFalsy(); expect(await ctx.db.list("usage_counters")).toHaveLength(0); });
  it("practice still works", async () => { const d = await makeCtx(); expect((await discover(d, { niche: "pets", market: "US", count: 2 })).products.every((p) => p.is_demo)).toBe(true); });
});

describe("product research", () => {
  it("uses the seller's price, sending cost, stock and country, and counts them into the profit", async () => {
    await cj(); two(); const r = await discover(ctx, { niche: "pets", market: "United States", count: 5 }); expect(r.products).toHaveLength(2); const a = r.products.find((p) => p.title === "Paw cup")!, b = r.products.find((p) => p.title === "Paw washer")!;
    expect(a).toMatchObject({ unit_cost: 5, shipping_cost: 3, ship_days_max: 12, source: "supplier_api", is_demo: false }); expect(economics(a).margin).toBeGreaterThanOrEqual(29.9); expect(a.evidence.points!.join(" ")).toContain("40 other shops"); expect(a.evidence.risks!.join(" ")).toContain("can't measure");
    expect(b.evidence.points!.join(" ")).toContain("9 are already stored in United States"); expect(b.evidence.risks!.join(" ")).toContain("many people may already sell it");
    expect(await ctx.db.list("supplier_quotes")).toHaveLength(2); expect((await discover(ctx, { niche: "pets", market: "US", count: 5 })).products).toHaveLength(0); // never the same thing twice
  });
  it("skips what's sold out or gone", async () => { await cj(); two(); w.items.V1.stock = {}; delete w.items.V2; expect((await discover(ctx, { niche: "pets", market: "US", count: 5 })).products).toHaveLength(0); });
  it("says so when there is no sending price, instead of calling it free", async () => { await cj(); const [p] = (await discover(ctx, { niche: "pets", market: "Worldwide", count: 1 })).products; expect(p.evidence.risks!.join(" ")).toContain("real cost is higher"); expect((await ctx.db.list("supplier_quotes"))[0].shipping_known).toBe(false); });
  it("keeps going, and says what's missing, when the seller stops answering halfway", async () => { await cj(); two(); w.fail("/product/variant/query", { code: 1600500, message: "System error" }, 1); const r = await discover(ctx, { niche: "pets", market: "US", count: 2 }); expect(r.products).toHaveLength(2); expect(r.note).toContain("no sending cost yet"); });
  it("changes dollars into the shop's money, and stops when it doesn't know the rate", async () => {
    await cj(); ctx.workspace.currency = "EUR"; await expect(discover(ctx, { niche: "pets", market: "Germany", count: 1 })).rejects.toThrow("how much one dollar is"); const { settings } = await import("@/lib/autopilot/engine"); await ctx.sys.update("autopilot_settings", (await settings(ctx)).id, { usd_rate: 0.9 });
    expect((await discover(ctx, { niche: "pets", market: "Germany", count: 1 })).products[0]).toMatchObject({ unit_cost: 4.5, shipping_cost: 2.7 });
  });
  it("counts with the dearest kind, so profit is never overstated", async () => { await cj(); w.items.V3 = { pid: "PID1", price: 9, label: "Large", stock: { CN: 5 } }; const [p] = (await discover(ctx, { niche: "pets", market: "US", count: 1 })).products; expect(p.unit_cost).toBe(9); expect(p.evidence.risks!.join(" ")).toContain("2 kinds"); });
  it("never picks a similar item by itself; a person's choice also changes what gets bought", async () => {
    await cj(); two(); const [p] = (await discover(ctx, { niche: "pets", market: "US", count: 1 })).products, r = await findOffers(ctx, p); expect(r.added).toBe(1); const all = await ctx.db.list("supplier_quotes", { eq: { product_id: p.id } }), other = all.find((q) => q.label)!; expect(other.external_ref).toBe("PID2");
    await (actions["guide.pick"] as any).run(ctx, { product_id: p.id }); expect((await ctx.db.get("products", p.id))!.unit_cost).toBe(5);
    await ctx.sys.insert("supplier_links", { product_id: p.id, supplier_product_id: "PID1", supplier_variant_id: "V1", label: "Black", position: 0, is_demo: false }); await expect(chooseQuote({ ...ctx, role: "member" }, p, other)).rejects.toThrow("Only the owner");
    await chooseQuote(ctx, p, other); expect(await ctx.sys.list("supplier_links")).toHaveLength(0); const now = await ctx.db.list("supplier_quotes", { eq: { product_id: p.id } }); expect(now.find((q) => q.external_ref === "PID2")!.label).toBeNull(); expect(now.find((q) => q.external_ref === "PID1")!.label).toBe("What you sold before");
  });
  it("knows countries by name, and doesn't guess", () => { expect(["United States", "usa", "UK", "Germany", "de", "The Netherlands"].map(countryCode)).toEqual(["US", "US", "GB", "DE", "DE", "NL"]); expect(["Europe", "Worldwide", "EU", "", null].map(countryCode)).toEqual([null, null, null, null, null]); });
  it("calls slow, scarce and crowded things risks", () => { const h = { external_ref: "1", title: "x", unit_cost: 5, image: null, url: "", listed: 5000 }, d = { vid: "1", label: "", versions: 1, unit_cost: 5, stock: 8, near: 0, from: "CN", ship: { price: 2, days: 30, name: "Slow" } }, r = reasons(work(h, d, 1), h, d, { market: "US", cash: (n) => `$${n}` }); expect(r.good).toHaveLength(1); expect(r.bad.join(" ")).toMatch(/30 days.*8 in stock.*5,000 other shops/); });
});

describe("the product catalogue", () => {
  const run = (n: string, i: object) => (actions as any)[n].run(ctx, (actions as any)[n].input.parse(i)), many = (n: number) => { w.catalog = Array.from({ length: n }, (_, i) => ({ id: `P${i}`, nameEn: `Thing ${i}`, sellPrice: "2.10 -- 4.80", bigImage: "https://cf.cjdropshipping.com/a.jpg", listedNum: i })); };
  it("needs the seller first", async () => { await expect(run("catalog.browse", {})).rejects.toThrow("Connect your seller"); await expect(run("catalog.add", { item: "PID1" })).rejects.toThrow("Connect your seller"); });
  it("shows real pages, and the dearest price of a range", async () => { await cj(); many(25); const a = await run("catalog.browse", { q: "thing" }), b = await run("catalog.browse", { q: "thing", page: 2 }); expect(a.items).toHaveLength(20); expect(a.more).toBe(true); expect(a.items[0].unit_cost).toBe(4.8); expect(b.items).toHaveLength(5); expect(b.more).toBe(false); });
  it("adds by number or link with photos, the seller's words, stock and sending cost, and never twice", async () => {
    await cj(); two(); const r = await run("catalog.add", { item: "https://cjdropshipping.com/product/paw-cup-p-PID1.html" }), p = r.product; expect(p).toMatchObject({ title: "Paw cup", niche: "Paw cleaners", unit_cost: 5, shipping_cost: 3, is_demo: false, source: "supplier_api" }); expect(p.image_urls).toEqual(["https://cf.cjdropshipping.com/a.jpg", "https://cf.cjdropshipping.com/b.jpg"]);
    expect(p.evidence.about).toBe("Soft & silicone.\nHolds 300 ml."); expect((await run("catalog.add", { item: "PID1" })).already).toBe(true); expect(await ctx.db.list("products")).toHaveLength(1); expect((await run("catalog.browse", {})).items.find((x: any) => x.external_ref === "PID1").mine).toBe(true);
  });
  it("won't add what is gone, sold out or not a CJ link", async () => { await cj(); two(); await expect(addItem(ctx, "NOPE")).rejects.toThrow("doesn't sell this any more"); w.items.V1.stock = {}; await expect(addItem(ctx, "PID1")).rejects.toThrow("sold out"); await expect(run("catalog.add", { item: "https://example.com/x" })).rejects.toThrow("can't read that link"); expect(await ctx.db.list("products")).toHaveLength(0); });
  it("waits its turn when the seller says too fast", async () => { await cj(); w.fail("/product/listV2", { code: 1600200, message: "Too Many Requests" }, 1); expect((await run("catalog.browse", {})).items).toHaveLength(1); });
  it("finds new things on later pages when the first are already added", async () => { await cj(); many(12); for (let i = 0; i < 12; i++) w.items[`X${i}`] = { pid: `P${i}`, price: 3, label: "One", stock: { CN: 500 } }; const a = await discover(ctx, { niche: "thing", market: "US", count: 3 }), b = await discover(ctx, { niche: "thing", market: "US", count: 3 }), c = await discover(ctx, { niche: "thing", market: "US", count: 3 }); expect(new Set([...a.products, ...b.products, ...c.products].map((p) => p.title)).size).toBe(9); });
});
describe("the five steps", () => {
  it("counts only what is really done", () => { const f = { store: true, seller: true, limits: true, on: true, clock: true }; expect(setupState(f).next).toBeNull(); expect(setupState({ ...f, clock: false }).next).toBe("run"); expect(setupState({ ...f, seller: false }).next).toBe("seller"); expect(setupState({ store: false, seller: false, limits: false, on: false, clock: false }).next).toBe("store"); });
});

describe("checking the setup asks the real services", () => {
  const web = (routes: Record<string, () => Response>) => { const seen: { url: string; method: string }[] = []; vi.stubGlobal("fetch", async (u: any, i: any = {}) => { const url = String(u?.url ?? u); seen.push({ url, method: i.method ?? "GET" }); const hit = Object.entries(routes).find(([k]) => url.includes(k)); if (!hit && url.includes("db.example")) return json({ message: "no" }, 401); if (!hit) throw new TypeError("network"); return hit[1](); }); return seen; }, get = async (id: string) => (await appChecks()).find((c) => c.id === id)!;
  const keys = { ANTHROPIC_API_KEY: "a", RESEND_API_KEY: "r", EMAIL_FROM: "Shop <hi@shop.example>", ELEVENLABS_API_KEY: "e", REPLICATE_API_TOKEN: "t", REPLICATE_CLIP_MODEL: "maker/moves", META_APP_ID: "1", META_APP_SECRET: "2", TIKTOK_CLIENT_KEY: "1", TIKTOK_CLIENT_SECRET: "2", GOOGLE_CLIENT_ID: "1", GOOGLE_CLIENT_SECRET: "2", STRIPE_SECRET_KEY: "s", STRIPE_WEBHOOK_SECRET: "s", STRIPE_PRICE_GROWTH: "price_1", STRIPE_PRICE_SCALE: "price_2", CRON_SECRET: "c" };
  const good = { "/v1/models/claude": () => json({ id: "m" }), "/v1/messages": () => json({ content: [] }), "resend.com": () => json({ data: [{ name: "shop.example", status: "verified" }] }), "/v1/voices": () => json({ voice_id: "x" }), "replicate.com": () => json({}), "graph.facebook": () => json({ id: "1" }), "tiktokapis": () => json({ access_token: "x" }), "googleapis": () => json({ error: "invalid_grant" }, 400), "stripe.com": () => json({ active: true, livemode: true, recurring: { interval: "month" } }), "app.example/api/health": () => json({ ok: true, app: "dropgenius" }), "/auth/v1/settings": () => json({ external: { email: true }, mailer_autoconfirm: false }) };
  it("nothing set up: nothing is asked, and nothing is called working", async () => { const seen = web({}), all = await appChecks(), off = all.filter((c) => c.state === "off").map((c) => c.id); expect(off).toEqual(["clock", "gemini", "claude", "shopify", "email", "voice", "clips", "meta", "tiktok", "youtube", "stripe"]); expect(seen.every((s) => /db\.example|app\.example/.test(s.url))).toBe(true); expect(all.filter((c) => c.state === "works" && c.id !== "videos")).toHaveLength(0); });
  it("everything right: works, without buying, sending or posting anything", async () => { on(keys); const seen = web(good), all = await appChecks(); for (const id of ["claude", "email", "voice", "clips", "meta", "tiktok", "youtube", "stripe", "address", "signin"]) expect(all.find((c) => c.id === id)!.state, id).toBe("works"); expect(seen.filter((s) => s.method !== "GET" && !/v1\/messages|oauth2?\/token|googleapis\.com\/token|db\.example/.test(s.url))).toEqual([]); });
  it.each([["claude", "/v1/models/claude", 401], ["email", "resend.com", 403], ["voice", "/v1/voices", 401], ["clips", "replicate.com", 401], ["meta", "graph.facebook", 400], ["tiktok", "tiktokapis", 401], ["stripe", "stripe.com", 401], ["signin", "/auth/v1/settings", 401]] as const)("%s: a wrong key is a problem, with the name of the key", async (id, route, status) => { on(keys); web({ [route]: () => json({}, status), ...Object.fromEntries(Object.entries(good).filter(([k]) => k !== route)) }); const c = await get(id); expect(c.state).toBe("problem"); expect(c.say).toContain("didn't accept the key"); expect(c.fix).toMatch(/[A-Z_]{8,}/); });
  it("tells wrong Google keys from right ones", async () => { on(keys); web({ googleapis: () => json({ error: "invalid_client" }, 401) }); expect((await get("youtube")).state).toBe("problem"); });
  it("notices an empty Claude balance, an unready email domain, test payments and the wrong address", async () => {
    on(keys); web({ ...good, "/v1/messages": () => json({ error: { message: "Your credit balance is too low" } }, 400), "resend.com": () => json({ data: [{ name: "shop.example", status: "pending" }] }), "stripe.com": () => json({ active: true, livemode: false, recurring: { interval: "month" } }), "app.example/api/health": () => json({ hello: 1 }) }); const all = await appChecks(), of = (id: string) => all.find((c) => c.id === id)!;
    expect(of("claude").say).toContain("no credit left"); expect(of("email").state).toBe("problem"); expect(of("stripe")).toMatchObject({ state: "part" }); expect(of("address").state).toBe("problem");
  });
  it("a send-only email key isn't called wrong, but isn't called finished either", async () => { on(keys); web({ ...good, "resend.com": () => json({ name: "restricted_api_key" }, 401) }); expect((await get("email")).state).toBe("part"); });
  it("a service that's down isn't blamed on the key", async () => { on(keys); web({}); const c = await get("claude"); expect(c.state).toBe("problem"); expect(c.say).toContain("couldn't reach"); expect(await ask("https://nowhere.example")).toEqual({ status: 0, body: null }); });
  it("no key or secret ever appears in the answers", async () => { on({ ...keys, ANTHROPIC_API_KEY: "sk-secret-value-1", STRIPE_SECRET_KEY: "sk-secret-value-2", META_APP_SECRET: "sk-secret-value-3" }); web({}); expect(JSON.stringify(await appChecks())).not.toContain("sk-secret-value"); });
  it("the store and seller are asked too, with the wallet's real balance", async () => {
    on({ SHOPIFY_CLIENT_ID: "c", SHOPIFY_CLIENT_SECRET: "s" }); let all = await businessChecks(ctx); expect(all.map((c) => c.state)).toEqual(["off", "off", "off"]); await cj(); await saveCredential(ctx, "shopify", { access_token: "a", refresh_token: "b" }, { account_ref: "x.myshopify.com", expires_at: far }); await ctx.sys.insert("stores", { platform: "shopify", name: "x", domain: "x.myshopify.com", status: "connected", scopes: "", is_demo: false });
    all = await businessChecks(ctx); expect(all[0]).toMatchObject({ state: "works" }); expect(all[1].say).toContain("$1000.00"); w.wallet = 0; w.scope = "write_products"; all = await businessChecks(ctx); expect(all[0]).toMatchObject({ state: "problem" }); expect(all[1]).toMatchObject({ state: "part" });
  });
});

describe("there is no practice version any more", () => {
  it("missing keys never switch on pretend data; the app is just not set up", () => { on({ NEXT_PUBLIC_SUPABASE_URL: "", DROPGENIUS_TESTS: "", DEMO_MODE: "true" }); expect(isConfigured()).toBe(false); expect(isDemoMode()).toBe(false); });
  it("an app with a database can't be put in test mode, even on purpose", () => { on({ DROPGENIUS_TESTS: "practice" }); expect(isDemoMode()).toBe(false); });
  it("real accounts can't load samples or pretend orders", async () => { await expect((actions["sample.load"] as any).run(ctx, {})).rejects.toThrow("only keeps real"); const p = await addProduct(ctx, { is_demo: true }); ctx.workspace.guide = { product_id: p.id } as any; await expect((actions["guide.practice_orders"] as any).run(ctx, {})).rejects.toThrow("no pretend orders"); });
  it("a name typed with other capitals still counts, and the exact one wins", () => { on({ SUPABASE_SECRET_KEY: "", Supabase_secret_key: " typed " }); expect(env.supabaseSecret).toBe("typed"); expect(isConfigured()).toBe(true); on({ SUPABASE_SECRET_KEY: "exact" }); expect(env.supabaseSecret).toBe("exact"); });
  it("keys saved in the app work, and the server's own settings win", () => { savedKeys().values = { ANTHROPIC_API_KEY: "saved", RESEND_API_KEY: "saved" }; on({ RESEND_API_KEY: "server" }); expect(env.anthropicKey).toBe("saved"); expect(env.resendKey).toBe("server"); savedKeys().values = {}; });
});
describe("the first setup", () => {
  const web = (f: (u: string, k: string) => Response | null) => vi.stubGlobal("fetch", async (u: any, i: any) => { const r = f(String(u), i.headers.apikey); if (!r) throw new TypeError("x"); return r; });
  it("knows a wrong key, an empty database and an old one", async () => { web(() => json({}, 401)); expect((await trySupabase("https://a.supabase.co", "p", "s")).say).toContain("secret key"); web((u) => json([], u.includes("/rest/") ? 404 : 200)); expect(await trySupabase("https://a.supabase.co", "p", "s")).toMatchObject({ ok: false, sql: true }); web((u) => json([], u.includes("app_keys") ? 404 : 200)); expect((await trySupabase("https://a.supabase.co", "p", "s")).say).toContain("newest part"); web(() => json([])); expect((await trySupabase("https://a.supabase.co", "p", "s")).ok).toBe(true); });
  it("can't be used online or once there's a database", async () => { const req = () => new Request("http://localhost/api/setup", { method: "POST", headers: { origin: "http://localhost", host: "localhost" }, body: "{}" }); expect((await setupPost(req())).status).toBe(403); on({ NEXT_PUBLIC_SUPABASE_URL: "", NODE_ENV: "production" }); expect((await setupPost(req())).status).toBe(403); });
});
