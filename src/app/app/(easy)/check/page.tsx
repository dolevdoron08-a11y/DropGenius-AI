import type { Metadata } from "next";
import { CheckSetup } from "@/components/easy/check";
import { isAdmin, requireCtx } from "@/lib/context";
export const metadata: Metadata = { title: "Check my setup" };
export const maxDuration = 60;
export default async function Page({ searchParams }: { searchParams: Promise<{ add?: string }> }) { const { add } = await searchParams, ctx = await requireCtx(); return <CheckSetup add={add} demo={ctx.demo} canSay={isAdmin(ctx)} />; }
