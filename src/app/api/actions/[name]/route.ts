import { NextResponse } from "next/server";
import { actions, type ActionName } from "@/lib/actions";
import { requireAdmin, requireCtx } from "@/lib/context";
import { AppError } from "@/lib/errors";
import { assertSameOrigin, assertSameStore, errorResponse } from "@/lib/guard";

export const maxDuration = 300;

/** Every change in the app goes through here: same origin, sign-in, role, rate limit, validation. */
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    assertSameOrigin(req);
    const { name } = await params;
    if (!Object.hasOwn(actions, name)) throw new AppError("Unknown action.", 404, "unknown_action");
    const action = actions[name as ActionName];
    const ctx = await requireCtx(); assertSameStore(req, ctx.workspace.id);
    if (action.admin) requireAdmin(ctx);
    if (!(await ctx.sys.rateLimit(`${ctx.user.id}:${name}`, action.rate ?? 40, 60))) throw new AppError("That's too many requests. Wait a minute and try again.", 429, "rate_limited");
    const body = await req.json().catch(() => { throw new AppError("The request wasn't valid JSON."); });
    const data = await action.run(ctx, action.input.parse(body));
    return NextResponse.json({ data: data ?? null });
  } catch (e) { return errorResponse(e); }
}
