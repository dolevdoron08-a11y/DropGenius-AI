import "server-only";
import { TEMPLATE_MARK } from "./ai/templates";
import { assertNotStopped, log, requireAdmin, type Ctx } from "./context";
import { hashPayload, randomToken } from "./crypto";
import { emailConfigured } from "./env";
import { AppError, ExternalError } from "./errors";
import { sendEmail } from "./integrations/email";
import * as meta from "./integrations/meta";
import * as shopify from "./integrations/shopify";
import { door, snapshot, variantsOf } from "./integrations/shopify-sync";
import type { ActionType, Approval, Campaign, Order, Product } from "./types";

const must = <T,>(v: T | null, what: string): T => { if (!v) throw new AppError(`That ${what} no longer exists.`, 404, "not_found"); return v; };
const money = (n: number, c: string) => new Intl.NumberFormat("en-US", { style: "currency", currency: c }).format(n);
export interface RequestInput { action_type: ActionType; entity_id: string; amount?: number; reason?: string; subject?: string; body?: string }

/** Builds the frozen snapshot the person approves. Whatever is in `payload` is exactly what runs. */
async function draft(ctx: Ctx, i: RequestInput): Promise<Partial<Approval>> {
  const cur = ctx.workspace.currency;
  if (i.action_type === "publish_product") {
    const p = must(await ctx.db.get("products", i.entity_id), "product");
    if (!(Number(p.price) > 0)) throw new AppError(`Set a price for “${p.title}” before publishing.`, 409, "not_ready");
    if (!p.description) throw new AppError(`Write a description for “${p.title}” before publishing.`, 409, "not_ready");
    if (!ctx.demo && !p.is_demo && p.description.includes(TEMPLATE_MARK)) throw new AppError(`“${p.title}” still has the demo template text. Write a real description first.`, 409, "not_ready");
    const { id, title, description, page, seo_title, seo_description, tags, image_urls, price, external_id, synced } = p;
    if (external_id && synced && Number(price) !== Number(synced.price) && new Set((p.variants ?? []).map((v) => v.price)).size > 1) throw new AppError(`“${title}” has versions with different prices. Tell me which version to change instead.`, 409, "mixed_prices");
    return { title: external_id ? `Update “${title}” in the store` : `Publish “${title}”`, summary: `${external_id ? "Changes what shoppers see" : "Lists it in your store"} at ${money(Number(price), cur)} with ${image_urls.length} photo${image_urls.length === 1 ? "" : "s"}. It will be visible to shoppers.`, payload: { product: { id, title, description, page, seo_title, seo_description, tags, image_urls, price, external_id, synced } }, entity_table: "products", is_demo: p.is_demo };
  }
  if (i.action_type === "launch_campaign") {
    const c = must(await ctx.db.get("campaigns", i.entity_id), "campaign");
    if (c.status !== "draft") throw new AppError("That campaign has already been launched.", 409, "not_ready");
    if (!(Number(c.daily_budget) > 0)) throw new AppError("Set a daily budget first.", 409, "not_ready");
    const total = Number(c.daily_budget) * c.days;
    return { title: `Launch “${c.name}”`, summary: `Creates the campaign in Meta with a budget of ${money(Number(c.daily_budget), cur)} a day. About ${money(total, cur)} over the ${c.days} days you planned. It arrives paused, so spending starts only when you switch it on in Ads Manager.`, payload: { campaign: { id: c.id, name: c.name, objective: c.objective, daily_budget: c.daily_budget, days: c.days }, currency: cur }, amount: total, currency: cur, entity_table: "campaigns", is_demo: c.is_demo };
  }
  const o = must(await ctx.db.get("orders", i.entity_id), "order");
  const common = { currency: o.currency, entity_table: "orders", is_demo: o.is_demo };
  if (i.action_type === "place_supplier_order") {
    if (o.status !== "new") throw new AppError(`Order ${o.order_number} has already been sent to a supplier.`, 409, "not_ready");
    if (["queued", "watching", "held"].includes(o.autopilot ?? "")) throw new AppError(`I'm already looking after order ${o.order_number}. Press “I'll do this one” on it first.`, 409, "autopilot");
    if (o.exception) throw new AppError(`Resolve the problem on order ${o.order_number} first: ${o.exception}`, 409, "not_ready");
    const s = o.supplier_id ? await ctx.db.get("suppliers", o.supplier_id) : null;
    if (!s) throw new AppError(`Choose a supplier for order ${o.order_number} first.`, 409, "not_ready");
    if (o.cost_total === null) throw new AppError(`Add the supplier cost for order ${o.order_number} first.`, 409, "not_ready");
    return { ...common, title: `Order ${o.order_number} from ${s.name}`, summary: `${o.line_items.map((l) => `${l.quantity} × ${l.title}`).join(", ") || `${o.quantity} item(s)`}, shipped to ${o.shipping_country ?? "the customer"}. Expected cost ${money(Number(o.cost_total), o.currency)}.`, payload: { order: { id: o.id, order_number: o.order_number, line_items: o.line_items, cost_total: o.cost_total, currency: o.currency }, supplier: { id: s.id, name: s.name } }, amount: Number(o.cost_total) };
  }
  if (i.action_type === "issue_refund") {
    const left = Math.round((Number(o.total) - Number(o.refunded_total)) * 100) / 100, amount = Math.round((i.amount ?? left) * 100) / 100;
    if (!(amount > 0) || amount > left) throw new AppError(`Enter an amount up to ${money(left, o.currency)}.`, 422, "invalid");
    return { ...common, title: `Refund ${money(amount, o.currency)} on ${o.order_number}`, summary: `Returns the money to ${o.customer_name ?? "the customer"}'s original payment method. Reason: ${i.reason || "none given"}. This can't be undone.`, payload: { order: { id: o.id, order_number: o.order_number, external_id: o.external_id }, amount, reason: i.reason ?? "" }, amount };
  }
  if (!o.customer_email) throw new AppError(`Order ${o.order_number} has no email address.`, 409, "not_ready");
  if (!i.subject?.trim() || !i.body?.trim()) throw new AppError("Write a subject and a message.", 422, "invalid");
  return { ...common, title: `Email ${o.customer_name ?? o.customer_email} about ${o.order_number}`, summary: `Sends to ${o.customer_email}. Subject: “${i.subject}”.`, payload: { order: { id: o.id, order_number: o.order_number }, to: o.customer_email, subject: i.subject, body: i.body } };
}

