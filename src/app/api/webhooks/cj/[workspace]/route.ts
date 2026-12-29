import { after } from "next/server";
import { systemCtx } from "@/lib/autopilot/connect";
import { advance } from "@/lib/autopilot/engine";
import { hmac, safeEqual } from "@/lib/crypto";
import { isDemoMode } from "@/lib/env";
import type { CjSecret } from "@/lib/integrations/cj";
import { readCredential } from "@/lib/integrations/credentials";
export const maxDuration = 300;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** CJ signs the raw body with the account's openId. The message only says "look again": the facts are read from CJ. */
export async function POST(req: Request, { params }: { params: Promise<{ workspace: string }> }) {
  const raw = Buffer.from(await req.arrayBuffer()), { workspace } = await params; if (isDemoMode() || !UUID.test(workspace) || raw.length > 200_000) return new Response("Not found", { status: 404 });
  let ctx; try { ctx = await systemCtx(workspace); } catch { return new Response("Not found", { status: 404 }); }
  const c = await readCredential<CjSecret>(ctx, "cj"); if (!c?.secret.openId || !safeEqual(hmac(c.secret.openId, raw, "base64"), req.headers.get("sign") ?? "")) return new Response("Invalid signature", { status: 401 });
  let m: any; try { m = JSON.parse(raw.toString()); } catch { return new Response("Bad message", { status: 400 }); }
  const keys = [m.params?.orderNumber, ...(m.params?.storeOrderNumbers ?? [])].filter((k: unknown): k is string => typeof k === "string" && k.startsWith("DG-")).slice(0, 20);
  if (m.type === "STOCK") for (const s of await ctx.sys.list("autopilot_settings", { limit: 1 })) await ctx.sys.update("autopilot_settings", s.id, { last_catalog_at: null });
  if (keys.length) after(async () => { for (const p of await ctx.sys.list("supplier_orders", { in: { request_key: keys } })) await advance(ctx, p.order_id).catch((e) => console.error("cj webhook", e)); });
  return Response.json({ code: 200, result: "success", message: "ok" });
}
