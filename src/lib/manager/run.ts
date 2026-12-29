import "server-only";
import { z } from "zod";
import { generate } from "../ai/client";
import { decide, requestApproval } from "../approvals";
import { alert, clearAlert, settings } from "../autopilot/engine";
import { ready } from "../autopilot/ready";
import { log, type Ctx } from "../context";
import { economics } from "../economics";
import { aiConfigured } from "../env";
import { AppError } from "../errors";
import { rateFor } from "../fx";
import { cjSupplier } from "../integrations/cj";
import { hideProduct } from "../integrations/shopify";
import { myStore } from "../integrations/shopify-sync";
import { connectedSupplier, type SupplierHit } from "../integrations/suppliers";
import { marketingReady } from "../marketing/ready";
import { marketing } from "../marketing/studio";
import { countryCode, work } from "../research";
import { insertItem, PAGE_RULES, writePage } from "../services";
import type { ManagerItem, ManagerSettings } from "../types";
import { MANAGER_KINDS, RISKY } from "./kinds";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, iso = (ms = 0) => new Date(Date.now() + ms).toISOString(), due = (t: string | null, every: number) => !t || Date.now() - Date.parse(t) >= every;
export async function manager(ctx: Pick<Ctx, "sys">): Promise<ManagerSettings> { const [s] = await ctx.sys.list("manager_settings", { limit: 1 }); if (s) return s; try { return await ctx.sys.insert("manager_settings", { is_demo: false }); } catch { return (await ctx.sys.list("manager_settings", { limit: 1 }))[0]; } }
const OPEN = ["write", "link", "publish", "asking"] as const;

/** What has to be there before a store can run by itself. Checked every time, in the order a person should fix it. */
export async function needs(ctx: Ctx): Promise<{ id: string; say: string; href: string }[]> {
  const [store, creds] = await Promise.all([myStore(ctx), ctx.sys.list("integration_credentials")]), out: { id: string; say: string; href: string }[] = [];
  if (!store || store.status !== "connected" || !creds.some((c) => c.provider === "shopify")) out.push({ id: "store", say: "Connect your Shopify store", href: "/app/connect" });
  if (!creds.some((c) => c.provider === "cj")) out.push({ id: "seller", say: "Connect dropshipping products", href: "/app/find" });
  if (!aiConfigured()) out.push({ id: "claude", say: "Switch on the AI, my brain", href: "/app/check?add=gemini" });
  if (store?.currency && store.currency !== ctx.workspace.currency) out.push({ id: "currency", say: `Count in ${store.currency}, like your store`, href: "/app/connect" });
  return out;
}

const pickSchema = z.object({ picks: z.array(z.object({ ref: z.string(), why: z.string().describe("One short plain sentence for the owner: why this is a sensible thing to sell") })).describe("Best first, at most 6. Empty if none are good") });
const versionSchema = z.object({ index: z.number().int().nullable().describe("Which version to sell, counting from 0. Null when a buyer would need to choose a size or fit themselves"), name: z.string().describe("That version in a few plain words for shoppers, such as Black or Set of 2. Empty when it doesn't matter") });

