import { NextResponse } from "next/server";
import { requireCtx } from "@/lib/context";
import { userClient } from "@/lib/db/supabase";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertSameOrigin, errorResponse } from "@/lib/guard";

/** The type is read from the file's first bytes, not from what the browser claims. */
const sniff = (b: Uint8Array) => (b[0] === 0x89 && b[1] === 0x50 ? "png" : b[0] === 0xff && b[1] === 0xd8 ? "jpeg" : String.fromCharCode(...b.slice(8, 12)) === "WEBP" ? "webp" : null);

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireCtx();
    if (ctx.demo) throw new AppError("Uploads need Supabase Storage. In demo mode, paste an image link instead.", 409, "demo");
    if (!(await ctx.sys.rateLimit(`${ctx.user.id}:upload`, 20, 60))) throw new AppError("That's too many uploads. Wait a minute.", 429, "rate_limited");
    if (Number(req.headers.get("content-length") ?? 0) > 5.5e6) throw new AppError("Photos can be up to 5 MB.", 413);
    const file = (await req.formData()).get("file");
    if (!(file instanceof File) || file.size > 5 * 1024 * 1024) throw new AppError("Choose a photo up to 5 MB.", 422);
    const bytes = new Uint8Array(await file.arrayBuffer()), type = sniff(bytes);
    if (!type) throw new AppError("Use a PNG, JPEG or WebP photo.", 415);
    const path = `${ctx.workspace.id}/${crypto.randomUUID()}.${type}`;
    const { error } = await (await userClient()).storage.from("product-images").upload(path, bytes, { contentType: `image/${type}` });
    if (error) { console.error(error); throw new AppError("The photo couldn't be stored. Check that migration 0002_storage.sql was applied.", 502); }
    return NextResponse.json({ data: { url: `${env.supabaseUrl}/storage/v1/object/public/product-images/${path}` } });
  } catch (e) { return errorResponse(e); }
}