export async function requestApproval(ctx: Ctx, i: RequestInput, via: { task_id?: string; assistant?: boolean } = {}): Promise<Approval> {
  const d = await draft(ctx, i);
  // Two emails about one order are fine; two open refunds or launches of one thing are not.
  const a = await ctx.sys.insert("approvals", {
    ...d, action_type: i.action_type, entity_id: i.entity_id, payload_hash: hashPayload(d.payload), idempotency_key: `${i.action_type}:${randomToken()}`, status: "pending",
    requested_by: ctx.user.id, requested_via: via.assistant ? "assistant" : "user", task_id: via.task_id ?? null, expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
  }).catch((e) => { throw e instanceof AppError && e.code === "duplicate" ? new AppError("This is already waiting in the Approval Center.", 409, "duplicate") : e; });
  await log(ctx, "approval.requested", `Asked for approval: ${a.title}`, { entity_table: "approvals", entity_id: a.id, is_demo: a.is_demo, actor_type: via.assistant ? "assistant" : "user" });
  return a;
}

/** Marks requests that ran out of time, and any that were interrupted mid-run. */
export async function sweepApprovals(ctx: Ctx) {
  const now = Date.now();
  for (const a of await ctx.sys.list("approvals", { in: { status: ["pending", "executing"] } })) {
    if (a.status === "pending" && Date.parse(a.expires_at) < now) await ctx.sys.update("approvals", a.id, { status: "expired" }, { status: "pending" });
    if (a.status === "executing" && Date.parse(a.updated_at) < now - 5 * 60_000) await ctx.sys.update("approvals", a.id, { status: "unknown", error: "This was interrupted, so it may or may not have gone through. Check the outside service before asking again." }, { status: "executing" });
  }
}

