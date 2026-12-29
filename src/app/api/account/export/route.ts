import { exportData } from "@/lib/account";
import { requireCtx } from "@/lib/context";
import { AppError } from "@/lib/errors";
import { assertSameOrigin, errorResponse } from "@/lib/guard";
export const maxDuration = 120;
export async function POST(req: Request) {
  try {
    assertSameOrigin(req); const ctx = await requireCtx(); if (!(await ctx.root.rateLimit(`${ctx.user.id}:export`, 3, 3600))) throw new AppError("You can make 3 copies an hour. Try again later.", 429, "rate_limited");
    return new Response(JSON.stringify(await exportData(ctx), null, 1), { headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="dropgenius-my-data.json"', "Cache-Control": "no-store" } });
  } catch (e) { return errorResponse(e); }
}
