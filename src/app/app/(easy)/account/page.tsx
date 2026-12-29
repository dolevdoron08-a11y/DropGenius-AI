import type { Metadata } from "next";
import { Account } from "@/components/easy/account";
import { accountInfo } from "@/lib/account";
import { requireCtx } from "@/lib/context";
import { PLANS } from "@/lib/plans";
export const metadata: Metadata = { title: "My account" };
export default async function Page() { const ctx = await requireCtx(); return <Account info={await accountInfo(ctx)} plan={PLANS[ctx.plan].name} stores={ctx.stores.map((s) => s.name)} />; }
