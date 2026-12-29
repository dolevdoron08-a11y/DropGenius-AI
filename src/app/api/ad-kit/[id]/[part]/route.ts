import { requireCtx } from "@/lib/context";
import { AppError } from "@/lib/errors";
import { piece } from "@/lib/marketing/phone";
export const maxDuration = 60;
export async function GET(_: Request, { params }: { params: Promise<{ id: string; part: string }> }) {
  try {
    const { id, part } = await params; if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
    const r = await piece(await requireCtx(), id, part); return new Response(typeof r.body === "string" ? r.body : new Uint8Array(r.body), { headers: { "Content-Type": r.type, "Cache-Control": "private, no-store" } });
  } catch (e) { if (!(e instanceof AppError)) console.error("ad kit", e); return Response.json({ error: { message: e instanceof AppError ? e.message : "Something went wrong on my side." } }, { status: e instanceof AppError ? e.status : 500 }); }
}