export async function decide(ctx: Ctx, id: string, decision: "approve" | "reject", note = ""): Promise<Approval> {
  requireAdmin(ctx);
  await sweepApprovals(ctx);
  if (decision === "approve") await assertNotStopped(ctx);
  const a = await ctx.sys.update("approvals", id, { status: decision === "approve" ? "approved" : "rejected", decided_by: ctx.user.id, decided_at: new Date().toISOString(), decision_note: note || null }, { status: "pending" });
  if (!a) throw new AppError("This request was already decided or has expired.", 409, "already_decided");
  await log(ctx, `approval.${decision === "approve" ? "approved" : "rejected"}`, `${decision === "approve" ? "Approved" : "Rejected"}: ${a.title}`, { entity_table: "approvals", entity_id: a.id, is_demo: a.is_demo });
  return decision === "approve" ? execute(ctx, a.id) : a;
}

/** The only place in the app that performs one of the five protected actions. */
export async function execute(ctx: Ctx, id: string): Promise<Approval> {
  requireAdmin(ctx);
  await assertNotStopped(ctx);
  const a = await ctx.sys.update("approvals", id, { status: "executing", error: null }, { status: ["approved", "failed"] });
  if (!a) throw new AppError("This request isn't approved, or it's already running.", 409, "not_approved");
  const finish = async (patch: Partial<Approval>) => must(await ctx.sys.update("approvals", id, patch, { status: "executing" }), "request");
  try {
    if (hashPayload(a.payload) !== a.payload_hash) throw new AppError("The request changed after it was approved, so it was stopped.", 409, "tampered");
    const result = await perform(ctx, a);
    const done = await finish({ status: "executed", executed_at: new Date().toISOString(), result });
    await log(ctx, `approval.${result.simulated ? "simulated" : "executed"}`, result.message, { entity_table: a.entity_table, entity_id: a.entity_id, is_demo: a.is_demo, metadata: { approval_id: a.id } });
    return done;
  } catch (e) {
    const unknown = e instanceof ExternalError && e.unknown;
    if (!(e instanceof AppError)) console.error("execution failed", e);
    const message = (e instanceof AppError ? e.message : "Something went wrong on our side.") + (unknown ? " It may have gone through anyway, so check the outside service before asking again." : "");
    await log(ctx, "approval.failed", `Didn't complete: ${a.title}. ${message}`, { entity_table: a.entity_table, entity_id: a.entity_id, is_demo: a.is_demo });
    return finish({ status: unknown ? "unknown" : "failed", error: message });
  }
}

