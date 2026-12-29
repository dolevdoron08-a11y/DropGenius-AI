import "server-only";
import { log, type Ctx } from "../context";
import { emailConfigured } from "../env";
import { AppError, ExternalError } from "../errors";
import { sendEmail } from "../integrations/email";
import type { Alert, AutopilotSettings, Order, Product, Purchase, PurchaseItem, SupplierLink } from "../types";
import { portsFor } from "./connect";
import type { Address, StoreOrder, StorePort, SupplierPort } from "./ports";
import { addressProblem, canAllow, first, leftOver, usd } from "./rules";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const at = (ms: number) => new Date(Date.now() + ms).toISOString(), cents = (n: number) => Math.round(n * 100) / 100;
const HANDLED = { entity_table: "orders" } as const;
/** Stops an order and asks the person. `again` = also look again by itself after this long. */
class Hold extends Error { constructor(public code: string, message: string, public again?: number, public item: { product_id?: string; detail?: Alert["detail"] } = {}) { super(message); } }
/** Nothing is wrong, there's just nothing to do yet. */
class Later extends Error { constructor(public ms: number) { super("later"); } }

export async function settings(ctx: Pick<Ctx, "sys">): Promise<AutopilotSettings> {
  const [s] = await ctx.sys.list("autopilot_settings", { limit: 1 }); if (s) return s;
  try { return await ctx.sys.insert("autopilot_settings", { is_demo: false }); } catch { return (await ctx.sys.list("autopilot_settings", { limit: 1 }))[0]; }
}
const note = (ctx: Ctx, o: Order, action: string, summary: string, metadata: Record<string, unknown> = {}) => log({ sys: ctx.sys }, `autopilot.${action}`, summary, { ...HANDLED, entity_id: o.id, actor_type: "system", is_demo: o.is_demo, metadata });

/** One open alert per key. The owner gets one email for it, if email is set up. */
export async function alert(ctx: Ctx, a: { key: string; kind: string; message: string; order_id?: string | null; product_id?: string | null; detail?: Alert["detail"] }) {
  const [open] = await ctx.sys.list("alerts", { eq: { key: a.key, resolved_at: null }, limit: 1 });
  if (open) { if (open.message !== a.message) await ctx.sys.update("alerts", open.id, { message: a.message, kind: a.kind, product_id: a.product_id ?? null, detail: a.detail ?? {} }); return; }
  let made; try { made = await ctx.sys.insert("alerts", { ...a, is_demo: ctx.demo }); } catch (e) { if (e instanceof AppError && e.code === "duplicate") return; throw e; }
  if (!ctx.demo && emailConfigured() && ctx.user.email) await sendEmail(ctx.user.email, "Your store needs you", `${a.message}\n\nOpen DropGenius AI to sort it out.`, `alert-${made.id}`).catch((e) => console.error("owner email", e));
}
export async function clearAlert(ctx: Pick<Ctx, "sys">, key: string) { for (const a of await ctx.sys.list("alerts", { eq: { key, resolved_at: null } })) await ctx.sys.update("alerts", a.id, { resolved_at: new Date().toISOString() }); }

/** Hands a new order to the autopilot. Orders from before it was switched on are never bought by surprise. */
export async function enqueue(ctx: Ctx, o: Order) {
  if (o.autopilot || o.status !== "new" || !o.external_id || (o.is_demo && !ctx.demo)) return false;
  const s = await settings(ctx); if (!s.enabled || !s.enabled_at || Date.parse(o.placed_at) < Date.parse(s.enabled_at)) return false;
  return !!(await ctx.sys.update("orders", o.id, { autopilot: "queued", next_run_at: at(0), tries: 0 }, { autopilot: null, status: "new" }));
}

