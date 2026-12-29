import "server-only";
import { adminClient } from "./db/supabase";
import { env, isConfigured } from "./env";

/** The newest table or column of each part of the database. When one is missing, the update file hasn't been run. */
const NEWEST: [string, string][] = [["workspaces", "guide"], ["autopilot_settings", "id"], ["chats", "id"], ["marketing_settings", "id"], ["stores", "sync"], ["workspaces", "billing_workspace_id"], ["supplier_quotes", "label"], ["system_health", "id"], ["app_keys", "name"], ["manager_items", "id"], ["ad_videos", "format"]];
/** "missing" = never set up, "old" = needs the update file, "key" = the secret key is wrong. */
export async function database(): Promise<"ok" | "missing" | "old" | "key" | "down"> {
  const c = adminClient(), r = await Promise.all(NEWEST.map(([t, col]) => c.from(t).select(col).limit(1).abortSignal(AbortSignal.timeout(8000)).then((x) => x, () => ({ error: { code: "NETWORK" }, status: 0 }))));
  const bad = r.filter((x) => x.error); if (!bad.length) return "ok"; if (bad.some((x) => x.status === 401 || x.status === 403)) return "key";
  if (bad.every((x) => ["42P01", "42703", "PGRST205", "PGRST204"].includes(x.error!.code ?? ""))) return r[0].error ? "missing" : "old"; return "down";
}
export interface Beat { at: string; ran: number; failed: number; seconds: number }
export async function beat(d: Omit<Beat, "at">) { const { error } = await adminClient().from("system_health").upsert({ id: "clock", at: new Date().toISOString(), detail: d }); if (error) console.error("clock heartbeat", error.message); }
export async function lastBeat(): Promise<Beat | null> { const { data } = await adminClient().from("system_health").select("at, detail").eq("id", "clock").maybeSingle(); return data ? { at: data.at as string, ...(data.detail as Omit<Beat, "at">) } : null; }
export const LATE = 20 * 60_000;

/** For an uptime monitor: is the app working, right now? Says nothing about anyone's business. */
export async function health() {
  if (!isConfigured()) return { ok: false, mode: "setup" as const };
  const db = await database().catch(() => "down" as const), b = db === "ok" ? await lastBeat().catch(() => null) : null, clock = !env.cronSecret ? "off" : !b ? "never" : Date.now() - Date.parse(b.at) > LATE ? "stopped" : "running";
  // Orders that should have moved on long ago mean something is stuck, even if the clock ticks.
  let stuck = 0; if (db === "ok") { const { count } = await adminClient().from("orders").select("id", { count: "exact", head: true }).in("autopilot", ["queued", "watching"]).lt("next_run_at", new Date(Date.now() - 2 * 3600_000).toISOString()); stuck = count ?? 0; }
  return { ok: db === "ok" && clock !== "stopped" && !stuck && !(b && b.failed > 0 && b.failed >= b.ran), mode: "live" as const, database: db, clock, last: b?.at ?? null, failed: b?.failed ?? 0, stuck_orders: stuck };
}
