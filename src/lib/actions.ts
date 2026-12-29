import "server-only";
import { z } from "zod";
import * as account from "./account";
import * as approvals from "./approvals";
import { assertNotStopped, isAdmin, log, requireAdmin, reserve, STORE_COOKIE, type Ctx } from "./context";
import { demoDb } from "./db/demo";
import { practiceOrders } from "./db/seed";
import { adminClient } from "./db/supabase";
import { cookies } from "next/headers";
import { billingConfigured, env, metaConfigured, shopifyConfigured, videoConfigured } from "./env";
import { priceForMargin } from "./economics";
import { AppError } from "./errors";
import { dropCredential, readCredential } from "./integrations/credentials";
import { campaignStats } from "./integrations/meta";
import * as shopify from "./integrations/shopify";
import * as sync from "./integrations/shopify-sync";
import { shopifyStore } from "./integrations/shopify-orders";
import { checkout, portal } from "./integrations/stripe";
import { appChecks, businessChecks } from "./checks";
import { isOperator } from "./operator";
import { switchCurrency } from "./fx";
import { manager, managerTick, needs } from "./manager/run";
import { KEY_FORMS } from "./keys";
import { forgetKeys, saveKeys } from "./vault";
import { adapters, connectedSupplier } from "./integrations/suppliers";
import { replicate } from "./integrations/video";
import * as svc from "./services";
import { portsFor } from "./autopilot/connect";
import { advance, enqueue, release, settings } from "./autopilot/engine";
import { tick } from "./autopilot/jobs";
import { ready } from "./autopilot/ready";
import { studioActions } from "./marketing/actions";
import { stopAds } from "./marketing/paid";
import * as tasks from "./tasks";
import { act, type Action } from "./act";
import { PLANS } from "./plans";
import type { Store, Table, Tables } from "./types";


const id = z.uuid(), text = (n: number) => z.string().trim().max(n), req = (n: number) => z.string().trim().min(1, "This field is required").max(n);
const money = z.coerce.number().min(0).max(1_000_000), days = z.coerce.number().int().min(0).max(365).nullable();
const spend = z.coerce.number().min(1).max(1_000_000);
const link = z.url({ protocol: /^https?$/ }).max(2000), image = z.url({ protocol: /^https$/ }).max(2000);
const inlinePhoto = z.string().max(300_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/);
const email = z.union([z.literal(""), z.email()]).transform((v) => v || null).nullable();
const need = async <T extends Table>(ctx: Ctx, t: T, i: string, what: string): Promise<Tables[T]> => { const r = await ctx.db.get(t, i); if (!r) throw new AppError(`That ${what} no longer exists.`, 404, "not_found"); return r; };
const changed = <T,>(r: T | null, what: string): T => { if (!r) throw new AppError(`That ${what} no longer exists.`, 404, "not_found"); return r; };

/** The item number inside a CJdropshipping web address, or the number itself. */
const itemRef = (u: string) => u.match(/-p-([A-Za-z0-9-]+)\.html/)?.[1] ?? u.match(/\bp-([A-Za-z0-9-]+)\.html/)?.[1] ?? (/^[A-Za-z0-9-]{4,60}$/.test(u) ? u : null);
const sim = (ctx: Ctx, p: { is_demo: boolean }) => ctx.demo || p.is_demo;
/** Without billing there is no plan to buy, so whoever runs this copy of the app isn't held back. */
export const storeLimit = (ctx: Ctx) => (billingConfigured() ? PLANS[ctx.plan].stores : PLANS.scale.stores);
const pickStore = async (ws: string) => { (await cookies()).set(STORE_COOKIE, ws, { httpOnly: true, sameSite: "lax", secure: env.appUrl.startsWith("https"), path: "/", maxAge: 31_536_000 }); };
const productFields = z.object({
  title: req(140), niche: text(60).nullable(), market: text(60).nullable(), description: text(10_000).nullable(), seo_title: text(70).nullable(), seo_description: text(320).nullable(),
  tags: z.array(req(40)).max(20), image_urls: z.array(z.union([image, inlinePhoto])).max(12), price: money, unit_cost: money, shipping_cost: money, fee_percent: z.coerce.number().min(0).max(50), fee_fixed: money, ad_cost: money,
  ship_days_min: days, ship_days_max: days, supplier_id: id.nullable(), inventory_qty: z.coerce.number().int().min(0).max(1e6).nullable(), reorder_point: z.coerce.number().int().min(0).max(1e6),
  competitors: z.array(z.object({ name: req(80), url: z.union([z.literal(""), link]), price: money, note: text(200).optional(), source: z.enum(["manual", "ai_estimate"]) })).max(20),
}).partial();
const supplierFields = z.object({ name: req(100), url: z.union([z.literal(""), link]).transform((v) => v || null).nullable(), country: text(60).nullable(), contact_email: email, notes: text(1000).nullable() });

