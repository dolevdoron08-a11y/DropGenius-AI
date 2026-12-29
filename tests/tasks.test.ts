import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancel, plan, retry, runNext } from "@/lib/tasks";
import { discover } from "@/lib/services";
import { actions } from "@/lib/actions";
import type { Ctx } from "@/lib/context";
import { addOrder, addProduct, json, makeCtx } from "./helpers";
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
beforeEach(() => { delete process.env.ANTHROPIC_API_KEY; });
afterEach(() => vi.unstubAllGlobals());
const finish = async (ctx: Ctx, id: string) => { let t = await runNext(ctx, id); for (let i = 0; i < 60 && t.status === "running"; i++) t = await runNext(ctx, id); return t; };
const BRIEF = "Find 10 profitable pet products for the US market, compare suppliers, create product pages and prepare three advertising videos.";

describe("assistant in demo mode", () => {
  it("completes the example from the brief with real saved results", async () => {
    const ctx = await makeCtx(), t = await finish(ctx, (await plan(ctx, BRIEF)).id); expect(t.status).toBe("completed");
    const products = await ctx.db.list("products"); expect(products).toHaveLength(10); expect(products.every((p) => p.page && p.source === "demo" && p.is_demo)).toBe(true);
    expect(await ctx.db.list("generated_assets", { eq: { kind: "video" } })).toHaveLength(3); expect(await ctx.db.list("approvals")).toHaveLength(0);
  });
  it("asks for approval instead of publishing or launching", async () => { const ctx = await makeCtx(), t = await finish(ctx, (await plan(ctx, "find 2 kitchen products, write product pages, publish them, draft a campaign for $30 and launch it")).id); expect(t.status).toBe("completed"); const a = await ctx.db.list("approvals"); expect(a.map((x) => x.action_type).sort()).toEqual(["launch_campaign", "publish_product", "publish_product"]); expect(a.every((x) => x.status === "pending" && x.requested_via === "assistant")).toBe(true); expect((await ctx.db.list("campaigns"))[0]).toMatchObject({ daily_budget: 30, status: "draft" }); });
  it("stops between steps when the emergency stop is pressed", async () => { const ctx = await makeCtx(), t = await plan(ctx, BRIEF); await runNext(ctx, t.id); await ctx.sys.update("workspaces", ctx.workspace.id, { emergency_stop: true }); await expect(runNext(ctx, t.id)).rejects.toThrow(/emergency stop/); });
  it("runs each step once when two tabs press start", async () => { const ctx = await makeCtx(), t = await plan(ctx, "find 3 home products"); const r = await Promise.allSettled([runNext(ctx, t.id), runNext(ctx, t.id)]); expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1); expect(await ctx.db.list("products")).toHaveLength(3); });
  it("stays cancelled", async () => { const ctx = await makeCtx(), t = await plan(ctx, BRIEF); await runNext(ctx, t.id); await cancel(ctx, t.id); expect((await runNext(ctx, t.id)).status).toBe("cancelled"); });
  it("fails with a reason and can be retried", async () => { const ctx = await makeCtx(), t = await plan(ctx, "write 2 videos"), f = await runNext(ctx, t.id); expect(f.status).toBe("failed"); expect(f.steps[0].error).toMatch(/no products/i); await addProduct(ctx); await retry(ctx, t.id); expect((await finish(ctx, t.id)).status).toBe("completed"); });
  it("enforces the monthly limit", async () => { const ctx = await makeCtx(); await ctx.sys.consumeUsage("ai", 60, 60); await expect(plan(ctx, BRIEF)).rejects.toThrow(/used this month/); });
});

describe("with Claude connected (stubbed)", () => {
  const msg = (content: any[], stop_reason = "end_turn") => json({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", content, stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
  const text = (o: unknown) => ({ type: "text", text: typeof o === "string" ? o : JSON.stringify(o), citations: null });
  beforeEach(() => { process.env.ANTHROPIC_API_KEY = "k"; });
  it("keeps only links the search really returned", async () => {
    const bodies: any[] = []; vi.stubGlobal("fetch", async (_u: any, init: any) => { const b = JSON.parse(init.body); bodies.push(b); return b.tools ? msg([{ type: "server_tool_use", id: "s", name: "web_search", input: {} }, { type: "web_search_tool_result", tool_use_id: "s", content: [{ type: "web_search_result", url: "https://real.example/a", title: "Real", encrypted_content: "x", page_age: null }] }, text("notes")]) : msg([text({ products: [{ title: "Thing", why: "w", typical_price: 20, estimated_unit_cost: null, estimated_shipping: 3, competition: "c", risks: [], source_urls: ["https://real.example/a", "https://made-up.example"], competitors: [{ name: "Real", url: "https://real.example/a", price: 21 }, { name: "Fake", url: "https://made-up.example", price: 5 }] }] })]); });
    const ctx = await makeCtx(true), r = await discover(ctx, { niche: "pets", market: "US", count: 3 }), p = r.products[0];
    expect(p).toMatchObject({ source: "ai_estimate", is_demo: false, unit_cost: 0 }); expect(p.evidence.sources).toHaveLength(1); expect(p.competitors).toHaveLength(1); expect(bodies[1].output_config.format.type).toBe("json_schema");
  });
  it("gives the credit back when Claude fails or refuses", async () => { vi.stubGlobal("fetch", async () => msg([], "refusal")); const ctx = await makeCtx(true); await expect(plan(ctx, "hi")).rejects.toThrow(/didn.t want/); expect((await ctx.db.list("usage_counters"))[0].used).toBe(0); });
  it("ignores step kinds it doesn't know", async () => { vi.stubGlobal("fetch", async () => msg([text({ title: "t", reply: "r", steps: [{ kind: "issue_refund", title: "x", niche: null, market: null, count: null, daily_budget: null }] })])); await expect(plan(await makeCtx(true), "refund everyone")).rejects.toThrow(/right shape/); });
});
describe("actions", () => {
  const run = (ctx: Ctx, n: keyof typeof actions, i: unknown) => actions[n].run(ctx, actions[n].input.parse(i));
  it("can't record a supplier order without approval", async () => { const ctx = await makeCtx(), o = await addOrder(ctx); await expect(run(ctx, "order.placed", { id: o.id, supplier_order_ref: "1" })).rejects.toThrow(/Approve/); });
  it("ignores attempts to set protected columns", async () => { const ctx = await makeCtx(), p = await addProduct(ctx); await run(ctx, "product.update", { id: p.id, title: "New", status: "published", external_id: "1", is_demo: false }); expect(await ctx.db.get("products", p.id)).toMatchObject({ title: "New", status: "draft", external_id: null, is_demo: true }); });
  it("lets members stop work but not restart it", async () => { const ctx = { ...(await makeCtx()), role: "member" as const }; await run(ctx, "workspace.stop", { on: true }); await expect(run(ctx, "workspace.stop", { on: false })).rejects.toThrow(/owner or admin/); });
  it("rejects bad input", () => { expect(() => actions["product.update"].input.parse({ id: "x" })).toThrow(); expect(() => actions["product.update"].input.parse({ id: crypto.randomUUID(), image_urls: ["javascript:alert(1)"] })).toThrow(); expect(() => actions["supplier.save"].input.parse({ name: "a", url: "javascript:alert(1)", country: "", contact_email: "", notes: "" })).toThrow(); });
});