/** One round of running the store. Small steps, each saved, so a crash or a restart never does anything twice. */
export async function managerTick(ctx: Ctx, budgetMs = 120_000) {
  const start = Date.now(), left = () => budgetMs - (Date.now() - start), did: string[] = [], s = await manager(ctx); if (ctx.demo || !s.enabled) return did;
  const w = await ctx.sys.get("workspaces", ctx.workspace.id); if (!w || w.emergency_stop) return did; ctx.workspace = w;
  await ctx.sys.update("manager_settings", s.id, { last_tick_at: iso() });
  const miss = await needs(ctx); if (miss.length) { await ctx.sys.update("manager_settings", s.id, { waiting: miss[0].say }); return did; } if (s.waiting) await ctx.sys.update("manager_settings", s.id, { waiting: null });
  const isOpen = (x: ManagerItem) => (OPEN as readonly string[]).includes(x.stage), canGo = (x: ManagerItem) => isOpen(x) && (!x.next_run_at || Date.parse(x.next_run_at) <= Date.now());
  const work = async () => { for (const i of (await ctx.sys.list("manager_items", { limit: 1000 })).filter(canGo).reverse()) { let x: ManagerItem | null = i; for (let k = 0; k < 4 && x && canGo(x) && left() > 45_000; k++) { const before: string = x.stage; x = await advanceItem(ctx, s, x); if (x) did.push(`${x.stage}: ${x.title}`); if (x?.stage === before) break; } } };
  await work();
  const now = await ctx.sys.list("manager_items", { limit: 1000 }), live = now.filter((x) => x.stage === "live"), open = now.filter(isOpen), week = now.filter((x) => x.product_id && Date.now() - Date.parse(x.created_at) < 7 * DAY && !["skipped"].includes(x.stage)).length;
  if (left() > 60_000 && !open.length && live.length < s.products_target && week < s.per_week && due(s.last_find_at, 20 * MIN)) { try { const n = await findOne(ctx, s, now, left); did.push(n ? `found: ${n}` : "looked"); if (n) await work(); await clearAlert(ctx, "manager:find"); } catch (e) { if (!(e instanceof AppError)) console.error("manager find", e); await alert(ctx, { key: "manager:find", kind: "manager", message: `I couldn't look for new products. ${e instanceof AppError ? e.message : "I'll try again later"}`.replace(/\.$/, "") }); } await ctx.sys.update("manager_settings", s.id, { last_find_at: iso() }); }
  if ((await ctx.sys.list("manager_items", { eq: { stage: "live" }, limit: 1 })).length) await startTheRest(ctx, s);
  if (left() > 45_000) { const n = await freshen(ctx, s); if (n) did.push(`rewrote: ${n}`); }
  if (due(s.last_review_at, DAY) && left() > 20_000) { did.push(...(await review(ctx, s, live))); await ctx.sys.update("manager_settings", s.id, { last_review_at: iso() }); }
  return did;
}

