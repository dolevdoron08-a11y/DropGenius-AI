import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { env } from "../env";
import { AppError } from "../errors";
import type { Table } from "../types";
import { DEMO_TABLES, type Db } from "./types";

/** Acts as the signed-in person: Row Level Security applies. */
export async function userClient() {
  const jar = await cookies();
  return createServerClient(env.supabaseUrl!, env.supabaseKey!, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (all) => { try { all.forEach(({ name, value, options }) => jar.set(name, value, options)); } catch { /* read-only in Server Components; proxy.ts refreshes instead */ } },
    },
  });
}
/** Bypasses RLS. Only for writes the browser must never make (approvals, logs, credentials, plans). */
export const adminClient = () => createClient(env.supabaseUrl!, env.supabaseSecret!, { auth: { persistSession: false, autoRefreshToken: false } });

const fail = (e: { code?: string; message: string }): never => {
  if (e.code === "23505") throw new AppError("That already exists or is already in progress.", 409, "duplicate");
  if (e.code === "42501") throw new AppError("You don't have permission to change that.", 403, "forbidden");
  if (e.code === "23503") throw new AppError("That refers to something that no longer exists.", 409, "missing_reference");
  if (e.code === "23514" || e.code === "22P02") throw new AppError("One of the values isn't valid.", 422, "invalid");
  console.error("database error", e.code, e.message);
  throw new AppError("The database couldn't complete that. Try again.", 500, "database");
};

export function supabaseDb(client: SupabaseClient, workspaceId: string): Db {
  const col = (t: Table) => (t === "workspaces" ? "id" : "workspace_id");
  return {
    async list(table, q = {}) {
      let r: any = client.from(table).select("*").eq(col(table), workspaceId);
      for (const [k, v] of Object.entries(q.eq ?? {})) r = v === null ? r.is(k, null) : r.eq(k, v);
      for (const [k, v] of Object.entries(q.in ?? {})) r = r.in(k, v);
      for (const [k, v] of Object.entries(q.gte ?? {})) r = r.gte(k, v);
      if (table !== "usage_counters") r = r.order(q.order ?? "created_at", { ascending: q.desc === false });
      const { data, error } = await r.limit(q.limit ?? 500);
      if (error) fail(error);
      return data;
    },
    async get(table, id) {
      const { data, error } = await client.from(table).select("*").eq(col(table), workspaceId).eq("id", id).maybeSingle();
      if (error) { if (error.code === "22P02") return null; fail(error); }
      return data as any;
    },
    async insert(table, row) {
      const { data, error } = await client.from(table).insert({ ...row, ...(table === "workspaces" ? {} : { workspace_id: workspaceId }) } as any).select("*").single();
      if (error) fail(error);
      return data as any;
    },
    async update(table, id, patch, where = {}) {
      let r: any = client.from(table).update(patch as any).eq(col(table), workspaceId).eq("id", id);
      for (const [k, v] of Object.entries(where)) r = Array.isArray(v) ? r.in(k, v) : v === null ? r.is(k, null) : r.eq(k, v);
      const { data, error } = await r.select("*").maybeSingle();
      if (error) fail(error);
      return data;
    },
    async remove(table, id) {
      const { error } = await client.from(table).delete().eq(col(table), workspaceId).eq("id", id);
      if (error) fail(error);
    },
    async removeDemo() {
      for (const t of DEMO_TABLES) {
        const { error } = await client.from(t).delete().eq("workspace_id", workspaceId).eq("is_demo", true);
        if (error) fail(error);
      }
    },
    async consumeUsage(metric, amount, limit) {
      const { data, error } = await client.rpc("consume_usage", { p_workspace: workspaceId, p_metric: metric, p_amount: amount, p_limit: limit });
      if (error) fail(error);
      return !!data;
    },
    async reserveSpend(id, amount, allowed) {
      const { data, error } = await client.rpc("reserve_spend", { p_workspace: workspaceId, p_purchase: id, p_amount: amount, p_allowed: allowed });
      if (error) fail(error);
      return data;
    },
    async reserveAds(id) {
      const { data, error } = await client.rpc("reserve_ads", { p_workspace: workspaceId, p_campaign: id });
      if (error) fail(error);
      return data;
    },
    async rateLimit(key, limit, windowSeconds) {
      const { data, error } = await client.rpc("consume_rate_limit", { p_key: `${workspaceId}:${key}`, p_limit: limit, p_window_seconds: windowSeconds });
      if (error) fail(error);
      return !!data;
    },
  };
}
