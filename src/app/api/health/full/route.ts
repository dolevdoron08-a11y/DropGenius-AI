import { NextResponse } from "next/server";
import { appChecks } from "@/lib/checks";
import { safeEqual } from "@/lib/crypto";
import { env, isConfigured } from "@/lib/env";
import { loadKeys } from "@/lib/vault";
import { health } from "@/lib/health";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
/** For an uptime monitor: 200 when everything works, 503 when something needs a person. With the clock's password it also tests every outside service (`npm run check`). */
let seen: { at: number; body: Awaited<ReturnType<typeof health>> } | null = null;
export async function GET(req: Request) {
  await loadKeys(); const secret = !!env.cronSecret && safeEqual(req.headers.get("authorization") ?? "", `Bearer ${env.cronSecret}`);
  // Anyone can open this address, so strangers can't use it to keep the database busy.
  if (secret || !seen || Date.now() - seen.at > 15_000) seen = { at: Date.now(), body: await health() }; const h = seen.body;
  return NextResponse.json({ ...(secret || !("stuck_orders" in h) ? h : { ok: h.ok, mode: h.mode, database: h.database, clock: h.clock }), ...(secret && isConfigured() ? { checks: await appChecks() } : {}) }, { status: h.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