/** Moves one order as far as it can go right now. Safe to call at any time, from anywhere, any number of times. */
export async function advance(ctx: Ctx, orderId: string): Promise<Order | null> {
  let o = await ctx.sys.get("orders", orderId); if (!o || !["queued", "watching", "held"].includes(o.autopilot ?? "")) return o;
  if (o.run_lock && Date.parse(o.run_lock) > Date.now()) return o; // someone else is on it
  const lock = at(5 * MIN), got = await ctx.sys.update("orders", o.id, { run_lock: lock }, { run_lock: o.run_lock ?? null, autopilot: o.autopilot }); if (!got) return o; o = got;
  let patch: Partial<Order> = {};
  try {
    const s = await settings(ctx), w = await ctx.sys.get("workspaces", ctx.workspace.id);
    if (!w || w.emergency_stop) { patch = { next_run_at: at(5 * MIN) }; return o; }
    // Switched off means nothing new is bought. Parcels that are already paid for are still followed.
    if (!s.enabled && !(await ctx.sys.list("supplier_orders", { eq: { order_id: o.id }, in: { status: ["paying", "paid", "shipped"] } })).length) { patch = { next_run_at: at(5 * MIN) }; return o; }
    const ports = portsFor(ctx); await step(ctx, o, s, ports.store, ports.supplier);
  } catch (e) {
    if (e instanceof Later) patch = { next_run_at: at(e.ms) };
    else if (e instanceof Hold) patch = await hold(ctx, o, e);
    else if (e instanceof AppError) {
      // The service was busy, down or silent. Try again, a little later each time. After six tries, tell the person but keep trying.
      const tries = o.tries + 1; if (!(e instanceof ExternalError) && e.code !== "database") patch = await hold(ctx, o, new Hold("store", e.message, HOUR));
      else if (tries >= 6) patch = { ...(await hold(ctx, o, new Hold("supplier_down", `I tried ${tries} times and it didn't work. ${e.message}`, HOUR))), tries };
      else { patch = { tries, next_run_at: at(Math.min(60, 2 ** tries) * MIN) }; await note(ctx, o, "retry", `${o.order_number}: ${e.message} I'll try again.`, { tries }); }
    } else { console.error("autopilot", o.id, e); patch = await hold(ctx, o, new Hold("supplier_down", "Something went wrong on my side.", HOUR)); }
  } finally { await ctx.sys.update("orders", o.id, { ...patch, run_lock: null }, { run_lock: lock }); }
  return ctx.sys.get("orders", orderId);
}
async function hold(ctx: Ctx, o: Order, h: Hold): Promise<Partial<Order>> {
  const cur = (await ctx.sys.get("orders", o.id))!; const message = h.message.replace(/\.$/, "");
  if (cur.hold_code !== h.code || cur.exception !== message) { await note(ctx, o, "held", `${o.order_number} needs you: ${message}`, { code: h.code }); }
  await alert(ctx, { key: `order:${o.id}`, kind: h.code, message: `${o.order_number}: ${message}`, order_id: o.id, ...h.item });
  return { autopilot: "held", hold_code: h.code, exception: message, next_run_at: h.again ? at(h.again) : null };
}
const unhold = async (ctx: Ctx, o: Order, autopilot: "queued" | "watching") => { if (o.hold_code || o.autopilot !== autopilot || o.tries) { await ctx.sys.update("orders", o.id, { autopilot, hold_code: null, exception: null, tries: 0 }); await clearAlert(ctx, `order:${o.id}`); } };

async function step(ctx: Ctx, o: Order, s: AutopilotSettings, store: StorePort, supplier: SupplierPort) {
  let p: Purchase | null = (await ctx.sys.list("supplier_orders", { eq: { order_id: o.id } })).find((x) => !["failed", "cancelled"].includes(x.status)) ?? null;
  if (!p) { p = await buyFrom(ctx, o, s, store, supplier); if (!p) return; }
  if (p.status === "claimed") p = await place(ctx, o, p, s, store, supplier);
  if (p.status === "created") p = await payFor(ctx, o, p, s, store, supplier);
  if (p.status === "paying") p = await settle(ctx, o, p, s, supplier);
  await follow(ctx, o, p, s, store, supplier);
}

