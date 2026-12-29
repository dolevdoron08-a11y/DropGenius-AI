import type { Metadata } from "next";
import { Shop } from "@/components/easy/steps";
import { easy } from "@/lib/easy";
export const metadata: Metadata = { title: "Build my store" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, e = await easy();
  const p = e.state.product; return <Shop key={p?.id} {...e.common} waiting={e.waitingFor("publish_product", p?.id)} auto={q.go === "1"} shop={{ ok: e.common.practice || e.conn.shopify.connected, name: e.conn.shopify.account }} />;
}
