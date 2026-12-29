import { storeLimit } from "@/lib/actions";
import { cookies } from "next/headers";
import { APP_COOKIE } from "@/lib/desktop";
import { redirect } from "next/navigation";
import { Frame } from "@/components/frame";
import { PhoneMaker } from "@/components/easy/maker";
import { Toasts } from "@/components/ui";
import { sweepApprovals } from "@/lib/approvals";
import { getCtx, isAdmin } from "@/lib/context";
export const dynamic = "force-dynamic";
export default async function EasyLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCtx(); if (!ctx) redirect("/login");
  await sweepApprovals(ctx); const pending = (await ctx.db.list("approvals", { eq: { status: "pending" } })).length;
  return <Toasts><Frame workspace={ctx.workspace} user={{ name: ctx.user.name, email: ctx.user.email }} pending={pending} demo={ctx.demo} stores={ctx.stores} canAdd={isAdmin(ctx) && !ctx.demo && (ctx.stores.length < storeLimit(ctx) || ctx.stores.some((s) => !s.domain))} canRestart={isAdmin(ctx)}>{children}</Frame>{!ctx.demo && !ctx.workspace.emergency_stop && <PhoneMaker key={ctx.workspace.id} inApp={(await cookies()).has(APP_COOKIE)} />}</Toasts>;
}
