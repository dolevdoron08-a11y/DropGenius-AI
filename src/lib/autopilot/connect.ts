import "server-only";
import type { Ctx } from "../context";
import { adminClient, supabaseDb } from "../db/supabase";
import { loadKeys } from "../vault";
import { AppError } from "../errors";
import { cjSupplier } from "../integrations/cj";
import { shopifyStore } from "../integrations/shopify-orders";
import type { Plan } from "../types";
import type { StorePort, SupplierPort } from "./ports";
import { practice } from "./practice";
/** Real accounts can only ever reach the real services. Practice parts exist only for the demo. */
export const portsFor = (ctx: Pick<Ctx, "demo">): { store: StorePort; supplier: SupplierPort } => ctx.demo ? practice : { store: shopifyStore, supplier: cjSupplier };

/** The workspace as seen by the server itself, for work nobody is signed in for. */
export async function systemCtx(workspaceId: string): Promise<Ctx> {
  await loadKeys();
  const sys = supabaseDb(adminClient(), workspaceId), workspace = await sys.get("workspaces", workspaceId);
  if (!workspace) throw new AppError("That business doesn't exist.", 404, "not_found");
  const root = workspace.billing_workspace_id ? supabaseDb(adminClient(), workspace.billing_workspace_id) : sys, subs = await root.list("subscriptions", { limit: 1 });
  const { data } = await adminClient().from("users").select("id, email, full_name").eq("id", workspace.owner_id).single();
  return { demo: false, user: { id: workspace.owner_id, email: data?.email ?? "", name: data?.full_name ?? "" }, workspace, role: "owner", plan: (subs[0]?.plan ?? "free") as Plan, db: sys, sys, root, stores: [] };
}
