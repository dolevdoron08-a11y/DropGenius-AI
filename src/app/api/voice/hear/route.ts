import { requireCtx, reserve } from "@/lib/context";
import { voiceConfigured } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertSameOrigin, errorResponse } from "@/lib/guard";
import { hear, need } from "@/lib/integrations/voice";
export const maxDuration = 60;
/** Sound in, words out. The recording is passed on and never saved. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req); const ctx = await requireCtx(); need(voiceConfigured()); if (!(await ctx.sys.rateLimit(`${ctx.user.id}:hear`, 30, 60))) throw new AppError("Wait a moment and try again.", 429, "rate_limited");
    const type = (req.headers.get("content-type") ?? "").split(";")[0]; if (!["audio/webm", "audio/mp4", "audio/ogg"].includes(type)) throw new AppError("That isn't a sound recording.", 415); if (Number(req.headers.get("content-length") ?? 0) > 4_000_000) throw new AppError("That was too long. Say it in parts.", 413);
    const b = await req.arrayBuffer(); if (b.byteLength > 4_000_000) throw new AppError("That was too long. Say it in parts.", 413); if (b.byteLength < 800) return Response.json({ data: { text: "" } });
    const back = await reserve(ctx, "voice"); try { return Response.json({ data: { text: (await hear(new Blob([b], { type }))).slice(0, 4000) } }); } catch (e) { await back(); throw e; }
  } catch (e) { return errorResponse(e); }
}