/** Is it still right to spend money on this order? Asked before creating the purchase, and again right before paying. */
async function checkOrder(ctx: Ctx, o: Order, s: AutopilotSettings, store: StorePort): Promise<StoreOrder | null> {
  const x = await store.read(ctx, o.external_id!), ok = (c: string) => (o.allowed ?? []).includes(c);
  if (!x) throw new Hold("store", "I can't find this order in your store any more");
  if (x.cancelled) { await finish(ctx, o, { status: "cancelled" }, "The customer's order was cancelled, so I didn't buy it"); return null; }
  if (x.refunded > 0 && x.refunded >= x.total) { await finish(ctx, o, { status: "refunded", refunded_total: x.refunded }, `${first(o)} got their money back, so I didn't buy it`); return null; }
  if (x.refunded > 0) throw new Hold("money_back", `${first(o)} already got some money back, so I didn't buy it`);
  if (x.money !== "PAID") {
    if (["PENDING", "AUTHORIZED", "PARTIALLY_PAID"].includes(x.money)) { if (Date.now() - Date.parse(x.placed_at) < 2 * DAY) throw new Later(30 * MIN); throw new Hold("payment", "The payment hasn't arrived after 2 days", DAY); }
    throw new Hold("payment", "This order isn't paid, so I didn't buy it");
  }
  if (x.test && s.mode === "live") throw new Hold("test_order", "This is a test order from your store. I won't spend real money on it");
  if (!ok("suspicious") && x.risk && ["CANCEL", "INVESTIGATE"].includes(x.risk)) throw new Hold("suspicious", x.risk === "CANCEL" ? "Shopify says this order could be fraud" : "Shopify says to check this order. It might not be a real customer");
  for (const m of await ctx.sys.list("support_messages", { eq: { order_id: o.id }, in: { outcome: ["asked_refund", "asked_change"] } })) if (!ok(m.outcome)) throw new Hold(m.outcome, m.outcome === "asked_refund" ? `${first(o)} asked for their money back` : `${first(o)} asked to change something: “${m.body.slice(0, 140)}”`);
  if (x.incomplete) throw new Hold("too_big", "This order has more than 100 different items. Please send it yourself");
  const bad = addressProblem(x.address); if (bad) throw new Hold("address", bad, 6 * HOUR);
  return x;
}

async function buyFrom(ctx: Ctx, o: Order, s: AutopilotSettings, store: StorePort, supplier: SupplierPort): Promise<Purchase | null> {
  if (!["new", "supplier_approved"].includes(o.status)) { await finish(ctx, o, {}, o.status === "cancelled" || o.status === "refunded" ? "This order was cancelled, so I didn't buy it" : "This order was already sent, so I didn't buy it", ["cancelled", "refunded"].includes(o.status) ? "done" : "manual"); return null; }
  const ok = (c: string) => (o.allowed ?? []).includes(c), x = await checkOrder(ctx, o, s, store); if (!x) return null;
  const lines = x.lines.filter((l) => l.ships && l.quantity > 0); if (!lines.length) { await finish(ctx, o, {}, "There's nothing to send for this order"); return null; }
  const units = lines.reduce((a, l) => a + l.quantity, 0); if (units > s.max_units && !ok("many")) throw new Hold("many", `This order is for ${units} things. That's more than usual`);
  const plan = await choose(ctx, o, x, lines, s, supplier);
  if (plan.total > Number(s.max_order) && !ok("over")) throw new Hold("over", `This order costs ${usd(plan.total)}. You said ${usd(Number(s.max_order))} at most`);
  const keep = leftOver(x.total, x.refunded, x.currency, plan.total, s);
  if (keep === null) throw new Hold("rate", `Tell me how much ${x.currency} one US dollar is, so I can check you don't lose money`);
  if (keep < Number(s.min_profit) && !ok("loss")) throw new Hold("loss", keep < 0 ? `You'd lose ${usd(-keep)} on this order` : `You'd only keep ${usd(keep)} from this order`);

  // Take the order. This and the database's one-live-purchase rule are what stop two runs, or a person and the autopilot, from both buying.
  const took = await ctx.sys.update("orders", o.id, { status: "supplier_approved" }, { status: o.status, autopilot: o.autopilot }); if (!took) throw new Later(MIN);
  const before = await ctx.sys.list("supplier_orders", { eq: { order_id: o.id } }), attempt = before.length + 1; let p: Purchase;
  try { p = await ctx.sys.insert("supplier_orders", { order_id: o.id, provider: supplier.id, attempt, request_key: `DG-${o.id.replaceAll("-", "").slice(0, 24)}-${attempt}`, test: s.mode === "test", items: plan.items, shipping_method: plan.method, from_country: plan.from, quoted: plan.total, is_demo: o.is_demo }); }
  catch (e) { if (e instanceof AppError && e.code === "duplicate") throw new Later(MIN); throw e; }
  if (plan.items.some((i) => i.backup)) await note(ctx, o, "backup", `${o.order_number}: your main seller's item ran out, so I used your backup`);
  return p;
}

