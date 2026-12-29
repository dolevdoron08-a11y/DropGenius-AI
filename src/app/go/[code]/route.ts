import { adminClient } from "@/lib/db/supabase";
import { env, isDemoMode } from "@/lib/env";
export const dynamic = "force-dynamic";
const ROBOTS = /bot|crawl|spider|facebookexternalhit|facebookcatalog|preview|slurp|whatsapp|telegram|curl|wget|python|headless/i;
/** Counts a click on one of our own links, then sends the person to the store. Addresses come only from our database, never from the visitor. */
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params, home = () => Response.redirect(env.appUrl, 302); if (isDemoMode() || !/^dg[a-z0-9]{8}$/.test(code)) return home();
  const robot = ROBOTS.test(req.headers.get("user-agent") ?? "bot"), db = adminClient(), { data } = robot ? await db.from("track_links").select("url").eq("code", code).maybeSingle().then((r) => ({ data: r.data?.url ?? null })) : await db.rpc("count_click", { p_code: code });
  return typeof data === "string" && data.startsWith("https://") ? new Response(null, { status: 302, headers: { Location: data, "Cache-Control": "no-store" } }) : home();
}
