import { randomUUID } from "node:crypto";
import { demoDb } from "@/lib/db/demo";
import { DEMO_USER, DEMO_WS } from "@/lib/db/seed";
import type { Ctx } from "@/lib/context";
import type { Product } from "@/lib/types";
/** A context backed by in-memory storage. `live` takes the real integration code paths; fetch is then stubbed by the test. */
export async function makeCtx(live = false, over: Partial<Ctx> = {}): Promise<Ctx> {
  const db = demoDb(randomUUID()); await db.removeDemo();
  return { demo: !live, user: { id: DEMO_USER, email: "a@example.com", name: "A" }, workspace: (await db.get("workspaces", DEMO_WS))!, role: "owner", plan: "free", db, sys: db, root: db, stores: [], ...over };
}
export const addProduct = (ctx: Ctx, p: Partial<Product> = {}) => ctx.db.insert("products", { title: "Paw cup", price: 20, unit_cost: 3, shipping_cost: 2, description: "Cleans paws.", is_demo: ctx.demo, ...p });
export const addOrder = (ctx: Ctx, o = {}) => ctx.db.insert("orders", { order_number: "#1", total: 40, cost_total: 10, customer_email: "c@example.com", customer_name: "C", external_id: "gid://shopify/Order/1", is_demo: ctx.demo, ...o });
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
