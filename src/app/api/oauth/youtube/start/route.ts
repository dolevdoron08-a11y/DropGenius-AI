import { redirect } from "next/navigation";
import { youtubeConfigured } from "@/lib/env";
import { googleAuthorize } from "@/lib/integrations/social";
import { backTo, beginOAuth, messageOf } from "@/lib/oauth";
export async function GET() {
  let to: string;
  try { if (!youtubeConfigured()) backTo("YouTube isn't set up on this server yet.", false); to = googleAuthorize(await beginOAuth("youtube")); }
  catch (e) { if ((e as any)?.digest) throw e; backTo(messageOf(e), false); }
  redirect(to);
}
