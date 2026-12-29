import type { Metadata } from "next";
import { OkList } from "@/components/easy/steps";
import { easy } from "@/lib/easy";
export const metadata: Metadata = { title: "I need your OK" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, e = await easy();
  void q; const { product: _p, ...c } = e.common; return <OkList {...c} practice={e.ctx.demo} rows={e.open} />;
}
