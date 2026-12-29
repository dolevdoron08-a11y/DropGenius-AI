import "server-only";
import { generate } from "./ai/client";
import { planSchema } from "./ai/schemas";
import { demoPlan } from "./ai/templates";
import { requestApproval } from "./approvals";
import { assertNotStopped, log, type Ctx } from "./context";
import { AppError } from "./errors";
import * as svc from "./services";
import type { AiTask, Product, Step } from "./types";

const LEASE_MS = 5 * 60_000;
const limits: Partial<Record<Step["kind"], number>> = { find_products: 20, create_product_pages: 20, create_video_ads: 10, create_social_posts: 12 };

export async function plan(ctx: Ctx, command: string): Promise<AiTask> {
  const [products, recent] = await Promise.all([ctx.db.list("products", { limit: 30 }), ctx.db.list("ai_tasks", { limit: 4 })]);
  const g = await generate(ctx, {
    schema: planSchema, rules: true, demo: () => demoPlan(command, ctx.workspace.target_market),
    data: { request: command, target_market: ctx.workspace.target_market, products_on_file: products.map((p) => p.title), recent_requests: recent.map((t) => ({ request: t.command, reply: t.reply })) },
    task: `You are the DropGenius assistant. The person's request is in "request". Turn it into an ordered plan using only the step kinds in the schema.
- find_products (niche, market, count): needed only when they want new products.
- compare_suppliers: compares supplier quotes on file for the products in this task.
- create_product_pages (count), create_video_ads (count), create_social_posts (count), draft_campaign (daily_budget).
- request_publish, request_campaign_launch: these only ask the person for approval. Include them only if the person asked to publish or launch.
- business_review: looks at their orders, products and campaigns.
Use the fewest steps that do what was asked. If it is a question or small talk, answer it in "reply" and return no steps. If they want something no step can do, say so in "reply".`,
  });
  const steps: Step[] = g.data.steps.slice(0, 10).map((s) => ({
    kind: s.kind, title: s.title.slice(0, 120), status: "pending", done: 0, total: null, notes: [],
    params: { niche: s.niche?.slice(0, 60) ?? "", market: s.market?.slice(0, 60) || ctx.workspace.target_market, count: s.count ? Math.min(Math.max(1, Math.round(s.count)), limits[s.kind] ?? 20) : undefined, daily_budget: s.daily_budget ? Math.min(Math.max(1, s.daily_budget), 10_000) : undefined },
  }));
  const t = await ctx.sys.insert("ai_tasks", { created_by: ctx.user.id, title: g.data.title.slice(0, 80) || command.slice(0, 80), command, reply: g.data.reply, provider: g.provider, steps, status: steps.length ? "planned" : "answered", version: 0, context: {} });
  if (steps.length) await log(ctx, "task.planned", `Planned “${t.title}” in ${steps.length} step${steps.length === 1 ? "" : "s"}`, { actor_type: "assistant", entity_table: "ai_tasks", entity_id: t.id });
  return t;
}

/**
 * Runs one unit of work (one page, one video...) and saves it. The browser calls this until the
 * task ends, so progress is real, serverless timeouts don't matter, and a stop takes effect between units.
 */
export async function runNext(ctx: Ctx, id: string): Promise<AiTask> {
  await assertNotStopped(ctx);
  const t = await ctx.sys.get("ai_tasks", id);
  if (!t) throw new AppError("That task no longer exists.", 404, "not_found");
  if (!["planned", "running"].includes(t.status)) return t;
  if (t.locked_until && Date.parse(t.locked_until) > Date.now()) throw new AppError("This task is already running in another tab.", 409, "busy");
  const i = t.steps.findIndex((s) => s.status !== "done"), step = t.steps[i];
  step.status = "running";
  const claim = await ctx.sys.update("ai_tasks", id, { status: "running", steps: t.steps, version: t.version + 1, locked_until: new Date(Date.now() + LEASE_MS).toISOString() }, { version: t.version, status: ["planned", "running"] });
  if (!claim) throw new AppError("This task is already running in another tab.", 409, "busy");
  let status: AiTask["status"] = "running";
  try {
    const r = await unit(ctx, t, step);
    step.total = r.total; step.done = Math.min(step.done + 1, r.total); if (r.note) step.notes.push(r.note);
    t.context = { ...t.context, ...r.context };
    if (step.done >= r.total) { step.status = "done"; if (i === t.steps.length - 1) status = "completed"; }
  } catch (e) {
    if (!(e instanceof AppError)) console.error("task step failed", e);
    step.status = "failed"; step.error = e instanceof AppError ? e.message : "Something went wrong on our side. Try again."; status = "failed";
  }
  const saved = await ctx.sys.update("ai_tasks", id, { steps: t.steps, context: t.context, status, version: t.version + 2, locked_until: null }, { version: t.version + 1, status: "running" });
  if (saved && status !== "running") await log(ctx, `task.${status}`, status === "completed" ? `Finished “${t.title}”` : `“${t.title}” stopped at: ${step.title}`, { actor_type: "assistant", entity_table: "ai_tasks", entity_id: id });
  return saved ?? (await ctx.sys.get("ai_tasks", id))!; // null when it was cancelled meanwhile
}
export async function cancel(ctx: Ctx, id: string) {
  const t = await ctx.sys.update("ai_tasks", id, { status: "cancelled", locked_until: null }, { status: ["planned", "running", "failed"] });
  if (!t) throw new AppError("That task has already finished.", 409);
  await log(ctx, "task.cancelled", `Cancelled “${t.title}”`, { entity_table: "ai_tasks", entity_id: id });
  return t;
}
export async function retry(ctx: Ctx, id: string) {
  const t = await ctx.sys.get("ai_tasks", id);
  if (t?.status !== "failed") throw new AppError("Only a failed task can be retried.", 409);
  const steps = t.steps.map((s) => (s.status === "failed" ? { ...s, status: "pending" as const, error: undefined } : s));
  const r = await ctx.sys.update("ai_tasks", id, { status: "running", steps, version: t.version + 1 }, { version: t.version, status: "failed" });
  if (!r) throw new AppError("That task just changed. Reload and try again.", 409);
  return r;
}