/** Looks through one page of the real catalogue, lets Claude choose, and checks each choice against the owner's rules with the seller's own numbers. */
async function findOne(ctx: Ctx, s: ManagerSettings, seen: ManagerItem[], left: () => number): Promise<string | null> {
  const supplier = (await connectedSupplier(ctx))!, rate = await rateFor(ctx), market = ctx.workspace.target_market, code = countryCode(market); if (!code) throw new AppError(`I need one country to sell to, and “${market}” isn't one. Change it under Settings.`, 409, "market");
  const known = new Set([...seen.map((x) => x.ref), ...(await ctx.sys.list("supplier_quotes", { eq: { source: "supplier_api" }, limit: 1000 })).map((q) => q.external_ref)]); let queue = (s.queue ?? []).filter((q) => !known.has(q.ref)), pages = { ...(s.pages ?? {}) };
  if (!queue.length) {
    const kinds = s.kinds.length ? s.kinds : MANAGER_KINDS.map(([, k]) => k as string), kind = kinds.reduce((a, b) => ((pages[b] ?? 0) < (pages[a] ?? 0) ? b : a)), page = (pages[kind] ?? 0) + 1, r = await supplier.browse(ctx, { q: kind, show: "best", page });
    const fit = r.items.filter((x) => !known.has(x.external_ref) && !RISKY.test(x.title) && x.unit_cost * rate <= s.max_price / 2);
    if (fit.length) { const g = await generate(ctx, { schema: pickSchema, maxTokens: 2000, demo: () => ({ picks: [] }), data: { sell_to: market, items: fit.map((x: SupplierHit) => ({ ref: x.external_ref, title: x.title, costs_usd: x.unit_cost, shops_listing_it: x.listed })) }, task: "Choose items a small online shop could sensibly sell to ordinary shoppers in that country. Prefer things that are small, useful, easy to show in a short video, and not sold everywhere already. Leave out anything branded or copied, medical, for babies, sharp, flammable or battery-powered, worn in sizes, or that needs a certificate. Use only refs from the list. You can't know how many people will buy, so never say something will sell." }), ok = new Set(fit.map((x) => x.external_ref)); queue = g.data.picks.filter((p) => ok.has(p.ref)).slice(0, 6).map((p) => ({ ref: p.ref, why: p.why.slice(0, 240) })); }
    pages[kind] = r.more ? page : 0; await ctx.sys.update("manager_settings", s.id, { queue, pages });
  }
  while (queue.length && left() > 40_000) {
    const q = queue.shift()!, skip = async (title: string, reason: string) => { await ctx.sys.insert("manager_items", { ref: q.ref, title: title.slice(0, 200), why: q.why, stage: "skipped", reason, is_demo: false }).catch(() => null); }; await ctx.sys.update("manager_settings", s.id, { queue });
    const h = await supplier.about(ctx, q.ref); if (!h) { await skip(q.ref, "The seller stopped selling it"); continue; } if (RISKY.test(h.title)) { await skip(h.title, "Too risky for me to choose by myself"); continue; } if (!h.images.length) { await skip(h.title, "It has no usable photos"); continue; }
    const versions = (await cjSupplier.variants(ctx, q.ref)).filter((v) => v.price > 0).slice(0, 60); if (!versions.length) { await skip(h.title, "The seller has nothing to order"); continue; } let vid = versions[0].vid, name = "";
    // Shoppers get one version. When they'd have to choose a size, it isn't for a machine to decide.
    if (versions.length > 1) { const g = await generate(ctx, { schema: versionSchema, maxTokens: 600, demo: () => ({ index: null, name: "" }), data: { product: h.title, versions: versions.map((v) => `${v.label} ($${v.price})`) }, task: "The shop will sell exactly one version of this product. Choose the one most people would be happy with." }), i = g.data.index; if (i === null || !versions[i]) { await skip(h.title, "People would have to choose a size"); continue; } vid = versions[i].vid; name = g.data.name.trim().slice(0, 60); }
    const d = await supplier.detail(ctx, q.ref, code, vid); if (!d || d.stock < 50) { await skip(h.title, "Too few in stock"); continue; } if (!d.ship) { await skip(h.title, `The seller can't send it to ${market}`); continue; }
    const n = work(h, d, rate), e = economics(n); if (d.ship.days && d.ship.days > s.max_days) { await skip(h.title, `It takes up to ${d.ship.days} days to arrive`); continue; } if (n.price > Number(s.max_price)) { await skip(h.title, `It would have to cost ${n.price.toFixed(2)}, and your most is ${Number(s.max_price).toFixed(2)}`); continue; } if (e.profit < Number(s.min_profit)) { await skip(h.title, `You'd keep only ${e.profit.toFixed(2)}`); continue; }
    const p = await insertItem(ctx, supplier, h, d, rate, name); await ctx.sys.insert("manager_items", { ref: q.ref, title: p.title, why: q.why, stage: "write", product_id: p.id, vid, label: d.label.slice(0, 200), is_demo: false });
    await note(ctx, "found", `Found “${p.title}”. You'd keep about ${e.profit.toFixed(2)} ${ctx.workspace.currency} each`, p.id); return p.title;
  }
  return null;
}
const note = (ctx: Ctx, a: string, summary: string, id: string | null) => log({ sys: ctx.sys }, `manager.${a}`, summary, { actor_type: "assistant", entity_table: "products", entity_id: id, is_demo: false });

