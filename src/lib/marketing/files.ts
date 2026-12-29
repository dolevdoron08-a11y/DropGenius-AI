import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { lookup } from "node:dns/promises";
import net from "node:net";
import path from "node:path";
import type { Ctx } from "../context";
import { adminClient } from "../db/supabase";
import { env } from "../env";
import { AppError } from "../errors";
/** Finished videos live in Supabase Storage, where Instagram and Facebook can download them. The demo keeps them on this machine. */
const TYPES = { mp4: "video/mp4", jpg: "image/jpeg", mp3: "audio/mpeg", m4a: "audio/mp4" } as const;
export const demoDir = () => path.join(/* turbopackIgnore: true */ process.cwd(), ".data", "ads");
export async function keep(ctx: Pick<Ctx, "demo" | "workspace">, bytes: Buffer, ext: keyof typeof TYPES): Promise<string> {
  const name = `${crypto.randomUUID()}.${ext}`;
  if (ctx.demo) { await mkdir(demoDir(), { recursive: true }); await writeFile(path.join(demoDir(), name), bytes); return `/api/media/${name}`; }
  const file = `${ctx.workspace.id}/${name}`, { error } = await adminClient().storage.from("ads").upload(file, bytes, { contentType: TYPES[ext], cacheControl: "31536000" });
  if (error) { console.error(error); throw new AppError("The video couldn't be stored. Run supabase/setup/update.sql in Supabase, then try again.", 502, "storage"); }
  return `${env.supabaseUrl}/storage/v1/object/public/ads/${file}`;
}
const inside = (ip: string) => net.isIPv6(ip) ? /^(::1?$|f[cd]|fe8|fe9|fea|feb|::ffff:)/i.test(ip) : /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(ip) || Number(ip.split(".")[0]) >= 224;
/** Downloads a photo or clip. Only public https addresses, checked again after every redirect, and never more than the limit. */
export async function fetchMedia(url: string, maxMb: number): Promise<Buffer> {
  if (url.startsWith("data:image/")) return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
  const local = url.match(/^\/api\/media\/([0-9a-f-]{36}\.(?:mp4|jpg|mp3|m4a))$/); if (local) return readFile(path.join(demoDir(), local[1]));
  let to = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(to); if (u.protocol !== "https:" || u.port || net.isIP(u.hostname.replace(/[[\]]/g, ""))) throw new AppError("That file's address isn't allowed.", 422, "bad_url");
    if (process.env.NODE_ENV !== "test" && !process.env.HTTPS_PROXY) { const ips = await lookup(u.hostname, { all: true }).catch(() => []); if (!ips.length || ips.some((i) => inside(i.address))) throw new AppError("That file can't be reached.", 422, "bad_url"); }
    const r = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(60_000) }).catch(() => null); if (!r) throw new AppError("That file didn't download.", 502, "download");
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { to = new URL(r.headers.get("location")!, u).href; continue; } if (!r.ok || !r.body) throw new AppError("That file didn't download.", 502, "download");
    const parts: Uint8Array[] = []; let size = 0; for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { size += c.length; if (size > maxMb * 1048576) throw new AppError(`That file is bigger than ${maxMb} MB.`, 413, "too_big"); parts.push(c); } return Buffer.concat(parts);
  }
  throw new AppError("That file moved too many times.", 502, "download");
}
