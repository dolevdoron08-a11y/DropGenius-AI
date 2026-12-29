import { clearAlert } from "@/lib/autopilot/engine";
import { log } from "@/lib/context";
import { youtubeConfigured } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { connectYoutube } from "@/lib/integrations/social";
import { backTo, finishOAuth, messageOf } from "@/lib/oauth";
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    if (!youtubeConfigured()) throw new AppError("YouTube isn't set up on this server yet."); const { ctx } = await finishOAuth("youtube", q.get("state"));
    if (!q.get("code")) throw new AppError("YouTube wasn't linked, because you didn't allow it."); await connectYoutube(ctx, q.get("code")!); await clearAlert(ctx, "mkt:link:youtube"); await log(ctx, "integration.connected", "Linked YouTube");
  } catch (e) { if ((e as any)?.digest) throw e; backTo(messageOf(e), false); }
  backTo("YouTube is linked", true);
}