type Unit = { total: number; note: string; context?: AiTask["context"] };
async function targets(ctx: Ctx, t: AiTask): Promise<Product[]> {
  const ids = t.context.product_ids, all = (await ctx.db.list("products")).filter((p) => p.status !== "archived");
  const list = ids ? (ids.map((x) => all.find((p) => p.id === x)).filter(Boolean) as Product[]) : all;
  if (!list.length) throw new AppError("There are no products to work on. Add one in Product Hunter first.", 409, "no_products");
  return list;
}
async function unit(ctx: Ctx, t: AiTask, s: Step): Promise<Unit> {
  const n = s.done;
  switch (s.kind) {
    case "find_products": {
      const r = await svc.discover(ctx, { niche: s.params.niche ?? "", market: s.params.market ?? ctx.workspace.target_market, count: s.params.count ?? 5 });
      if (!r.products.length) throw new AppError("No products were found. Try a broader niche.", 404);
      return { total: 1, note: r.note, context: { product_ids: r.products.map((p) => p.id) } };
    }
    case "compare_suppliers": {
      const list = await targets(ctx, t), quotes = await ctx.db.list("supplier_quotes", { in: { product_id: list.map((p) => p.id) }, limit: 1000 });
      let picked = 0, saved = 0, incomplete = 0;
      for (const p of list) {
        const q = quotes.filter((x) => x.product_id === p.id && !x.label), full = q.filter((x) => x.shipping_known).sort((a, b) => svc.landed(a) - svc.landed(b));
        if (!full.length) { incomplete++; continue; }
        await svc.chooseQuote(ctx, p, full[0]); picked++; saved += svc.landed(full[full.length - 1]) - svc.landed(full[0]);
      }
      return { total: 1, note: `${picked ? `Picked the lowest total cost for ${picked} product${picked === 1 ? "" : "s"}, about $${(saved / picked).toFixed(2)} less per order than the dearest quote.` : "No complete quotes to compare."}${incomplete ? ` ${incomplete} need a quote with shipping: add one on the product's page.` : ""}` };
    }
    case "create_product_pages": {
      const all = await targets(ctx, t), list = (t.context.product_ids ? all : [...all].sort((a, b) => Number(!!a.page) - Number(!!b.page))).slice(0, s.params.count ?? 5);
      // Without a fixed list, the first call pins which products this step covers.
      const p = list[Math.min(n, list.length - 1)];
      const r = await svc.writePage(ctx, p, t.id);
      return { total: list.length, note: r.title, context: { product_ids: t.context.product_ids ?? list.map((x) => x.id) } };
    }
    case "create_video_ads": {
      const list = await targets(ctx, t), v = await svc.writeVideo(ctx, list[n % list.length], n, "", t.id);
      return { total: s.params.count ?? 3, note: v.title };
    }
    case "create_social_posts": { const [p] = await targets(ctx, t), r = await svc.writeSocial(ctx, p, s.params.count ?? 4, t.id); return { total: 1, note: `${r.length} posts for ${p.title}` }; }
    case "draft_campaign": {
      const list = await targets(ctx, t), quotes = await ctx.db.list("supplier_quotes", { limit: 1000 });
      const best = [...list].sort((a, b) => svc.scoreOf(b, quotes).total - svc.scoreOf(a, quotes).total)[0];
      const c = await svc.writeCampaign(ctx, best, s.params.daily_budget ?? 20);
      return { total: 1, note: `“${c.name}” at $${c.daily_budget} a day, for your highest-scoring product`, context: { campaign_ids: [...(t.context.campaign_ids ?? []), c.id] } };
    }
    case "request_publish": {
      const list = (await targets(ctx, t)).filter((p) => !["published", "simulated"].includes(p.status)).slice(0, s.params.count ?? 20); let ok = 0; const skipped: string[] = [];
      for (const p of list) try { await requestApproval(ctx, { action_type: "publish_product", entity_id: p.id }, { task_id: t.id, assistant: true }); ok++; } catch (e) { if (!(e instanceof AppError)) throw e; skipped.push(e.message); }
      return { total: 1, note: `${ok} publish request${ok === 1 ? " is" : "s are"} waiting for you in the Approval Center.${skipped.length ? ` Skipped ${skipped.length}: ${skipped[0]}` : ""}` };
    }
    case "request_campaign_launch": {
      const ids = t.context.campaign_ids ?? (await ctx.db.list("campaigns", { eq: { status: "draft" }, limit: 1 })).map((c) => c.id);
      if (!ids.length) throw new AppError("There's no draft campaign to launch.", 409);
      for (const id of ids) await requestApproval(ctx, { action_type: "launch_campaign", entity_id: id }, { task_id: t.id, assistant: true });
      return { total: 1, note: "The launch is waiting for you in the Approval Center. Nothing has been spent." };
    }
    case "business_review": { const a = await svc.writeInsights(ctx, t.id); return { total: 1, note: (a.content.items as { title: string; detail: string }[]).map((x) => `${x.title}: ${x.detail}`).join("\n") }; }
  }
}