/** Picks where to buy: the main item first, then approved backups, from the country and delivery method that cost least and are fast enough. */
async function choose(ctx: Ctx, o: Order, x: StoreOrder, lines: StoreOrder["lines"], s: AutopilotSettings, supplier: SupplierPort) {
  const [products, links] = await Promise.all([ctx.sys.list("products", { limit: 1000 }), ctx.sys.list("supplier_links", { eq: { provider: supplier.id }, order: "position", desc: false, limit: 1000 })]), to = x.address as Address;
  const options = []; for (const l of lines) {
    let product: Product | undefined = products.find((p) => p.external_id && p.external_id === l.product);
    if (!product) { // made in Shopify, not here: remember it, so the person can say what to buy for it
      if (l.product) product = await ctx.sys.insert("products", { title: l.title.slice(0, 140), external_id: l.product, status: "published", source: "shopify", is_demo: o.is_demo });
      throw new Hold("unlinked", `I don't know where to buy “${l.title}”`, undefined, { product_id: product?.id });
    }
    const all = links.filter((k) => k.product_id === product.id), mine = all.filter((k) => k.store_variant_id ? k.store_variant_id === l.variant : !l.variant_title);
    if (!all.length) throw new Hold("unlinked", `I don't know where to buy “${product.title}”`, undefined, { product_id: product.id });
    if (!mine.length) throw new Hold("option", `I don't know which one to buy for “${product.title}”, ${l.variant_title ?? "this kind"}`, undefined, { product_id: product.id, detail: { variant: l.variant, variant_title: l.variant_title } });
    options.push({ l, product, links: mine });
  }
  const seen = new Map<string, Awaited<ReturnType<SupplierPort["item"]>>>(), item = async (k: SupplierLink) => { if (!seen.has(k.supplier_variant_id)) seen.set(k.supplier_variant_id, await supplier.item(ctx, k.supplier_variant_id)); return seen.get(k.supplier_variant_id)!; };
  let slow: number | null = null, stocked = false;
  for (const depth of s.use_backups ? [1, 99] : [1]) {
    const got = await Promise.all(options.map(async (q) => ({ ...q, found: (await Promise.all(q.links.slice(0, depth).map(async (k, i) => ({ k, i, v: await item(k) })))).filter((f) => f.v) })));
    const countries = [...new Set(got.flatMap((g) => g.found.flatMap((f) => Object.keys(f.v!.stock))))].sort((a, b) => Number(b === to.country_code) - Number(a === to.country_code) || Number(b === "CN") - Number(a === "CN")).slice(0, 5);
    const plans = [];
    for (const from of countries) {
      const pick = got.map((g) => ({ g, f: g.found.find((f) => (f.v!.stock[from] ?? 0) >= g.l.quantity) })); if (pick.some((c) => !c.f)) continue; stocked = true;
      const items: PurchaseItem[] = pick.map(({ g, f }) => ({ vid: f!.k.supplier_variant_id, quantity: g.l.quantity, label: g.product.title, unit_cost: f!.v!.price, line_id: g.l.id, backup: f!.i > 0 }));
      for (const m of await supplier.freight(ctx, from, to, items.map(({ vid, quantity }) => ({ vid, quantity })))) {
        if ((m.days === null || m.days > s.max_days) && !(o.allowed ?? []).includes("slow")) { slow = Math.min(slow ?? 999, m.days ?? 999); continue; }
        plans.push({ from, items, method: m.name, total: cents(items.reduce((a, i) => a + i.unit_cost * i.quantity, 0) + m.price) });
      }
    }
    if (plans.length) return plans.sort((a, b) => a.total - b.total)[0];
  }
  if (slow !== null) throw new Hold("slow", `Delivery takes ${slow === 999 ? "an unknown time" : `up to ${slow} days`}. You said ${s.max_days} at most`);
  if (stocked) throw new Hold("nowhere", `Your seller can't deliver to ${to.country || to.country_code}`);
  throw new Hold("stock", `“${options[0].product.title}”${options.length > 1 ? " or something else in this order" : ""} is sold out at your seller${s.use_backups ? ", and there's no backup in stock" : ""}`, 6 * HOUR);
}

