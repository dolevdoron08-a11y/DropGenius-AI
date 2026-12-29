import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { isDemoMode } from "./env";
import { AppError } from "./errors";
import { demoDb } from "./db/demo";
import { DEMO_USER, DEMO_WS } from "./db/seed";
import { adminClient, supabaseDb, userClient } from "./db/supabase";
import { loadKeys } from "./vault";
import type { Db } from "./db/types";
import { PLANS, METRICS, type Metric } from "./plans";
import type { ActivityLog, Plan, Role, Workspace } from "./types";

export const DEMO_COOKIE = "dg_demo";
export interface Ctx {
  demo: boolean;
  user: { id: string; email: string; name: string };
  workspace: Workspace;
  role: Role;
  plan: Plan;
  /** As the signed-in person (RLS applies). */ db: Db;
  /** As the server. Use only for facts a browser must not be able to write. */ sys: Db;
  /** The account's first store, which holds the plan and the monthly limits. All stores of one account share them. */ root: Db;
  /** Every store this person can switch to. */ stores: StoreChoice[];
}
export interface StoreChoice { id: string; name: string; domain: string | null; ok: boolean }
export const STORE_COOKIE = "dg_store";

/** The signed-in person and their workspace, or null when signed out. */
export const getCtx = cache(async (): Promise<Ctx | null> => {
  if (isDemoMode()) {
    const sid = (await cookies()).get(DEMO_COOKIE)?.value;
    if (!sid) return null;
    const db = demoDb(sid);
    return { demo: true, user: { id: DEMO_USER, email: "demo@example.com", name: "Demo user" }, workspace: (await db.get("workspaces", DEMO_WS))!, role: "owner", plan: "free", db, sys: db, root: db, stores: [] };
  }
  await loadKeys();
  const client = await userClient();
  const { data } = await client.auth.getUser();
  if (!data.user) return null;
  const { data: m, error } = await client.from("workspace_members").select("workspace_id, role, created_at").eq("user_id", data.user.id).order("created_at").limit(50);
  const list = m ?? [], picked = (await cookies()).get(STORE_COOKIE)?.value, me = list.find((x) => x.workspace_id === picked) ?? list[0];
  if (error || !me) throw new AppError("No workspace was found for this account. Check that the database migration was applied.", 500, "no_workspace");
  return buildCtx(me.workspace_id, me.role as Role, { id: data.user.id, email: data.user.email ?? "", name: (data.user.user_metadata?.full_name as string) || (data.user.email ?? "").split("@")[0] }, supabaseDb(client, me.workspace_id), list.map((x) => x.workspace_id));
});

async function buildCtx(wsId: string, role: Role, user: Ctx["user"], db: Db, all: string[]): Promise<Ctx> {
  const sys = supabaseDb(adminClient(), wsId);
  const [workspace, stores] = await Promise.all([sys.get("workspaces", wsId), choices(all)]), rootId = workspace?.billing_workspace_id ?? wsId, root = rootId === wsId ? sys : supabaseDb(adminClient(), rootId);
  const [sub] = await root.list("subscriptions", { limit: 1 });
  return { demo: false, user, workspace: workspace!, role, plan: sub && ["active", "trialing", "past_due"].includes(sub.status) ? sub.plan : "free", db, sys, root, stores };
}
/** Only ever called with workspaces this person was just confirmed to belong to. */
async function choices(ids: string[]): Promise<StoreChoice[]> {
  const c = adminClient(), [w, s] = await Promise.all([c.from("workspaces").select("id, name, created_at").in("id", ids).order("created_at"), c.from("stores").select("workspace_id, name, domain, status").in("workspace_id", ids).eq("is_demo", false).neq("status", "disconnected")]);
  return (w.data ?? []).map((x) => { const t = s.data?.find((y) => y.workspace_id === x.id); return { id: x.id, name: t?.name ?? x.name, domain: t?.domain ?? null, ok: t?.status === "connected" }; });
}

export async function requireCtx(): Promise<Ctx> {
  const ctx = await getCtx();
  if (!ctx) throw new AppError("Sign in to continue.", 401, "signed_out");
  return ctx;
}
export const isAdmin = (ctx: Ctx) => ctx.role !== "member";
export function requireAdmin(ctx: Ctx) { if (!isAdmin(ctx)) throw new AppError("Only a workspace owner or admin can do that.", 403, "forbidden"); }

/** Reads the flag fresh every time: a stop pressed mid-task must take effect on the next step. */
export async function assertNotStopped(ctx: Ctx) {
  const w = await ctx.sys.get("workspaces", ctx.workspace.id);
  if (!w || w.emergency_stop) throw new AppError("The emergency stop is on. Automated and external actions are paused until you turn it off.", 423, "emergency_stop");
}

export async function reserve(ctx: Ctx, metric: Metric, amount = 1) {
  const limit = PLANS[ctx.plan].limits[metric];
  if (!(await ctx.root.consumeUsage(metric, amount, limit))) {
    // Whoever runs the app pays for its keys, so a plan doesn't hold them back. Their money limits still do.
    if (["ai", "research", "ad", "video"].includes(metric) && (await (await import("./operator")).isOperator(ctx).catch(() => false)) && (await ctx.root.consumeUsage(metric, amount, 5000))) return () => ctx.root.consumeUsage(metric, -amount, 5000);
    throw new AppError(`You've used this month's ${limit} ${METRICS[metric].toLowerCase()} on the ${PLANS[ctx.plan].name} plan. The limit resets on the 1st.`, 429, "quota");
  }
  return () => ctx.root.consumeUsage(metric, -amount, limit);
}

export async function log(ctx: Pick<Ctx, "sys"> & { user?: Ctx["user"] }, action: string, summary: string, extra: Partial<ActivityLog> = {}) {
  await ctx.sys.insert("activity_logs", { action, summary, actor_id: ctx.user?.id ?? null, actor_type: "user", ...extra });
}
