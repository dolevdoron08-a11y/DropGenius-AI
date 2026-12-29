import "server-only";
import type { Ctx } from "./context";
import { adminClient } from "./db/supabase";
import { env } from "./env";

/** The person who runs this copy of the app: OWNER_EMAIL if an account has it, otherwise whoever made the first account. */
export async function isOperator(ctx: Ctx) {
  if (ctx.demo) return false; const owner = env.ownerEmail?.trim().toLowerCase();
  if (owner) { if (ctx.user.email.toLowerCase() === owner) return true; const { data, error } = await adminClient().from("users").select("id").ilike("email", owner.replace(/[\\%_]/g, "\\$&")).limit(1); if (error || data?.length) return false; } // typed wrong: no account has that email, so the first account is the owner
  const { data: d } = await adminClient().from("workspaces").select("owner_id").order("created_at").limit(1).maybeSingle(); return d?.owner_id === ctx.user.id;
}