const failPurchase = async (ctx: Ctx, o: Order, p: Purchase, error: string) => { await ctx.sys.update("supplier_orders", p.id, { status: "failed", error }, { status: p.status }); await ctx.sys.update("orders", o.id, { status: "new" }, { status: "supplier_approved" }); };

async function place(ctx: Ctx, o: Order, p: Purchase, s: AutopilotSettings, store: StorePort, supplier: SupplierPort) {
  const x = await checkOrder(ctx, o, s, store); if (!x) { await ctx.sys.update("supplier_orders", p.id, { status: "cancelled" }, { status: "claimed" }); throw new Later(0); }
  let r; try { r = await supplier.create(ctx, p, x.address!, p.items); }
  catch (e) { if (isNo(e)) { await failPurchase(ctx, o, p, (e as Error).message); throw new Hold("refused", (e as Error).message); } throw e; } // silence is safe: the same key finds the same order next time
  const n = await ctx.sys.update("supplier_orders", p.id, { status: "created", external_id: r.external_id }, { status: "claimed" }); if (!n) throw new Later(MIN);
  await note(ctx, o, "ordered", `${o.order_number}: asked ${supplier.name} to send ${p.items.map((i) => `${i.quantity} × ${i.label}`).join(", ")}${p.test ? " (test, no real money)" : ""}`, { reference: p.request_key }); return n;
}
const isNo = (e: unknown): e is ExternalError & { reason: string } => e instanceof ExternalError && "reason" in e;

async function payFor(ctx: Ctx, o: Order, p: Purchase, s: AutopilotSettings, store: StorePort, supplier: SupplierPort): Promise<Purchase> {
  const ok = (c: string) => (o.allowed ?? []).includes(c);
  // The customer may have cancelled a second ago.
  const x = await checkOrder(ctx, o, s, store);
  if (!x) { await supplier.discard(ctx, p).catch(() => {}); await ctx.sys.update("supplier_orders", p.id, { status: "cancelled" }, { status: "created" }); throw new Later(0); }
  let r; try { r = await supplier.prepare(ctx, p); } catch (e) { if (!isNo(e)) throw e;
    // Refused before any payment. Remove it, make sure it's really gone, and only then look for another way to buy, once.
    if (e.reason !== "gone") await supplier.discard(ctx, p).catch(() => {});
    const gone = e.reason === "gone" || ["missing", "cancelled"].includes((await supplier.status(ctx, p).catch(() => null))?.state ?? "");
    if (!gone) throw new Hold("refused", e.message, 6 * HOUR);
    await failPurchase(ctx, o, p, e.message); if (p.attempt < 2) { await note(ctx, o, "retry", `${o.order_number}: ${e.message} Nothing was paid. I'll look for another way to buy it.`); throw new Later(MIN); }
    throw new Hold("refused", e.message);
  }
  if (r.paid) { const n = await ctx.sys.update("supplier_orders", p.id, { status: "paid", paid_at: new Date().toISOString(), amount: p.amount ?? p.quoted, reserved_at: p.reserved_at ?? new Date().toISOString() }, { status: "created" }); return afterPaid(ctx, o, n ?? p); }
  // The exact price is known now. It has to match what was planned, and leave the owner enough.
  if (r.amount > Number(p.quoted) * 1.05 + 0.5 && !ok("price_up")) throw new Hold("price_up", `The price went up from ${usd(Number(p.quoted))} to ${usd(r.amount)}`);
  const keep = leftOver(x.total, x.refunded, x.currency, r.amount, s); if (keep !== null && keep < Number(s.min_profit) && !ok("loss")) throw new Hold("loss", keep < 0 ? `You'd lose ${usd(-keep)} on this order` : `You'd only keep ${usd(keep)} from this order`);
  if (!p.test) { const b = await supplier.balance(ctx); if (b < r.amount) throw new Hold("balance", `Your ${supplier.name} wallet has ${usd(b)}. This order needs ${usd(r.amount)}. Add money there and I'll carry on`, 30 * MIN); }
  const n = await ctx.sys.update("supplier_orders", p.id, { shipment_id: r.shipment_id, pay_id: r.pay_id }, { status: "created" }); if (!n) throw new Later(MIN);

  const gate = await ctx.sys.reserveSpend(p.id, r.amount, ok("over"));
  if (gate === "over_order") throw new Hold("over", `This order costs ${usd(r.amount)}. You said ${usd(Number(s.max_order))} at most`);
  if (gate === "over_day") throw new Hold("over", `This would go over the ${usd(Number(s.max_day))} you set for one day`, 3 * HOUR);
  if (gate === "over_month") throw new Hold("over", `This would go over the ${usd(Number(s.max_month))} you set for one month`, DAY);
  if (gate !== "ok") throw new Later(5 * MIN); // switched off, stopped, or already being paid
  const paying = (await ctx.sys.get("supplier_orders", p.id))!;
  try { await supplier.pay(ctx, paying); }
  catch (e) {
    if (isNo(e)) { // a clear no: nothing was charged, so give the money back to the limits
      await ctx.sys.update("supplier_orders", p.id, { status: "created", reserved_at: null, pay_id: null, error: e.message }, { status: "paying" });
      if (e.reason === "expired") throw new Later(MIN);
      throw e.reason === "balance" ? new Hold("balance", `Your ${supplier.name} wallet is too low for ${usd(r.amount)}. Add money there and I'll carry on`, 30 * MIN) : new Hold("refused", e.message, 6 * HOUR);
    }
    await note(ctx, o, "checking", `${o.order_number}: I'm not sure the payment went through. I'll check before doing anything else.`); throw new Later(2 * MIN);
  }
  const paid = await ctx.sys.update("supplier_orders", p.id, { status: "paid", paid_at: new Date().toISOString(), error: null }, { status: "paying" }); return afterPaid(ctx, o, paid!);
}

