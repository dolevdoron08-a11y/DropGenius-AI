import { clearAlert } from "@/lib/autopilot/engine";
import { log } from "@/lib/context";
import { tiktokConfigured } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { connectTiktok } from "@/lib/integrations/social";
import { backTo, finishOAuth, messageOf } from "@/lib/oauth";
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    if (!tiktokConfigured()) throw new AppError("TikTok isn't set up on this server yet."); const { ctx } = await finishOAuth("tiktok", q.get("state"));
    if (!q.get("code")) throw new AppError("TikTok wasn't linked, because you didn't allow it."); await connectTiktok(ctx, q.get("code")!); await clearAlert(ctx, "mkt:link:tiktok"); await log(ctx, "integration.connected", "Linked TikTok");
  } catch (e) { if ((e as any)?.digest) throw e; backTo(messageOf(e), false); }
  backTo("TikTok is linked", true);
}
