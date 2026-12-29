import "server-only";
import { cache } from "react";
import { isAdmin, requireCtx } from "./context";
import { settings } from "./autopilot/engine";
import { guideState, needsYou } from "./guide";
import { marketing } from "./marketing/studio";
import { connections } from "./status";
import type { ActionType } from "./types";
/** Everything the simple screens need, read once per request. */
export const easy = cache(async () => {
  const ctx = await requireCtx();
  const [products, campaigns, orders, open, conn, auto, all, mkt] = await Promise.all([ctx.db.list("products"), ctx.db.list("campaigns"), ctx.db.list("orders", { order: "placed_at", desc: false, limit: 1000 }), ctx.db.list("approvals", { eq: { status: "pending" }, desc: false }), connections(ctx), settings(ctx), ctx.db.list("alerts", { eq: { resolved_at: null }, desc: false, limit: 200 }), marketing(ctx)]), alerts = all.filter((a) => !a.key.startsWith("mkt:")), marketAlerts = all.filter((a) => a.key.startsWith("mkt:"));
  const state = guideState(ctx.workspace, products, campaigns, orders), p = state.product;
  const waitingFor = (t: ActionType, id?: string) => open.find((a) => a.action_type === t && a.entity_id === id) ?? null;
  return { ctx, auto, alerts, mkt, marketAlerts, conn, state, open, orders, queue: orders.filter(needsYou), waitingFor, common: { product: p, currency: ctx.workspace.currency, practice: ctx.demo || !!p?.is_demo, canSay: isAdmin(ctx), stopped: ctx.workspace.emergency_stop } };
});
