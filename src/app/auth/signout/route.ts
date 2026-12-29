import { userClient } from "@/lib/db/supabase";
import { isDemoMode } from "@/lib/env";
import { assertSameOrigin, errorResponse } from "@/lib/guard";
export async function POST(req: Request) {
  try { assertSameOrigin(req); if (!isDemoMode()) await (await userClient()).auth.signOut(); } catch (e) { return errorResponse(e); }
  return new Response(null, { status: 303, headers: { Location: "/" } });
}
