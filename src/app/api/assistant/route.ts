import { z } from "zod";
import { runChat, type ChatEvent } from "@/lib/agent/run";
import { requireCtx } from "@/lib/context";
import { AppError } from "@/lib/errors";
import { assertSameOrigin, assertSameStore, errorResponse } from "@/lib/guard";
export const maxDuration = 300;
const input = z.object({ chat_id: z.uuid().nullish(), text: z.string().trim().min(1, "Say something first").max(4000, "That's too long. Send it in parts."), voice: z.boolean().default(false), from: z.string().regex(/^[a-z ]{1,30}$/).optional() });
/** One question in, a stream of what the assistant says and does out: one JSON object per line. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req); const ctx = await requireCtx(); assertSameStore(req, ctx.workspace.id); const i = input.parse(await req.json().catch(() => ({})));
    if (!(await ctx.sys.rateLimit(`${ctx.user.id}:assistant`, 20, 60))) throw new AppError("That's a lot of messages. Wait a minute.", 429, "rate_limited");
    const stop = new AbortController(), enc = new TextEncoder(); req.signal.addEventListener("abort", () => stop.abort());
    const body = new ReadableStream<Uint8Array>({
      async start(c) { const emit = (e: ChatEvent) => { try { c.enqueue(enc.encode(JSON.stringify(e) + "\n")); } catch { /* the person closed the page */ } }; try { await runChat(ctx, i, emit, stop.signal); } catch (e) { if (!(e instanceof AppError)) console.error("assistant", e); emit({ t: "error", message: e instanceof AppError ? e.message : "I got stuck. Try again.", code: e instanceof AppError ? e.code : "failed" }); } try { c.close(); } catch { /* already closed */ } },
      cancel() { stop.abort(); },
    });
    return new Response(body, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
  } catch (e) { return errorResponse(e); }
}