/** A payment was started and the answer never came. Look first. Only pay again when the supplier says it's still unpaid, and only with the same payment number. */
async function settle(ctx: Ctx, o: Order, p: Purchase, s: AutopilotSettings, supplier: SupplierPort): Promise<Purchase> {
  const st = await supplier.status(ctx, p);
  if (["paid", "shipped", "delivered"].includes(st.state)) return afterPaid(ctx, o, (await ctx.sys.update("supplier_orders", p.id, { status: "paid", paid_at: new Date().toISOString(), error: null }, { status: "paying" }))!);
  if (s.enabled && st.state === "unpaid" && Date.now() - Date.parse(p.reserved_at!) > 10 * MIN && o.tries < 3) {
    await ctx.sys.update("orders", o.id, { tries: o.tries + 1 });
    try { await supplier.pay(ctx, p); } catch (e) { if (isNo(e)) { await ctx.sys.update("supplier_orders", p.id, { status: "created", reserved_at: null, pay_id: null, error: e.message }, { status: "paying" }); throw new Later(MIN); } throw new Later(10 * MIN); }
    return afterPaid(ctx, o, (await ctx.sys.update("supplier_orders", p.id, { status: "paid", paid_at: new Date().toISOString(), error: null }, { status: "paying" }))!);
  }
  if (Date.now() - Date.parse(p.reserved_at!) < HOUR) throw new Later(5 * MIN);
  throw new Hold("unclear", `I can't tell if ${supplier.name} got the payment. Look on their website for order ${p.request_key}. I won't pay again until I'm sure`, HOUR);
}
async function afterPaid(ctx: Ctx, o: Order, p: Purchase) {
  const s = await settings(ctx), rate = o.currency === "USD" ? 1 : Number(s.usd_rate) || 1;
  await ctx.sys.update("orders", o.id, { status: "supplier_ordered", supplier_order_ref: p.request_key, cost_total: cents(Number(p.amount) * rate) }, { status: "supplier_approved" });
  await note(ctx, o, "paid", `${o.order_number}: paid ${usd(Number(p.amount))}${p.test ? " in test mode, so no real money moved" : ""}`, { amount: p.amount, test: p.test }); return p;
}

