import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { getCtx } from "@/lib/context";
import { packDir, packReady, styleSheet } from "@/lib/marketing/sounds";
export const dynamic = "force-dynamic";
/** The free voice's files. The big one is read from disk in pieces, so it never sits in the server's memory. */
export async function GET(_: Request, { params }: { params: Promise<{ part: string }> }) {
  if (!(await getCtx())) return new Response("Sign in first", { status: 401 }); const { part } = await params; if (!packReady()) return new Response("Not here", { status: 404 }); const H = { "Content-Type": "application/octet-stream", "Cache-Control": "private, max-age=31536000, immutable", "Content-Encoding": "identity" };
  if (part === "style") { const b = styleSheet(); return new Response(new Uint8Array(b), { headers: { ...H, "Content-Length": String(b.length) } }); } if (part !== "model") return new Response("Not here", { status: 404 });
  const f = path.join(packDir(), "model.int8.onnx"); return new Response(Readable.toWeb(createReadStream(f, { highWaterMark: 262144 })) as ReadableStream, { headers: { ...H, "Content-Length": String(statSync(f).size) } });
}