/** Moves one product one step further: write, link to the seller, put in the store. */
export async function advanceItem(ctx: Ctx, s: ManagerSettings, i: ManagerItem): Promise<ManagerItem | null> {
  const to = (patch: Partial<ManagerItem>) => ctx.sys.update("manager_items", i.id, { tries: 0, next_run_at: null, ...patch }, { stage: i.stage });
  const p = i.product_id ? await ctx.sys.get("products", i.product_id) : null; if (!p || p.status === "archived") return to({ stage: "removed", reason: "You took it out" });
  try {
    if (i.stage === "write") { const n = p.page ? p : await writePage(ctx, p); return to({ stage: "link", title: n.title }); }
    if (i.stage === "link") {
      const links = await ctx.sys.list("supplier_links", { eq: { product_id: p.id } }); if (!links.length) await ctx.sys.insert("supplier_links", { product_id: p.id, store_variant_id: null, provider: "cj", supplier_product_id: i.ref, supplier_variant_id: i.vid!, label: i.label || i.title, position: 0, checked_at: iso(), is_demo: false }); return to({ stage: "publish" });
    }
    if (i.stage === "publish") {
      if (p.status === "published") return live(ctx, i, to);
      const a = await requestApproval(ctx, { action_type: "publish_product", entity_id: p.id }, { assistant: true }).catch(async (e) => { if (e instanceof AppError && e.code === "duplicate") { const [x] = await ctx.sys.list("approvals", { eq: { entity_id: p.id, status: "pending" }, limit: 1 }); if (x) return x; } throw e; });
      if (s.ask_first) return to({ stage: "asking", approval_id: a.id, next_run_at: iso(5 * MIN) });
      // The owner said yes to this once, when switching it on, for products that fit the rules. The record says so.
      const r = await decide(ctx, a.id, "approve", `Standing permission from ${s.enabled_at?.slice(0, 10)}: full autopilot may put products in the store`); if (r.status === "executed" && !r.result?.partial) return live(ctx, i, to); throw new AppError(r.error ?? r.result?.message ?? "Shopify didn't confirm it.", 502);
    }
    if (i.stage === "asking") { const a = i.approval_id ? await ctx.sys.get("approvals", i.approval_id) : null; if (p.status === "published") return live(ctx, i, to); if (!a || ["rejected", "expired", "cancelled"].includes(a.status)) { await ctx.sys.update("products", p.id, { status: "archived" }); return to({ stage: "removed", reason: a?.status === "rejected" ? "You said no" : "You didn't answer in time" }); } if (["failed", "unknown"].includes(a.status)) return to({ stage: "publish" }); return ctx.sys.update("manager_items", i.id, { next_run_at: iso(5 * MIN) }, { stage: i.stage }); }
    return i;
  } catch (e) {
    if (!(e instanceof AppError)) console.error("manager", i.stage, e); const say = e instanceof AppError ? e.message : "Something went wrong on my side.", tries = i.tries + 1;
    if (tries >= 5) { await alert(ctx, { key: `manager:${i.id}`, kind: "manager", message: `I gave up on “${i.title}”. ${say}`.replace(/\.$/, ""), product_id: p.id }); return ctx.sys.update("manager_items", i.id, { stage: "failed", reason: say.slice(0, 300), tries, next_run_at: null }, { stage: i.stage }); }
    return ctx.sys.update("manager_items", i.id, { tries, reason: say.slice(0, 300), next_run_at: iso(MIN * 5 * 3 ** (tries - 1)) }, { stage: i.stage });
  }
}
async function live(ctx: Ctx, i: ManagerItem, to: (p: Partial<ManagerItem>) => Promise<ManagerItem | null>) { const r = await to({ stage: "live", live_at: iso(), reason: null }); if (r) { await note(ctx, "live", `Put “${i.title}” in your store`, i.product_id); if (!ctx.workspace.guide?.product_id) { const guide = { product_id: i.product_id!, money_ok: i.product_id! }; await ctx.sys.update("workspaces", ctx.workspace.id, { guide }); ctx.workspace.guide = guide; } } return r; }