/** After paying: wait for a real shipment, tell the store, then watch the parcel until it arrives. */
async function follow(ctx: Ctx, o0: Order, p: Purchase, s: AutopilotSettings, store: StorePort, supplier: SupplierPort): Promise<void> {
  const o = (await ctx.sys.get("orders", o0.id))!; if (!["paid", "shipped"].includes(p.status)) return;
  await unhold(ctx, o, "watching");
  if (p.test && !ctx.demo) { await ctx.sys.update("supplier_orders", p.id, { status: "cancelled", error: "Test finished" }, { status: p.status }); await finish(ctx, o, { status: "new", supplier_order_ref: null, cost_total: null }, "the test worked. Nothing was really bought, so this order still has to be sent", "manual"); return; }
  const st = await supplier.status(ctx, p);
  if (st.state === "cancelled") { await ctx.sys.update("supplier_orders", p.id, { status: "cancelled", error: "Cancelled by the supplier" }, { status: p.status }); await ctx.sys.update("orders", o.id, { status: "new" }, { status: "supplier_ordered" }); throw new Hold("supplier_cancelled", `${supplier.name} cancelled this one. Check they gave your money back, then press the button and I'll buy it again`); }
  if (["cancelled", "refunded"].includes(o.status) && p.status === "paid" && st.state === "paid") throw new Hold("customer_cancelled", `${first(o)} cancelled, but I'd already bought it. Ask ${supplier.name} to stop order ${p.request_key}`, DAY);

  // "Shipped" needs both the supplier's word and a tracking number. A number on its own can just be a printed label.
  if (p.status === "paid") {
    if (!["shipped", "delivered"].includes(st.state) || !st.number) { await late(ctx, o, p, s, Date.parse(p.paid_at!), 5, `${supplier.name} still hasn't sent it`); throw new Later(6 * HOUR); }
    const track = { tracking_number: st.number, carrier: st.carrier, tracking_url: st.url };
    const f = await store.ship(ctx, o.external_id!, { number: st.number, carrier: st.carrier, url: st.url, tell: s.tell_customers });
    p = (await ctx.sys.update("supplier_orders", p.id, { status: "shipped", ...track }, { status: "paid" })) ?? p;
    await ctx.sys.update("orders", o.id, { fulfillment_id: f, shipped_at: new Date().toISOString(), tracking_number: st.number, carrier: st.carrier, ...(["cancelled", "refunded", "delivered"].includes(o.status) ? {} : { status: "shipped" }) });
    await note(ctx, o, "shipped", `${o.order_number}: on its way to ${first(o)}. Tracking number ${st.number}${s.tell_customers ? ". Your store sent it to them" : ""}`);
  } else if (st.number && st.number !== p.tracking_number) { // the parcel got a new number on the way
    await ctx.sys.update("supplier_orders", p.id, { tracking_number: st.number, carrier: st.carrier, tracking_url: st.url }); await ctx.sys.update("orders", o.id, { tracking_number: st.number, carrier: st.carrier }); await note(ctx, o, "tracking", `${o.order_number}: new tracking number ${st.number}`);
  }
  const now = (await ctx.sys.get("orders", o.id))!;
  if (st.state !== "delivered") { await late(ctx, now, p, s, Date.parse(now.shipped_at ?? p.paid_at!), s.max_days, "It's taking longer than it should"); throw new Later(6 * HOUR); }
  if (now.fulfillment_id) await store.delivered(ctx, now.fulfillment_id).catch((e) => console.error("delivered event", e));
  await ctx.sys.update("supplier_orders", p.id, { status: "delivered" }, { status: "shipped" });
  if (s.tell_customers) await tellCustomer(ctx, now, `delivered-${o.id}`, "Your order has arrived", `Hi ${first(o)},\n\nYour order ${o.order_number} has been delivered. We hope you love it.\n\nIf something isn't right, just reply to your order email.`);
  await finish(ctx, now, { status: ["cancelled", "refunded"].includes(now.status) ? now.status : "delivered", delivered_at: new Date().toISOString() }, `${first(o)} has it`);
}
async function finish(ctx: Ctx, o: Order, patch: Partial<Order>, summary: string, autopilot: "done" | "manual" = "done") {
  await ctx.sys.update("orders", o.id, { ...patch, autopilot, hold_code: null, exception: null, next_run_at: null, tries: 0 }); for (const a of await ctx.sys.list("alerts", { eq: { order_id: o.id, resolved_at: null } })) await ctx.sys.update("alerts", a.id, { resolved_at: new Date().toISOString() }); await note(ctx, o, autopilot, `${o.order_number}: ${summary}`);
}
/** Late parcels: the customer hears it once, and the owner sees it. */
async function late(ctx: Ctx, o: Order, p: Purchase, s: AutopilotSettings, since: number, days: number, why: string) {
  if (Date.now() - since < days * DAY) return; const key = `late:${p.id}:${p.status}`;
  if (o.delay_told_at && Date.parse(o.delay_told_at) > since) return;
  const told = s.tell_customers && (await tellCustomer(ctx, o, `delay-${p.id}-${p.status}`, "Your order is running late", `Hi ${first(o)},\n\nSorry, your order ${o.order_number} is taking longer than we expected. It has not been forgotten, and we're watching it for you.\n\n${o.tracking_number ? `Tracking number: ${o.tracking_number}\n\n` : ""}If you'd rather have your money back, tell us and we'll help.`));
  await ctx.sys.update("orders", o.id, { delay_told_at: new Date().toISOString() });
  await alert(ctx, { key, kind: "late", message: `${o.order_number}: ${why}. ${told ? `I told ${first(o)}` : `I couldn't tell ${first(o)}, because email isn't set up`}`, order_id: o.id });
  await note(ctx, o, "late", `${o.order_number}: ${why}.${told ? ` I told ${first(o)}.` : ""}`);
}
/** True only when the email service really took the message. */
export async function tellCustomer(ctx: Ctx, o: Order, key: string, subject: string, text: string) {
  if (!o.customer_email) return false; if (ctx.demo) return true; if (!emailConfigured()) return false;
  try { await sendEmail(o.customer_email, subject, text, key); return true; } catch (e) { console.error("customer email", e); return false; }
}

