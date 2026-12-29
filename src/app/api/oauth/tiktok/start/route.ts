import { redirect } from "next/navigation";
import { tiktokConfigured } from "@/lib/env";
import { tiktokAuthorize } from "@/lib/integrations/social";
import { backTo, beginOAuth, messageOf } from "@/lib/oauth";
export async function GET() {
  let to: string;
  try { if (!tiktokConfigured()) backTo("TikTok isn't set up on this server yet.", false); to = tiktokAuthorize(await beginOAuth("tiktok")); }
  catch (e) { if ((e as any)?.digest) throw e; backTo(messageOf(e), false); }
  redirect(to);
}
