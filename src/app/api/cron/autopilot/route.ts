import { systemCtx } from "@/lib/autopilot/connect";
import { tick } from "@/lib/autopilot/jobs";
import { managerTick } from "@/lib/manager/run";
import { marketingTick } from "@/lib/marketing/jobs";
import { safeEqual } from "@/lib/crypto";
import { adminClient } from "@/lib/db/supabase";
import { env, isConfigured } from "@/lib/env";
import { loadKeys } from "@/lib/vault";
import { beat } from "@/lib/health";
import { alert, clearAlert } from "@/lib/autopilot/engine";
import { AppError } from "@/lib/errors";
export const maxDuration = 300;
export const dynamic = "force-dynamic";
/** The clock. Something has to call this every few minutes: see "Keep it running" in README.md. */
export async function GET(req: Request) {
  if (!isConfigured() || !env.cronSecret || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${env.cronSecret}`)) return new Response("Not allowed", { status: 401 });
  await loadKeys();
  const start = Date.now(), { data, error } = await adminClient().from("autopilot_settings").select("workspace_id").not("enabled_at", "is", null).order("last_tick_at", { ascending: true, nullsFirst: true }).limit(200);
  // Connected stores are kept up to date even while automatic orders are off.
  const shops = await adminClient().from("stores").select("workspace_id").eq("status", "connected").eq("is_demo", false).order("checked_at", { ascending: true, nullsFirst: true }).limit(200);
  if (error || shops.error) return new Response("Database error", { status: 500 }); let ran = 0, failed = 0; 
  // One business having a problem never stops the others. Its owner hears about it once, and the note goes away by itself when it works again.
  const one = async (id: string, key: string, what: string, work: (ctx: Awaited<ReturnType<typeof systemCtx>>) => Promise<void>) => {
    let ctx; try { ctx = await systemCtx(id); await work(ctx); await clearAlert(ctx, key); } catch (e) { failed++; console.error("clock", key, id, e); if (ctx) await alert(ctx, { key, kind: "clock", message: `I couldn't ${what} just now. I'll keep trying${e instanceof AppError ? `. ${e.message}` : ""}` }).catch(() => {}); }
  };
  const jobs = [...new Set([...data, ...shops.data].map((x) => x.workspace_id as string))];
  for (const workspace_id of jobs) { const left = 240_000 - (Date.now() - start); if (left < 20_000) break; await one(workspace_id, "clock:orders", "check your orders", async (ctx) => { await tick(ctx, left); ran++; }); }
  // Then the store itself: new products, one small step at a time.
  const b = await adminClient().from("manager_settings").select("workspace_id").eq("enabled", true).order("last_tick_at", { ascending: true, nullsFirst: true }).limit(200);
  for (const { workspace_id } of b.data ?? []) { const left = 200_000 - (Date.now() - start); if (left < 60_000) break; await one(workspace_id, "manager:clock", "look after your store", async (ctx) => { await managerTick(ctx, Math.min(left, 120_000)); ran++; }); }
  // Marketing comes second: customers waiting for a parcel matter more than a new video.
  const m = await adminClient().from("marketing_settings").select("workspace_id").order("last_tick_at", { ascending: true, nullsFirst: true }).limit(200); let marketed = 0;
  for (const { workspace_id } of m.data ?? []) { const left = 270_000 - (Date.now() - start); if (left < 30_000) break; await one(workspace_id, "mkt:clock", "do your marketing", async (ctx) => { await marketingTick(ctx, left); marketed++; }); }
  await beat({ ran: ran + marketed, failed, seconds: Math.round((Date.now() - start) / 1000) });
  return Response.json({ ran, marketed, failed, total: jobs.length });
}
export const POST = GET;
