import type { Metadata } from "next";
import { Approvals } from "@/components/approvals";
import { isAdmin, requireCtx } from "@/lib/context";
export const metadata: Metadata = { title: "Approvals" };
export const maxDuration = 60;
export default async function Page() { const ctx = await requireCtx(); return <Approvals rows={await ctx.db.list("approvals", { limit: 200 })} admin={isAdmin(ctx)} userId={ctx.user.id} stopped={ctx.workspace.emergency_stop} currency={ctx.workspace.currency} />; }
