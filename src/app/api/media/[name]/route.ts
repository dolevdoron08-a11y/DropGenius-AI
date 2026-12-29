import { open, stat } from "node:fs/promises";
import path from "node:path";
import { isDemoMode } from "@/lib/env";
import { demoDir } from "@/lib/marketing/files";
/** Plays videos made in the demo. iPhones ask for a video in pieces, so ranges are answered. Real accounts use Supabase Storage. */
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params; if (!isDemoMode() || !/^[0-9a-f-]{36}\.(mp4|jpg|mp3|m4a)$/.test(name)) return new Response("Not found", { status: 404 });
  const file = path.join(demoDir(), name), size = (await stat(file).catch(() => null))?.size; if (!size) return new Response("Not found", { status: 404 });
  const m = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/), from = m ? (m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))) : 0, to = m && m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; if (from > to) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  const f = await open(file), buf = Buffer.alloc(to - from + 1); await f.read(buf, 0, buf.length, from); await f.close();
  return new Response(buf, { status: m ? 206 : 200, headers: { "Content-Type": { mp4: "video/mp4", jpg: "image/jpeg", mp3: "audio/mpeg", m4a: "audio/mp4" }[name.split(".")[1]]!, "Content-Length": String(buf.length), "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", ...(m ? { "Content-Range": `bytes ${from}-${to}/${size}` } : {}) } });
}
