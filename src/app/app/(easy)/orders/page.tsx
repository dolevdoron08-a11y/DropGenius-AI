import type { Metadata } from "next";
import { EasyOrders } from "@/components/easy/steps";
import { redirect } from "next/navigation";
import { easy } from "@/lib/easy";
export const metadata: Metadata = { title: "My orders" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await searchParams; const e = await easy();
const suppliers = await e.ctx.db.list("suppliers");
  if (e.auto.enabled && !e.queue.length) redirect("/app/auto");
  return <EasyOrders {...e.common} orders={e.queue} suppliers={suppliers} open={e.open} total={e.orders.length} auto={e.auto.enabled} canPractise={e.common.practice && !!e.state.product} />;
}
