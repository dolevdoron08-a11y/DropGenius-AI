import { clearAlert } from "@/lib/autopilot/engine";
import { log } from "@/lib/context";
import { metaConfigured } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { connect } from "@/lib/integrations/meta";
import { backTo, finishOAuth, messageOf } from "@/lib/oauth";
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    if (!metaConfigured()) throw new AppError("Meta isn't set up on the server yet.");
    const { ctx } = await finishOAuth("meta", q.get("state"));
    if (!q.get("code")) throw new AppError("Facebook wasn't linked, because you didn't allow it.");
    await connect(ctx, q.get("code")!); await clearAlert(ctx, "mkt:link:meta"); await log(ctx, "integration.connected", "Linked Facebook");
  } catch (e) { if ((e as any)?.digest) throw e; backTo(messageOf(e), false); }
  backTo("Facebook is linked", true);
}
