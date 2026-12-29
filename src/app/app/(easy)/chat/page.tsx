import type { Metadata } from "next";
import { Chat } from "@/components/easy/chat";
import { easy } from "@/lib/easy";
import { aiConfigured, voiceConfigured } from "@/lib/env";
export const metadata: Metadata = { title: "Ask me anything" };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, e = await easy();
  return <Chat first={q.q?.slice(0, 1000)} from={q.from?.replace(/[^a-z ]/g, "").slice(0, 30) || undefined} smart={aiConfigured()} voice={voiceConfigured()} demo={e.ctx.demo} currency={e.common.currency} canSay={e.common.canSay} stopped={e.common.stopped} talkNow={q.talk === "1"} selling={e.state.product?.title ?? null} />;
}