export const actions = {
  // ---- Product Hunter
  "research.run": act({ rate: 5, input: z.object({ niche: text(60), market: req(60), count: z.coerce.number().int().min(1).max(20) }), async run(ctx, i) {
    const r = await svc.discover(ctx, i); await log(ctx, "research.run", `Product search${i.niche ? ` for ${i.niche}` : ""}: ${r.products.length} products`); return r;
  } }),
  "product.create": act({ input: productFields.required({ title: true }), async run(ctx, i) {
    await svc.assertRoom(ctx); const p = await ctx.db.insert("products", { ...i, source: "manual" }); await log(ctx, "product.created", `Added “${p.title}”`, { entity_table: "products", entity_id: p.id }); return p;
  } }),
  "product.update": act({ rate: 120, input: productFields.extend({ id }), async run(ctx, { id: pid, ...patch }) { if (!ctx.demo && patch.image_urls?.some((u) => u.startsWith("data:"))) throw new AppError("Upload the photo instead.", 422); return changed(await ctx.db.update("products", pid, patch), "product"); } }),
  "product.archive": act({ input: z.object({ id, archived: z.boolean() }), async run(ctx, i) {
    const p = await need(ctx, "products", i.id, "product");
    if (["published", "simulated"].includes(p.status) && i.archived) throw new AppError("This product is live. Unpublish it in your store before archiving it here.", 409);
    return ctx.db.update("products", i.id, { status: i.archived ? "archived" : p.page ? "ready" : "draft" });
  } }),
  "product.delete": act({ input: z.object({ id }), async run(ctx, i) {
    const p = await need(ctx, "products", i.id, "product"); await ctx.db.remove("products", i.id); await log(ctx, "product.deleted", `Deleted “${p.title}”`); return {};
  } }),
  "product.competitors": act({ rate: 5, input: z.object({ id }), run: async (ctx, i) => svc.findCompetitors(ctx, await need(ctx, "products", i.id, "product")) }),
  "supplier.save": act({ input: supplierFields.extend({ id: id.optional() }), async run(ctx, { id: sid, ...s }) { return sid ? changed(await ctx.db.update("suppliers", sid, s), "supplier") : ctx.db.insert("suppliers", s); } }),
  "supplier.delete": act({ input: z.object({ id }), async run(ctx, i) { await ctx.db.remove("suppliers", i.id); return {}; } }),
  "quote.add": act({ input: z.object({ product_id: id, supplier_id: id, unit_cost: money, shipping_cost: money, days_min: days, days_max: days, moq: z.coerce.number().int().min(1).max(1e6) }).refine((q) => q.days_min === null || q.days_max === null || q.days_min <= q.days_max, { message: "The fastest delivery can't be longer than the slowest", path: ["days_max"] }), run: (ctx, i) => ctx.db.insert("supplier_quotes", i) }),
  "quote.delete": act({ input: z.object({ id }), async run(ctx, i) { await ctx.db.remove("supplier_quotes", i.id); return {}; } }),
  "catalog.browse": act({ rate: 40, input: z.object({ q: text(80).default(""), show: z.enum(["best", "trending", "new"]).default("trending"), page: z.coerce.number().int().min(1).max(200).default(1) }), async run(ctx, i) { const s = await connectedSupplier(ctx); if (!s) throw new AppError("Connect your seller first.", 409, "supplier_not_connected"); const r = await s.browse(ctx, i), mine = new Set((await ctx.db.list("supplier_quotes", { eq: { source: "supplier_api", label: null }, limit: 1000 })).map((x) => x.external_ref)); return { more: r.more, items: r.items.map((x) => ({ ...x, mine: mine.has(x.external_ref) })) }; } }),
  "catalog.add": act({ rate: 20, input: z.object({ item: req(500) }), async run(ctx, i) { const ref = itemRef(i.item); if (!ref) throw new AppError("I can't read that link. Open the item on CJdropshipping and copy its web address.", 422, "need_link"); return svc.addItem(ctx, ref); } }),
  "quote.find": act({ rate: 6, input: z.object({ product_id: id }), async run(ctx, i) { return svc.findOffers(ctx, await need(ctx, "products", i.product_id, "product")); } }),
  "quote.use": act({ input: z.object({ id }), async run(ctx, i) { const q = await need(ctx, "supplier_quotes", i.id, "quote"); return svc.chooseQuote(ctx, await need(ctx, "products", q.product_id, "product"), q); } }),

  // ---- Content
  "ai.page": act({ rate: 15, input: z.object({ id }), run: async (ctx, i) => svc.writePage(ctx, await need(ctx, "products", i.id, "product")) }),
  "ai.video": act({ rate: 15, input: z.object({ product_id: id, notes: text(500).default(""), angle: z.coerce.number().int().min(0).max(3) }), run: async (ctx, i) => svc.writeVideo(ctx, await need(ctx, "products", i.product_id, "product"), i.angle, i.notes) }),
  "ai.social": act({ rate: 15, input: z.object({ product_id: id, count: z.coerce.number().int().min(1).max(12) }), run: async (ctx, i) => svc.writeSocial(ctx, await need(ctx, "products", i.product_id, "product"), i.count) }),
  "ai.campaign": act({ rate: 15, input: z.object({ product_id: id, daily_budget: z.coerce.number().min(1).max(10_000), days: z.coerce.number().int().min(1).max(90) }), run: async (ctx, i) => svc.writeCampaign(ctx, await need(ctx, "products", i.product_id, "product"), i.daily_budget, i.days) }),
  "ai.review": act({ rate: 6, input: z.object({}), run: (ctx) => svc.writeInsights(ctx) }),
  "asset.schedule": act({ input: z.object({ id, date: z.iso.date().nullable() }), async run(ctx, i) { return changed(await ctx.db.update("generated_assets", i.id, { scheduled_for: i.date }), "item"); } }),
  "asset.edit_post": act({ input: z.object({ id, text: req(3000) }), async run(ctx, i) { const a = await need(ctx, "generated_assets", i.id, "post"); if (a.kind !== "social_post") throw new AppError("Only posts can be edited here."); return ctx.db.update("generated_assets", i.id, { content: { ...a.content, text: i.text } }); } }),
  "asset.delete": act({ input: z.object({ id }), async run(ctx, i) { await ctx.db.remove("generated_assets", i.id); return {}; } }),
  "video.render": act({ rate: 5, input: z.object({ id }), async run(ctx, i) {
    await assertNotStopped(ctx);
    if (!videoConfigured()) throw new AppError("Video rendering isn't set up. Add REPLICATE_API_TOKEN and REPLICATE_VIDEO_MODEL on the server.", 409, "video_not_configured");
    const a = await need(ctx, "generated_assets", i.id, "video");
    if (a.kind !== "video") throw new AppError("Only videos can be rendered.");
    // Claim first, so a double click can't pay for two renders.
    const claimed = [null, "failed"].includes(a.external_status) && (await ctx.sys.update("generated_assets", a.id, { external_status: "starting", output_url: null }, { external_status: a.external_status }));
    if (!claimed) throw new AppError("This video is already rendering or finished.", 409, "busy");
    let refund: (() => Promise<unknown>) | null = null;
    try { refund = await reserve(ctx, "video"); const j = await replicate.start(a.content.render_prompt); await log(ctx, "video.started", `Started rendering “${a.title}”`, { entity_table: "generated_assets", entity_id: a.id }); return ctx.sys.update("generated_assets", a.id, { external_job_id: j.id, external_status: j.status, output_url: j.url }); }
    catch (e) { await refund?.(); await ctx.sys.update("generated_assets", a.id, { external_status: "failed" }); throw e; }
  } }),
  "video.check": act({ rate: 60, input: z.object({ id }), async run(ctx, i) {
    const a = await need(ctx, "generated_assets", i.id, "video"); if (!a.external_job_id || a.external_status !== "processing") return a;
    const j = await replicate.check(a.external_job_id); return ctx.sys.update("generated_assets", a.id, { external_status: j.status, output_url: j.url });
  } }),
  "campaign.update": act({ input: z.object({ id, name: req(100), audience: text(300).nullable(), daily_budget: z.coerce.number().min(1).max(10_000), days: z.coerce.number().int().min(1).max(90), headline: text(100), primary_text: text(1000) }), async run(ctx, { id: cid, headline, primary_text, ...rest }) {
    const c = await need(ctx, "campaigns", cid, "campaign"); if (c.status !== "draft") throw new AppError("This campaign has left draft. Change it in Ads Manager.", 409);
    return ctx.db.update("campaigns", cid, { ...rest, copy: { ...c.copy, headline, primary_text } }, { status: "draft" });
  } }),
  "campaign.delete": act({ input: z.object({ id }), async run(ctx, i) { const c = await need(ctx, "campaigns", i.id, "campaign"); if (c.auto) throw new AppError("Stop this paid ad instead. Its costs stay on record.", 409); if (c.status === "created_paused") throw new AppError("This campaign exists in Meta. Delete it in Ads Manager first.", 409); await ctx.db.remove("campaigns", i.id); return {}; } }),
  "campaign.sync": act({ rate: 10, input: z.object({ id }), async run(ctx, i) { const c = await need(ctx, "campaigns", i.id, "campaign"); if (!c.external_id) throw new AppError("This campaign isn't in Meta, so there are no results to fetch.", 409); return ctx.sys.update("campaigns", i.id, { ...(await campaignStats(ctx, c.external_id)), metrics_synced_at: new Date().toISOString() }); } }),

  // ---- Approvals
  "approval.request": act({ rate: 60, input: z.object({ action_type: z.enum(["publish_product", "launch_campaign", "place_supplier_order", "issue_refund", "send_customer_message"]), entity_id: id, amount: z.coerce.number().positive().max(1_000_000).optional(), reason: text(300).optional(), subject: text(200).optional(), body: text(5000).optional() }), run: (ctx, i) => approvals.requestApproval(ctx, i) }),
  "approval.decide": act({ admin: true, input: z.object({ id, decision: z.enum(["approve", "reject"]), note: text(300).default("") }), run: (ctx, i) => approvals.decide(ctx, i.id, i.decision, i.note) }),
  "approval.retry": act({ admin: true, rate: 10, input: z.object({ id }), run: (ctx, i) => approvals.execute(ctx, i.id) }),
  "approval.cancel": act({ input: z.object({ id }), async run(ctx, i) {
    const a = await need(ctx, "approvals", i.id, "request"); if (!isAdmin(ctx) && a.requested_by !== ctx.user.id) throw new AppError("You can only withdraw your own requests.", 403);
    const r = await ctx.sys.update("approvals", i.id, { status: "cancelled" }, { status: ["pending", "approved", "failed", "unknown"] }); if (!r) throw new AppError("This request can't be withdrawn any more.", 409);
    await log(ctx, "approval.cancelled", `Withdrew: ${r.title}`, { entity_table: "approvals", entity_id: r.id, is_demo: r.is_demo }); return r;
  } }),

  // ---- Assistant
  "task.plan": act({ rate: 12, input: z.object({ command: req(1000) }), run: (ctx, i) => tasks.plan(ctx, i.command) }),
  "task.run": act({ rate: 90, input: z.object({ id }), run: (ctx, i) => tasks.runNext(ctx, i.id) }),
  "task.cancel": act({ input: z.object({ id }), run: (ctx, i) => tasks.cancel(ctx, i.id) }),
  "task.retry": act({ rate: 10, input: z.object({ id }), run: (ctx, i) => tasks.retry(ctx, i.id) }),

  // ---- Simple step-by-step screens
  "guide.pick": act({ input: z.object({ product_id: id }), async run(ctx, i) {
    let p = await need(ctx, "products", i.product_id, "product");
    const quotes = (await ctx.db.list("supplier_quotes", { eq: { product_id: p.id } })).filter((q) => q.shipping_known && !q.label).sort((a, b) => svc.landed(a) - svc.landed(b));
    if (!p.supplier_id && quotes[0]) p = await svc.chooseQuote(ctx, p, quotes[0]);
    await ctx.sys.update("workspaces", ctx.workspace.id, { guide: { product_id: p.id } }); await log(ctx, "guide.picked", `Chose “${p.title}” to sell`, { entity_table: "products", entity_id: p.id }); return p;
  } }),
  "guide.money_ok": act({ input: z.object({}), async run(ctx) { const pid = ctx.workspace.guide?.product_id; if (!pid) throw new AppError("Pick something to sell first.", 409); await ctx.sys.update("workspaces", ctx.workspace.id, { guide: { product_id: pid, money_ok: pid } }); return {}; } }),
  "guide.launched": act({ input: z.object({}), async run(ctx) { const g = ctx.workspace.guide; if (!g?.product_id) throw new AppError("Pick something to sell first.", 409); await ctx.sys.update("workspaces", ctx.workspace.id, { guide: { ...g, launched: g.product_id } }); return {}; } }),
  "guide.fix_price": act({ input: z.object({ product_id: id }), async run(ctx, i) { const p = await need(ctx, "products", i.product_id, "product"), price = priceForMargin(p, 30); if (!price || !(Number(p.unit_cost) > 0)) throw new AppError("I need to know what it costs first.", 409); return ctx.db.update("products", p.id, { price }); } }),
  "guide.new_ad": act({ rate: 15, input: z.object({ product_id: id }), async run(ctx, i) {
    const p = await need(ctx, "products", i.product_id, "product"), old = await ctx.db.list("campaigns", { eq: { product_id: p.id, status: "draft" } });
    const open = await ctx.db.list("approvals", { eq: { action_type: "launch_campaign" }, in: { status: ["pending", "approved", "executing"] } });
    if (open.some((a) => old.some((c) => c.id === a.entity_id))) throw new AppError("This ad is waiting for your OK. Say yes or no first.", 409);
    const variant = old.length ? 1 + (old[0].copy.variant ?? 0) : 0, made = await svc.writeCampaign(ctx, p, old[0]?.daily_budget ?? 5, 7, variant);
    const c = await ctx.db.update("campaigns", made.id, { copy: { ...made.copy, variant } });
    for (const o of old) await ctx.db.remove("campaigns", o.id); return c;
  } }),
  "guide.budget": act({ input: z.object({ campaign_id: id, daily_budget: z.coerce.number().min(1).max(1000) }), async run(ctx, i) { const c = await ctx.db.update("campaigns", i.campaign_id, { daily_budget: i.daily_budget, days: 7 }, { status: "draft" }); if (!c) throw new AppError("This ad is already set up.", 409); return c; } }),
  "guide.practice_orders": act({ rate: 5, input: z.object({}), async run(ctx) {
    const p = ctx.workspace.guide?.product_id ? await ctx.db.get("products", ctx.workspace.guide.product_id) : null; if (!p) throw new AppError("Pick something to sell first.", 409);
    if (!ctx.demo) throw new AppError("There are no pretend orders here. Real ones come from your Shopify store.", 409);
    const n = (await ctx.db.list("orders", { limit: 1000 })).length; if (n > 60) throw new AppError("You have plenty of practice orders already.", 409);
    for (const o of practiceOrders(p, ctx.workspace.currency, 1001 + n)) await ctx.db.insert("orders", o); return {};
  } }),
// ---- Conversations with the assistant (its words and work go through /api/assistant)
  "chat.list": act({ rate: 60, input: z.object({}), async run(ctx) { return (await ctx.db.list("chats", { eq: { user_id: ctx.user.id }, order: "updated_at", limit: 60 })).map(({ id, title, updated_at }) => ({ id, title, updated_at })); } }),
  "chat.open": act({ rate: 60, input: z.object({ id }), async run(ctx, i) { const { messagesOf, openChat } = await import("./agent/run"), c = await openChat(ctx, i.id); return { id: c.id, title: c.title, messages: await messagesOf(ctx, c.id) }; } }),
  "chat.delete": act({ input: z.object({ id }), async run(ctx, i) { const { openChat } = await import("./agent/run"); await openChat(ctx, i.id); await ctx.sys.remove("chats", i.id); return {}; } }),
  // Records which button was pressed, so the assistant knows. The button itself runs its own action, with its own checks.
  "chat.answered": act({ input: z.object({ message_id: id, card: z.number().int().min(0).max(30), done: z.enum(["yes", "no", "failed"]), say: text(300).optional() }), async run(ctx, i) {
    const m = await ctx.db.get("chat_messages", i.message_id), c = m?.cards[i.card]; if (!m || m.user_id !== ctx.user.id || c?.type !== "confirm") throw new AppError("That question isn't here any more.", 404, "not_found");
    const cards = [...m.cards]; cards[i.card] = { ...c, done: i.done, say: i.say }; await ctx.sys.update("chat_messages", m.id, { cards }); return {};
  } }),

  // ---- Orders
  "order.create": act({ input: z.object({ order_number: req(40), customer_name: text(100).nullable(), customer_email: email, shipping_country: text(60).nullable(), product_id: id, quantity: z.coerce.number().int().min(1).max(1000), total: money }), async run(ctx, i) {
    const p = await need(ctx, "products", i.product_id, "product"), known = Number(p.unit_cost) > 0;
    const o = await ctx.db.insert("orders", { ...i, currency: ctx.workspace.currency, supplier_id: p.supplier_id, line_items: [{ title: p.title, quantity: i.quantity, unit_price: Math.round((i.total / i.quantity) * 100) / 100, product_id: p.id }], cost_total: known ? Math.round((Number(p.unit_cost) + Number(p.shipping_cost)) * i.quantity * 100) / 100 : null, source: "manual" });
    await log(ctx, "order.created", `Added order ${o.order_number}`, { entity_table: "orders", entity_id: o.id }); return o;
  } }),
  "order.map": act({ input: z.object({ id, supplier_id: id, cost_total: money }), async run(ctx, i) { const o = await need(ctx, "orders", i.id, "order"); if (o.status !== "new") throw new AppError("The supplier can't be changed after the order is approved.", 409); return ctx.db.update("orders", i.id, { supplier_id: i.supplier_id, cost_total: i.cost_total }, { status: "new" }); } }),
  "order.placed": act({ input: z.object({ id, supplier_order_ref: req(100) }), async run(ctx, i) {
    const o = await ctx.sys.update("orders", i.id, { status: "supplier_ordered", supplier_order_ref: i.supplier_order_ref }, { status: "supplier_approved" }); if (!o) throw new AppError("Approve the supplier order first.", 409, "not_approved");
    await log(ctx, "order.supplier_ordered", `Recorded supplier order ${i.supplier_order_ref} for ${o.order_number}`, { entity_table: "orders", entity_id: o.id }); return o;
  } }),
  "order.ship": act({ input: z.object({ id, tracking_number: req(100), carrier: req(60) }), async run(ctx, { id: oid, ...t }) { const o = await ctx.db.update("orders", oid, { ...t, status: "shipped" }, { status: ["supplier_ordered", "shipped"] }); if (!o) throw new AppError("Record the supplier order before adding tracking.", 409); return o; } }),
  "order.deliver": act({ input: z.object({ id }), async run(ctx, i) { const o = await ctx.db.update("orders", i.id, { status: "delivered" }, { status: "shipped" }); if (!o) throw new AppError("Only shipped orders can be marked delivered.", 409); return o; } }),
  "order.problem": act({ input: z.object({ id, exception: text(300).nullable() }), async run(ctx, i) {
    const o = changed(await ctx.db.update("orders", i.id, { exception: i.exception || null }), "order"); await log(ctx, "order.problem", i.exception ? `Flagged ${o.order_number}: ${i.exception}` : `Resolved the problem on ${o.order_number}`, { entity_table: "orders", entity_id: o.id }); return o;
  } }),
  "order.sync": act({ rate: 4, input: z.object({}), async run(ctx) {
    await assertNotStopped(ctx);
    const r = await sync.syncAll(ctx); return { count: r.orders, products: r.products, complete: r.finished };
  } }),

  // ---- Automatic orders. Everything that lets the app spend money needs the owner or an admin.
  "autopilot.limits": act({ admin: true, input: z.object({ max_order: spend, max_day: spend, max_month: spend }).refine((l) => l.max_order <= l.max_day && l.max_day <= l.max_month, { message: "One order can't be more than one day, and one day can't be more than one month", path: ["max_order"] }), async run(ctx, i) { const s = await settings(ctx), n = await ctx.sys.update("autopilot_settings", s.id, i); await log(ctx, "autopilot.limits", `Set spending to $${i.max_order} an order, $${i.max_day} a day, $${i.max_month} a month`); return n; } }),
  "autopilot.rules": act({ admin: true, input: z.object({ min_profit: z.coerce.number().min(0).max(10_000), max_days: z.coerce.number().int().min(1).max(90), max_units: z.coerce.number().int().min(1).max(1000), refund_max: money, usd_rate: z.coerce.number().min(0).max(1e6).transform((v) => v || null), report_hour: z.coerce.number().int().min(0).max(23), use_backups: z.boolean(), sync_stock: z.boolean(), raise_prices: z.boolean(), tell_customers: z.boolean(), answer_customers: z.boolean() }), async run(ctx, i) { const n = await ctx.sys.update("autopilot_settings", (await settings(ctx)).id, { ...i, usd_rate_auto: !i.usd_rate }); await log(ctx, "autopilot.rules", "Changed the rules for automatic orders", { metadata: i }); return n; } }),
  "autopilot.on": act({ admin: true, input: z.object({ mode: z.enum(["test", "live"]), agree: z.literal(true), time_zone: z.string().max(60).default("UTC") }), async run(ctx, i) {
    await assertNotStopped(ctx); const s = await settings(ctx), r = await ready(ctx, s), miss = r.steps.find((x) => !x.done); if (miss) throw new AppError(miss.fix, 409, "not_ready");
    let time_zone = "UTC"; try { new Intl.DateTimeFormat("en", { timeZone: i.time_zone }); time_zone = i.time_zone; } catch { /* unknown zone: keep UTC */ }
    // Turning it on, or moving from test to real, starts from now: older orders are never bought by surprise.
    const n = await ctx.sys.update("autopilot_settings", s.id, { enabled: true, mode: ctx.demo ? "test" : i.mode, enabled_by: ctx.user.id, enabled_at: s.enabled && s.mode === i.mode ? s.enabled_at : new Date().toISOString(), time_zone });
    await log(ctx, "autopilot.on", `Turned on automatic orders ${ctx.demo ? "(practice)" : i.mode === "live" ? "with real money" : "in test mode"}: up to $${s.max_order} an order, $${s.max_day} a day, $${s.max_month} a month`); return n;
  } }),
  "setup.check": act({ admin: true, rate: 6, input: z.object({}), async run(ctx) { if (ctx.demo) throw new AppError("There's nothing to check in practice.", 409); const op = await isOperator(ctx), [mine, app] = await Promise.all([businessChecks(ctx), op ? appChecks() : []]); return { mine, app }; } }),
  // ---- Full autopilot. Switching it on is the owner's standing permission, inside the limits chosen on the same screen.
  "manager.on": act({ admin: true, rate: 10, input: z.object({ agree: z.literal(true), kinds: z.array(z.string().trim().min(1).max(40)).max(12), products_target: z.coerce.number().int().min(1).max(50), per_week: z.coerce.number().int().min(1).max(20), max_price: z.coerce.number().min(5).max(10_000), min_profit: z.coerce.number().min(1).max(1000), ask_first: z.boolean(), orders: z.enum(["off", "test", "live"]), max_order: spend, max_day: spend, max_month: spend, marketing: z.boolean(), time_zone: z.string().max(60).default("UTC") }).refine((l) => l.max_order <= l.max_day && l.max_day <= l.max_month, { message: "One order can't be more than one day, and one day can't be more than one month", path: ["max_order"] }), async run(ctx, { agree: _a, max_order, max_day, max_month, time_zone, ...i }) {
    if (ctx.demo) throw new AppError("This needs a real store.", 409); await assertNotStopped(ctx); let zone = "UTC"; try { new Intl.DateTimeFormat("en", { timeZone: time_zone }); zone = time_zone; } catch { /* unknown zone: keep UTC */ }
    const s = await manager(ctx), a = await settings(ctx); await ctx.sys.update("autopilot_settings", a.id, { max_order, max_day, max_month, time_zone: zone, ...(i.orders === "off" ? { enabled: false } : a.enabled ? { mode: i.orders, ...(a.mode === i.orders ? {} : { enabled_at: new Date().toISOString() }) } : {}) });
    const n = await ctx.sys.update("manager_settings", s.id, { ...i, enabled: true, enabled_by: ctx.user.id, enabled_at: new Date().toISOString(), last_find_at: null, ...(s.enabled ? {} : { orders_started: null, marketing_started: null }) });
    if (a.enabled && i.orders === "off") await log(ctx, "autopilot.off", "Turned off automatic orders. I still follow what's already bought"); await log(ctx, "autopilot.limits", `Set spending to $${max_order} an order, $${max_day} a day, $${max_month} a month`); await log(ctx, "manager.on", `Turned on full autopilot: up to ${i.products_target} products, ${i.per_week} new a week, ${i.ask_first ? "after you've seen each one" : "without asking first"}. Orders: ${{ off: "off", test: "test only", live: "real money" }[i.orders]}`); return { ...n, needs: await needs(ctx) };
  } }),
  "manager.off": act({ input: z.object({}), async run(ctx) { const n = await ctx.sys.update("manager_settings", (await manager(ctx)).id, { enabled: false }); await log(ctx, "manager.off", "Turned off full autopilot. Orders and marketing keep their own switches"); return n; } }),
  "manager.run": act({ admin: true, rate: 6, input: z.object({}), async run(ctx) { await assertNotStopped(ctx); const s = await manager(ctx); if (!s.enabled) throw new AppError("Turn it on first.", 409, "off"); await ctx.sys.update("manager_settings", s.id, { last_find_at: null }); return { did: await managerTick(ctx, 100_000) }; } }),
  // Keys for outside services. Only the person who runs the app, only by name, and never sent back.
  "keys.save": act({ admin: true, rate: 20, input: z.object({ id: z.string().max(20), values: z.record(z.string().max(40), z.string().trim().max(400).regex(/^[^\r\n]*$/, "Paste it as one line")) }), async run(ctx, i) {
    const form = KEY_FORMS[i.id]; if (!form) throw new AppError("I don't know that service.", 422); if (!(await isOperator(ctx))) throw new AppError("Only the person who runs this app can change its keys.", 403, "forbidden");
    const values = Object.fromEntries(form.fields.map((f) => [f.name, i.values[f.name] ?? ""]).filter(([, v]) => v)); if (!Object.keys(values).length) throw new AppError("Paste the key first.", 422);
    if (i.id === "shopify" && (/^shpss_/i.test(values.SHOPIFY_CLIENT_ID ?? "") || (values.SHOPIFY_CLIENT_ID && values.SHOPIFY_CLIENT_ID === values.SHOPIFY_CLIENT_SECRET))) throw new AppError("Those two look mixed up. Paste the Client ID in the first box and the Client secret in the second.", 422, "keys_swapped");
    await saveKeys(values); await log(ctx, "keys.saved", `Saved the keys for ${form.site}`); return { check: (await appChecks(i.id))[0] };
  } }),
  "keys.forget": act({ admin: true, input: z.object({ id: z.string().max(20) }), async run(ctx, i) { const form = KEY_FORMS[i.id]; if (!form) throw new AppError("I don't know that service.", 422); if (!(await isOperator(ctx))) throw new AppError("Only the person who runs this app can change its keys.", 403, "forbidden"); await forgetKeys(form.fields.map((f) => f.name)); await log(ctx, "keys.forgotten", `Removed the keys for ${form.site}`); return { check: (await appChecks(i.id))[0] }; } }),
  "autopilot.off": act({ input: z.object({}), async run(ctx) { const n = await ctx.sys.update("autopilot_settings", (await settings(ctx)).id, { enabled: false }); await log(ctx, "autopilot.off", "Turned off automatic orders"); return n; } }),
  "autopilot.decide": act({ admin: true, input: z.object({ id, how: z.enum(["again", "allow", "mine"]) }), run: (ctx, i) => release(ctx, i.id, i.how) }),
  "autopilot.take": act({ admin: true, input: z.object({ id }), async run(ctx, i) { // "Buy this one for me", for an order from before, or one handled by hand
    const o = await need(ctx, "orders", i.id, "order"); if (!(await settings(ctx)).enabled) throw new AppError("Turn on automatic orders first.", 409, "off"); if (o.status !== "new" || !o.external_id || (o.is_demo && !ctx.demo)) throw new AppError("I can't buy this one for you.", 409);
    if (!(await ctx.sys.update("orders", o.id, { autopilot: "queued", next_run_at: new Date().toISOString(), tries: 0 }, { status: "new", autopilot: o.autopilot ?? null }))) throw new AppError("This order moved on. Look again.", 409); await log(ctx, "autopilot.take", `Asked for ${o.order_number} to be bought automatically`, { entity_table: "orders", entity_id: o.id }); return advance(ctx, o.id);
  } }),
  "autopilot.run": act({ rate: 6, input: z.object({}), async run(ctx) { await assertNotStopped(ctx); return tick(ctx, 100_000); } }),
  "alert.done": act({ input: z.object({ id }), async run(ctx, i) { const a = await ctx.sys.get("alerts", i.id); if (!a) throw new AppError("That's already gone.", 404); if (a.key.startsWith("order:")) throw new AppError("Sort out the order first.", 409); return ctx.sys.update("alerts", a.id, { resolved_at: new Date().toISOString() }); } }),
  "autopilot.practice": act({ rate: 10, input: z.object({}), async run(ctx) {
    if (!ctx.demo) throw new AppError("Practice only works in the demo.", 409); let p = ctx.workspace.guide?.product_id ? await ctx.db.get("products", ctx.workspace.guide.product_id) : null; if (!p) throw new AppError("Pick something to sell first.", 409);
    if (!(await settings(ctx)).enabled) throw new AppError("Turn on automatic orders first.", 409); if (!p.external_id) p = (await ctx.sys.update("products", p.id, { external_id: `practice-${p.id}` }))!;
    const n = (await ctx.db.list("orders", { limit: 1000 })).length; if (n > 60) throw new AppError("You have plenty of practice orders already.", 409);
    for (const [k, o] of practiceOrders(p, ctx.workspace.currency, 1001 + n).entries()) { const big = k === 2 && { quantity: 8, line_items: [{ ...o.line_items![0], quantity: 8 }], total: Math.round(Number(p.price) * 800) / 100 }; const made = await ctx.db.insert("orders", { ...o, ...(big || {}), cost_total: null, external_id: `practice-${n + k}-${Date.now()}` }); await enqueue(ctx, made); await advance(ctx, made.id); } return {};
  } }),
  "autopilot.skip_days": act({ rate: 30, input: z.object({}), async run(ctx) { // demo only: pretend some days went by
    if (!ctx.demo) throw new AppError("Practice only works in the demo.", 409); const back = (t: string | null) => t && new Date(Date.parse(t) - 5 * 864e5).toISOString();
    for (const p of await ctx.sys.list("supplier_orders")) await ctx.sys.update("supplier_orders", p.id, { paid_at: back(p.paid_at) });
    for (const o of await ctx.sys.list("orders", { eq: { autopilot: "watching" } })) { await ctx.sys.update("orders", o.id, { shipped_at: back(o.shipped_at), next_run_at: new Date().toISOString() }); await advance(ctx, o.id); } return {};
  } }),
  "link.options": act({ rate: 20, input: z.object({ product_id: id, url: text(500).default("") }), async run(ctx, i) {
    const p = await need(ctx, "products", i.product_id, "product"), { supplier } = portsFor(ctx), quotes = await ctx.db.list("supplier_quotes", { eq: { product_id: p.id } });
    const pid = ctx.demo ? p.id : i.url ? itemRef(i.url) : quotes.find((q) => q.source === "supplier_api" && q.external_ref && !q.label)?.external_ref ?? null;
    if (!pid) throw new AppError(i.url ? "I can't read that link. Open the item on CJdropshipping and copy its web address." : "Paste the link to this item on CJdropshipping.", 422, "need_link");
    const options = await supplier.variants(ctx, pid); if (!options.length) throw new AppError("I can't find that item at your seller.", 404, "not_found"); return { pid, options: options.slice(0, 100) };
  } }),
  "link.save": act({ admin: true, input: z.object({ product_id: id, pid: req(60), vid: req(60), backup: z.boolean().default(false), store_variant_id: z.string().regex(/^gid:\/\/shopify\/ProductVariant\/\d+$/).nullable().default(null) }), async run(ctx, i) {
    const p = await need(ctx, "products", i.product_id, "product"), { supplier } = portsFor(ctx), v = (await supplier.variants(ctx, i.pid)).find((x) => x.vid === i.vid); if (!v) throw new AppError("That choice isn't sold any more.", 409);
    const same = (await ctx.sys.list("supplier_links", { eq: { product_id: p.id } })).filter((l) => (l.store_variant_id ?? null) === i.store_variant_id), live = await supplier.item(ctx, i.vid);
    if (!i.backup) for (const l of same.filter((l) => l.position === 0)) await ctx.sys.remove("supplier_links", l.id);
    const l = await ctx.sys.insert("supplier_links", { product_id: p.id, store_variant_id: i.store_variant_id, provider: supplier.id, supplier_product_id: i.pid, supplier_variant_id: i.vid, label: v.label.slice(0, 200), position: i.backup ? Math.max(0, ...same.map((x) => x.position)) + 1 : 0, unit_cost: v.price, stock: live ? Object.values(live.stock).reduce((a, b) => a + b, 0) : null, checked_at: new Date().toISOString(), is_demo: p.is_demo });
    await log(ctx, "link.saved", `Chose what to buy for “${p.title}”${i.backup ? " as a backup" : ""}: ${l.label}`, { entity_table: "products", entity_id: p.id, is_demo: p.is_demo }); return l;
  } }),
  "link.remove": act({ admin: true, input: z.object({ id }), async run(ctx, i) { const l = await ctx.sys.get("supplier_links", i.id); if (l) { await ctx.sys.remove("supplier_links", l.id); await log(ctx, "link.removed", `Stopped buying ${l.label}`, { entity_table: "products", entity_id: l.product_id }); } return {}; } }),

  // ---- Video ads, posting and paid ads
  ...studioActions,

  // ---- Workspace and connections
  "workspace.update": act({ admin: true, input: z.object({ name: req(80), currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter code such as USD"), target_market: req(60) }), run: (ctx, i) => ctx.sys.update("workspaces", ctx.workspace.id, i) }),
  "workspace.stop": act({ rate: 60, input: z.object({ on: z.boolean(), reason: text(200).default("") }), async run(ctx, i) {
    if (!i.on) requireAdmin(ctx); // anyone can stop; only an admin can restart
    const w = await ctx.sys.update("workspaces", ctx.workspace.id, { emergency_stop: i.on, emergency_reason: i.on ? i.reason || null : null, emergency_at: i.on ? new Date().toISOString() : null });
    await log(ctx, i.on ? "emergency.on" : "emergency.off", i.on ? "Turned on the emergency stop" : "Turned off the emergency stop"); if (i.on) { const r = await stopAds(ctx, "You pressed the emergency stop"); return { ...w, ads_unsure: r.unsure }; } return w;
  } }),
  "shopify.start": act({ admin: true, rate: 10, input: z.object({ shop: req(200) }), async run(ctx, i) {
    if (!shopifyConfigured()) throw new AppError("Shopify isn't set up on the server yet. See the setup guide in README.md.", 409, "shopify_not_configured");
    return { url: `/api/oauth/shopify/start?shop=${encodeURIComponent(shopify.shopDomain(i.shop))}` };
  } }),
  /** The first copy after connecting. The screen calls it again and again until it says "done". */
  "shopify.copy": act({ admin: true, rate: 120, input: z.object({}), run: (ctx) => sync.firstCopy(ctx) }),
  "shopify.sync": act({ rate: 6, input: z.object({}), run: (ctx) => sync.syncAll(ctx) }),
  // These three change what shoppers see, straight away. A person always presses the button, and nothing is saved here until Shopify confirms it.
  "shopify.price": act({ admin: true, rate: 20, input: z.object({ product_id: id, price: z.coerce.number().positive().max(1_000_000), variant_id: z.string().regex(/^gid:\/\/shopify\/ProductVariant\/\d+$/).nullable().default(null) }), async run(ctx, i) {
    await assertNotStopped(ctx); const p = await need(ctx, "products", i.product_id, "product"), price = Math.round(i.price * 100) / 100, v = i.variant_id ? p.variants.find((x) => x.id === i.variant_id) : null;
    if (!sim(ctx, p)) { if (!p.external_id) throw new AppError(`“${p.title}” isn't in your Shopify store yet.`, 409, "not_in_store"); await shopify.setVariantPrices(ctx, p.external_id, price, i.variant_id); }
    const variants = p.variants.map((x) => (!i.variant_id || x.id === i.variant_id ? { ...x, price } : x)), low = variants.length ? Math.min(...variants.map((x) => x.price)) : price;
    const n = await ctx.sys.update("products", p.id, { price: low, variants, ...(p.synced ? { synced: { ...p.synced, price: low } } : {}) });
    await log(ctx, "shopify.price", `${sim(ctx, p) ? "Practice: changed" : "Changed"} the price of “${p.title}”${v ? ` (${v.title})` : ""} from ${v?.price ?? p.price} to ${price}`, { entity_table: "products", entity_id: p.id, is_demo: p.is_demo }); return n;
  } }),
  "shopify.stock": act({ admin: true, rate: 20, input: z.object({ product_id: id, quantity: z.coerce.number().int().min(0).max(100_000), variant_id: z.string().max(80).nullable().default(null) }), async run(ctx, i) {
    await assertNotStopped(ctx); const p = await need(ctx, "products", i.product_id, "product");
    if (sim(ctx, p)) { await log(ctx, "shopify.stock", `Practice: set the stock of “${p.title}” to ${i.quantity}`, { entity_table: "products", entity_id: p.id, is_demo: p.is_demo }); return ctx.sys.update("products", p.id, { inventory_qty: i.quantity }); }
    if (!p.external_id) throw new AppError(`“${p.title}” isn't in your Shopify store yet.`, 409, "not_in_store"); if (!i.variant_id && p.variants.length > 1) throw new AppError("This product has more than one version, so I need to know which one.", 409, "which");
    const n = await shopifyStore.setStock(ctx, p.external_id, (v) => (!i.variant_id || v === i.variant_id ? i.quantity : null), `hand-${p.id}-${i.quantity}-${Date.now()}`); if (!n) throw new AppError("Shopify has no place where this item is kept. Open the product in Shopify and add one under Inventory.", 409, "no_location");
    await sync.refreshProduct(ctx, (await sync.need(ctx)).domain, p.external_id); await log(ctx, "shopify.stock", `Set the stock of “${p.title}” to ${i.quantity}`, { entity_table: "products", entity_id: p.id }); return ctx.sys.get("products", p.id);
  } }),
  "shopify.hide": act({ admin: true, rate: 20, input: z.object({ product_id: id }), async run(ctx, i) {
    await assertNotStopped(ctx); const p = await need(ctx, "products", i.product_id, "product"); if (!["published", "simulated"].includes(p.status)) throw new AppError(`“${p.title}” isn't in your store.`, 409, "not_in_store");
    if (!sim(ctx, p)) await shopify.hideProduct(ctx, p.external_id!); await log(ctx, "shopify.hide", `${sim(ctx, p) ? "Practice: took" : "Took"} “${p.title}” out of the store`, { entity_table: "products", entity_id: p.id, is_demo: p.is_demo });
    return ctx.sys.update("products", p.id, { status: "ready", ...(p.synced ? { synced: { ...p.synced, status: "DRAFT" } } : {}) });
  } }),
  "shopify.currency": act({ admin: true, input: z.object({}), async run(ctx) { const s = await sync.need(ctx); if (!s.currency) throw new AppError("I don't know your store's currency yet.", 409); return switchCurrency(ctx, s.currency); } }),

  // ---- The person's own account
  "account.name": act({ rate: 10, input: z.object({ name: req(60) }), run: (ctx, i) => account.changeName(ctx, i.name) }),
  "account.password": act({ rate: 10, input: z.object({ now: z.string().min(1).max(200), next: z.string().min(10, "Use at least 10 characters").max(72, "Use 72 characters or fewer") }), run: (ctx, i) => account.changePassword(ctx, i.now, i.next) }),
  "account.email": act({ rate: 10, input: z.object({ email: z.email(), password: z.string().min(1).max(200) }), run: (ctx, i) => account.changeEmail(ctx, i.password, i.email) }),
  "account.signout_others": act({ rate: 5, input: z.object({}), run: (ctx) => account.signOutOthers(ctx) }),
  "account.delete": act({ rate: 5, input: z.object({ email: z.string().max(200), password: z.string().max(200).optional() }), run: (ctx, i) => account.deleteAccount(ctx, i) }),

  // ---- More than one store
  "store.switch": act({ rate: 30, input: z.object({ id }), async run(ctx, i) { if (!ctx.stores.some((s) => s.id === i.id)) throw new AppError("That store isn't yours.", 404, "not_found"); await pickStore(i.id); return {}; } }),
  "store.add": act({ admin: true, rate: 5, input: z.object({}), async run(ctx) {
    if (ctx.demo) throw new AppError("Practice has one store. You can add more with a real account.", 409, "demo");
    const empty = ctx.stores.find((s) => !s.domain); if (empty) { await pickStore(empty.id); return { id: empty.id }; } // use the one that has no store yet
    const limit = storeLimit(ctx), { data, error } = await adminClient().rpc("add_store", { p_user: ctx.user.id, p_name: "New store", p_limit: limit }); if (error) { console.error(error); throw new AppError("Couldn't add a store. Try again.", 500, "database"); }
    if (!data) throw new AppError(`Your ${PLANS[ctx.plan].name} plan has room for ${limit} store${limit === 1 ? "" : "s"}. Choose a bigger plan in Settings to add more.`, 409, "store_limit");
    await pickStore(data as string); await log(ctx, "store.added", "Added room for another store"); return { id: data };
  } }),
  "supplier.connect": act({ admin: true, rate: 5, input: z.object({ provider: z.enum(["cj"]), api_key: req(300) }), async run(ctx, i) {
    if (ctx.demo) throw new AppError("Supplier keys can't be saved in demo mode. Set up Supabase first.", 409, "demo");
    await adapters[i.provider].connect(ctx, i.api_key); await log(ctx, "integration.connected", `Connected ${adapters[i.provider].name}`); return {};
  } }),
  "meta.account": act({ admin: true, input: z.object({ account: req(60) }), async run(ctx, i) {
    const c = metaConfigured() ? await readCredential(ctx, "meta") : null; if (!c?.meta.accounts?.some((a: any) => a.id === i.account)) throw new AppError("That ad account isn't available on this connection.", 409);
    await ctx.sys.update("integration_credentials", c.id, { account_ref: i.account }); return {};
  } }),
  "integration.disconnect": act({ admin: true, input: z.object({ provider: z.enum(["shopify", "meta", "cj", "tiktok", "youtube"]) }), async run(ctx, i) {
    if (i.provider === "meta") { const r = await stopAds(ctx, "Facebook was unlinked"); if (r.unsure.length) throw new AppError("I couldn't confirm your paid ads are off, so I kept Facebook linked. Switch them off in Ads Manager, then try again.", 409, "ads_on"); }
    if (i.provider === "shopify") await shopify.uninstall(ctx).catch((e) => console.error("shopify uninstall", e)); // best effort: the key is deleted here either way
    await dropCredential(ctx, i.provider);
    if (i.provider === "shopify") for (const s of await ctx.sys.list("stores", { in: { status: ["connected", "error"] } }) as Store[]) await ctx.sys.update("stores", s.id, { status: "disconnected", error: null });
    await log(ctx, "integration.disconnected", `Disconnected ${i.provider === "cj" ? "CJdropshipping" : { meta: "Facebook and Instagram", shopify: "Shopify", tiktok: "TikTok", youtube: "YouTube" }[i.provider]}`); return {};
  } }),
  "billing.start": act({ admin: true, rate: 5, input: z.object({ plan: z.enum(["growth", "scale"]) }), async run(ctx, i) {
    if (!billingConfigured()) throw new AppError("Billing isn't set up on this server.", 409, "billing_not_configured");
    const [s] = await ctx.root.list("subscriptions", { limit: 1 });
    return { url: s?.stripe_customer_id && s.plan !== "free" ? await portal(s.stripe_customer_id) : await checkout(ctx.workspace.billing_workspace_id ? { ...ctx, workspace: { ...ctx.workspace, id: ctx.workspace.billing_workspace_id } } : ctx, i.plan) };
  } }),
  "sample.load": act({ admin: true, rate: 5, input: z.object({}), async run(ctx) { if (!ctx.demo) throw new AppError("This app only keeps real products and orders.", 409); demoDb((await cookies()).get("dg_demo")!.value).loadSample(); return {}; } }),
  "sample.clear": act({ admin: true, rate: 5, input: z.object({}), async run(ctx) { await ctx.sys.removeDemo(); await log(ctx, "sample.cleared", "Removed all sample data", { is_demo: false }); return {}; } }),
} satisfies Record<string, Action>;

export type ActionName = keyof typeof actions;
