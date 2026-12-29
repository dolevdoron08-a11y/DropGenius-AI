import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isConfigured } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { trySupabase } from "@/lib/first";
import { assertSameOrigin, errorResponse } from "@/lib/guard";
const input = z.object({ url: z.string().trim().regex(/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/, "The Project URL looks like https://abcdefgh.supabase.co"), pub: z.string().trim().regex(/^sb_publishable_\S{10,}$/, "The publishable key starts with sb_publishable_"), key: z.string().trim().regex(/^sb_secret_\S{10,}$/, "The secret key starts with sb_secret_") });
/** Writes .env.local. Only while the app is being set up on someone's own computer: never online, and never once it has a database. */
export async function POST(req: Request) {
  try {
    if (process.env.NODE_ENV !== "development" || isConfigured()) throw new AppError("This only works while setting up on your own computer.", 403, "forbidden"); assertSameOrigin(req);
    const i = input.parse(await req.json()), url = i.url.replace(/\/$/, ""), r = await trySupabase(url, i.pub, i.key); if (!r.ok) return NextResponse.json({ data: r });
    const file = path.join(process.cwd(), ".env.local"); let out = existsSync(file) ? readFileSync(file, "utf8") : "";
    const get = (k: string) => out.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1].trim(), set = (k: string, v: string) => { const re = new RegExp(`^${k}=.*$`, "m"), l = `${k}=${v}`; out = re.test(out) ? out.replace(re, () => l) : `${out.trimEnd()}\n${l}\n`; };
    set("NEXT_PUBLIC_SUPABASE_URL", url); set("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", i.pub); set("SUPABASE_SECRET_KEY", i.key); if (!get("ENCRYPTION_KEY")) set("ENCRYPTION_KEY", randomBytes(32).toString("base64")); if (!get("CRON_SECRET")) set("CRON_SECRET", randomBytes(32).toString("hex")); if (!get("CLOCK")) set("CLOCK", "on");
    writeFileSync(file, out.trimStart(), { mode: 0o600 }); return NextResponse.json({ data: r });
  } catch (e) { return errorResponse(e); }
}