const published = (r: shopify.Published): Partial<Product> => ({ synced: snapshot(r.remote), variants: variantsOf(r.remote), external_updated_at: r.remote.updatedAt });
type Result = NonNullable<Approval["result"]>;
async function perform(ctx: Ctx, a: Approval): Promise<Result> {
  // Sample rows and demo workspaces never reach a real service.
  const sim = ctx.demo || a.is_demo, x = a.payload, now = new Date().toISOString();
  switch (a.action_type) {
    case "publish_product": {
      const snap = x.product as Product;
      const mine = must(await ctx.sys.get("products", snap.id), "product");
      if (sim) { await ctx.sys.update("products", snap.id, { status: "simulated" }); return { simulated: true, message: `Simulated: “${snap.title}” would now be live in your store` }; }
      // $20 must never go live as ₪20.
      const [shop] = await ctx.sys.list("stores", { eq: { platform: "shopify", status: "connected", is_demo: false }, limit: 1 }); if (shop?.currency && shop.currency !== ctx.workspace.currency) throw new AppError(`Your store sells in ${shop.currency}, but this price is in ${ctx.workspace.currency}. Open Shopify in the menu and press “Count in ${shop.currency} from now on” first.`, 409, "currency");
      // The newest link to Shopify counts, so approving two requests can't make two listings.
      const r = await shopify.publishProduct(ctx, { ...snap, external_id: mine.external_id });
      await ctx.sys.update("products", snap.id, { external_id: r.external_id, external_url: r.url, ...(r.visible ? { status: "published", published_at: mine.published_at ?? now } : {}), ...(r.remote ? published(r) : {}) });
      if (!r.visible) return { message: `“${snap.title}” is saved in Shopify, but shoppers can't see it yet. ${r.note ?? "Shopify hasn't put it on your Online Store yet"}`, url: r.url, partial: true };
      if (r.remote) await door(ctx, r.remote);
      return { message: `Shopify confirmed “${snap.title}” is in your Online Store${r.locked ? ". Your store still has a password page, so shoppers can't get in until you turn that off in Shopify" : ""}`, url: r.remote.onlineStoreUrl ?? r.url };
    }
    case "launch_campaign": {
      const c = x.campaign as Campaign;
      if (sim) { await ctx.sys.update("campaigns", c.id, { status: "simulated" }); return { simulated: true, message: `Simulated: “${c.name}” would now be waiting, paused, in Meta` }; }
      const r = await meta.createCampaign(ctx, c, x.currency, a.id.slice(0, 8));
      await ctx.sys.update("campaigns", c.id, { status: "created_paused", external_id: r.external_id });
      return { message: `Meta created “${c.name}”, paused. Add an ad set and creative in Ads Manager, then switch it on`, url: r.url };
    }
    case "place_supplier_order": {
      const o = x.order as Order;
      const cur = must(await ctx.sys.get("orders", o.id), "order"); if (["queued", "watching", "held"].includes(cur.autopilot ?? "")) throw new AppError("The autopilot has taken this order.", 409, "autopilot");
      const u = await ctx.sys.update("orders", o.id, { status: "supplier_approved", autopilot: "manual" }, { status: "new", autopilot: cur.autopilot ?? null });
      if (!u) throw new AppError("The order moved on since this was requested.", 409, "stale");
      return { simulated: sim || undefined, message: `Order ${o.order_number} is approved. Place it with ${x.supplier.name}, then enter their reference in Orders` };
    }
    case "issue_refund": {
      const o = must(await ctx.sys.get("orders", x.order.id), "order"), amount = Number(x.amount), total = Math.round((Number(o.refunded_total) + amount) * 100) / 100;
      if (total > Number(o.total)) throw new AppError("This would refund more than the customer paid.", 409, "stale");
      if (!sim) {
        if (!o.external_id) throw new AppError("This order was added by hand, so there's no payment to refund from here. Refund it where the customer paid.", 409, "no_payment");
        await shopify.refund(ctx, o.external_id, amount, x.reason || "Refund", a.idempotency_key);
      }
      await ctx.sys.update("orders", o.id, { refunded_total: total, ...(total >= Number(o.total) ? { status: "refunded" } : {}), ...(o.autopilot === "held" ? { next_run_at: new Date().toISOString() } : {}) });
      return { simulated: sim || undefined, message: `${sim ? "Simulated refund" : "Shopify confirmed the refund"} of ${money(amount, o.currency)} on ${o.order_number}` };
    }
    case "send_customer_message": {
      if (sim) return { simulated: true, message: `Simulated: the email to ${x.to} was not really sent` };
      if (!emailConfigured()) throw new AppError("Email isn't set up. Add RESEND_API_KEY and EMAIL_FROM on the server.", 409, "email_not_configured");
      await sendEmail(x.to, x.subject, x.body, a.idempotency_key);
      return { message: `Resend accepted the email to ${x.to}` };
    }
  }
}
