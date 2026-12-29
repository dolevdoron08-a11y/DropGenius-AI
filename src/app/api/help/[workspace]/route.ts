import { z } from "zod";
import { systemCtx } from "@/lib/autopilot/connect";
import { answer } from "@/lib/autopilot/support";
import { requireCtx } from "@/lib/context";
import { isDemoMode } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertSameOrigin, errorResponse } from "@/lib/guard";
export const maxDuration = 120;
const input = z.object({ order: z.string().trim().min(1, "Type your order number").max(40), email: z.email("Check your email address").max(200), body: z.string().trim().min(2, "Tell us what you need").max(1500) });
/** Where shoppers ask for help. No sign-in, so it's rate limited, and it only talks about an order when the email matches. */
export async function POST(req: Request, { params }: { params: Promise<{ workspace: string }> }) {
  try {
    assertSameOrigin(req); const { workspace } = await params, i = input.parse(await req.json().catch(() => ({})));
    if (!z.uuid().safeParse(workspace).success) throw new AppError("That shop doesn't exist.", 404);
    const ctx = isDemoMode() ? await requireCtx() : await systemCtx(workspace), ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    if (!(await ctx.sys.rateLimit(`help:${ip}`, 6, 600)) || !(await ctx.sys.rateLimit("help:all", 200, 3600))) throw new AppError("That's a lot of messages. Try again in 10 minutes.", 429, "rate_limited");
    return Response.json({ data: { reply: await answer(ctx, i) } });
  } catch (e) { return errorResponse(e); }
}