/** Switches on orders and marketing once, as soon as they can work. If the owner switches one off later, it stays off. */
async function startTheRest(ctx: Ctx, s: ManagerSettings) {
  if (s.orders !== "off" && !s.orders_started) { const a = await settings(ctx); if (a.enabled) await ctx.sys.update("manager_settings", s.id, { orders_started: iso() }); else if ((await ready(ctx, a)).steps.every((x) => x.done)) { await ctx.sys.update("autopilot_settings", a.id, { enabled: true, mode: s.orders, enabled_by: s.enabled_by, enabled_at: iso() }); await ctx.sys.update("manager_settings", s.id, { orders_started: iso() }); await log({ sys: ctx.sys }, "autopilot.on", `Turned on automatic orders ${s.orders === "live" ? "with real money" : "in test mode"}, as you allowed: up to $${a.max_order} an order, $${a.max_day} a day, $${a.max_month} a month`, { actor_type: "assistant" }); } }
  if (s.marketing && !s.marketing_started) { const m = await marketing(ctx); if (m.enabled) await ctx.sys.update("manager_settings", s.id, { marketing_started: iso() }); else if ((await marketingReady(ctx)).steps.every((x) => x.done)) { await ctx.sys.update("marketing_settings", m.id, { enabled: true, enabled_by: s.enabled_by, enabled_at: iso(), ask_first: s.ask_first, last_plan_at: null }); await ctx.sys.update("manager_settings", s.id, { marketing_started: iso() }); await log({ sys: ctx.sys }, "marketing.on", "Turned on free video posts, as you allowed. Paid ads stay off", { actor_type: "assistant" }); } }
}
/** Pages I wrote with older rules get the better words, one at a time. Never a page the owner changed, or when they want to see things first. */
async function freshen(ctx: Ctx, s: ManagerSettings): Promise<string | null> {
  if (s.ask_first) return null;
  for (const i of await ctx.sys.list("manager_items", { eq: { stage: "live" }, limit: 100 })) {
    const p = i.product_id ? await ctx.sys.get("products", i.product_id) : null; if (!p?.page || p.page.provider === "demo" || (p.page.v ?? 1) >= PAGE_RULES || p.status !== "published" || !p.synced || p.title !== p.synced.title || Number(p.price) !== Number(p.synced.price)) continue;
    const old = { title: p.title, description: p.description, seo_title: p.seo_title, seo_description: p.seo_description, tags: p.tags, page: { ...p.page, v: PAGE_RULES } }; // marked first: tried once, not every two minutes
    await ctx.sys.update("products", p.id, { page: old.page });
    try {
      const n = await writePage(ctx, p), a = await requestApproval(ctx, { action_type: "publish_product", entity_id: p.id }, { assistant: true }), r = await decide(ctx, a.id, "approve", `Standing permission from ${s.enabled_at?.slice(0, 10)}: full autopilot may look after its own products`);
      if (r.status !== "executed" || r.result?.partial) throw new AppError(r.error ?? r.result?.message ?? "Shopify didn't confirm it.", 502);
      await ctx.sys.update("manager_items", i.id, { title: n.title }); await note(ctx, "rewrote", `Wrote a better page for “${n.title}”`, p.id); return n.title;
    } catch (e) { if (!(e instanceof AppError)) console.error("freshen", e); await ctx.sys.update("products", p.id, e instanceof AppError && ["ai_busy", "ai_unreachable"].includes(e.code) ? { ...old, page: p.page } : old); return null; }
  }
  return null;
}
/** Once a day: what no longer makes money, can't be bought, or never sells goes out of the store, so something better gets its place. */
async function review(ctx: Ctx, s: ManagerSettings, live: ManagerItem[]): Promise<string[]> {
  const did: string[] = [], orders = await ctx.sys.list("orders", { limit: 1000 });
  for (const i of live) {
    const p = i.product_id ? await ctx.sys.get("products", i.product_id) : null; if (!p || p.status !== "published") { await ctx.sys.update("manager_items", i.id, { stage: "removed", reason: "It isn't in your store any more" }, { stage: "live" }); continue; }
    const sold = orders.some((o) => !o.is_demo && o.status !== "cancelled" && (o.product_id === p.id || o.line_items.some((l) => l.product_id === p.id))), days = (Date.now() - Date.parse(i.live_at ?? i.created_at)) / DAY, e = economics(p);
    const why = p.inventory_qty === 0 && days > 1 ? "it's sold out at the seller" : e.beforeAds <= 0 ? "you'd lose money on it now" : s.swap_days && !sold && days >= s.swap_days ? `nobody bought it in ${s.swap_days} days` : null; if (!why) continue;
    try { await hideProduct(ctx, p.external_id!); await ctx.sys.update("products", p.id, { status: "archived", ...(p.synced ? { synced: { ...p.synced, status: "DRAFT" } } : {}) }); await ctx.sys.update("manager_items", i.id, { stage: "removed", reason: why }, { stage: "live" }); await note(ctx, "removed", `Took “${p.title}” out of your store, because ${why}`, p.id); did.push(`removed: ${p.title}`); } catch (x) { if (!(x instanceof AppError)) throw x; await alert(ctx, { key: `manager:out:${p.id}`, kind: "manager", message: `I couldn't take “${p.title}” out of your store. ${x.message}`.replace(/\.$/, ""), product_id: p.id }); }
  }
  return did;
}