// ---- What a person can decide about a held order
export async function release(ctx: Ctx, id: string, how: "again" | "allow" | "mine") {
  const o = await ctx.sys.get("orders", id); if (!o || o.autopilot !== "held") throw new AppError("This order doesn't need you any more.", 409, "not_held");
  if (o.run_lock && Date.parse(o.run_lock) > Date.now()) throw new AppError("I'm working on this order right now. Try again in a minute.", 409, "busy");
  if (how === "mine") {
    const live = (await ctx.sys.list("supplier_orders", { eq: { order_id: o.id } })).find((p) => !["failed", "cancelled"].includes(p.status));
    if (live && !["claimed", "created"].includes(live.status)) throw new AppError("I've already paid for this one, so I have to keep following it.", 409, "already_paid");
    if (live) { await portsFor(ctx).supplier.discard(ctx, live).catch(() => {}); await ctx.sys.update("supplier_orders", live.id, { status: "cancelled", error: "Taken over by a person" }, { status: ["claimed", "created"] }); }
    if (!(await ctx.sys.update("orders", o.id, { autopilot: "manual", hold_code: null, exception: null, next_run_at: null, tries: 0, ...(o.status === "supplier_approved" ? { status: "new" as const } : {}) }, { autopilot: "held" }))) throw new AppError("This order moved on. Look again.", 409);
    await clearAlert(ctx, `order:${o.id}`); await note({ ...ctx }, o, "manual", `${o.order_number}: you're doing this one yourself`); return ctx.sys.get("orders", id);
  }
  if (how === "allow" && !canAllow(o.hold_code)) throw new AppError("This can't be skipped. It has to be fixed first.", 409, "not_allowed");
  await ctx.sys.update("orders", o.id, { next_run_at: at(0), tries: 0, ...(how === "allow" ? { allowed: [...new Set([...(o.allowed ?? []), o.hold_code!])] } : {}) }, { autopilot: "held" });
  await log(ctx, `autopilot.${how}`, how === "allow" ? `Said OK to ${o.order_number}: ${o.exception}` : `Asked to try ${o.order_number} again`, { ...HANDLED, entity_id: o.id, is_demo: o.is_demo });
  return advance(ctx, id);
}
