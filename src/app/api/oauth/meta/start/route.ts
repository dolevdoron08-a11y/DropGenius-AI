import { redirect } from "next/navigation";
import { metaConfigured } from "@/lib/env";
import { authorizeUrl } from "@/lib/integrations/meta";
import { backTo, beginOAuth, messageOf } from "@/lib/oauth";
export async function GET() {
  let to: string;
  try { if (!metaConfigured()) backTo("Facebook isn't set up on this server yet.", false); to = authorizeUrl(await beginOAuth("meta")); }
  catch (e) { if ((e as any)?.digest) throw e; backTo(messageOf(e), false); }
  redirect(to);
}
