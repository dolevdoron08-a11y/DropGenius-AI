import { z } from "zod";
import { requireCtx } from "@/lib/context";
import { voiceConfigured } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertSameOrigin, errorResponse } from "@/lib/guard";
import { need, speak } from "@/lib/integrations/voice";
export const maxDuration = 60;
/** Words in, natural speech out, played while it's still being made. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req); const ctx = await requireCtx(); need(voiceConfigured()); const { text } = z.object({ text: z.string().trim().min(1).max(800) }).parse(await req.json().catch(() => ({})));
    if (!(await ctx.sys.rateLimit(`${ctx.user.id}:speak`, 60, 60)) || !(await ctx.sys.rateLimit("speak:day", 2000, 86_400))) throw new AppError("I've talked a lot. Read me instead for now.", 429, "rate_limited");
    return new Response(await speak(text), { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  } catch (e) { return errorResponse(e); }
}
