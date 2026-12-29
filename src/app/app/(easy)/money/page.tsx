import type { Metadata } from "next";
import { Money } from "@/components/easy/steps";
import { easy } from "@/lib/easy";
export const metadata: Metadata = { title: "Check the money" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, e = await easy();
  void q; return <Money {...e.common} waiting={null} />;
}
