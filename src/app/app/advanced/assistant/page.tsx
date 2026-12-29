import type { Metadata } from "next";
import { Assistant } from "@/components/assistant";
import { requireCtx } from "@/lib/context";
import { connections } from "@/lib/status";
export const metadata: Metadata = { title: "Assistant" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<{ task?: string }> }) {
  const ctx = await requireCtx(), [tasks, conn, { task }] = await Promise.all([ctx.db.list("ai_tasks", { limit: 30 }), connections(ctx), searchParams]);
  return <Assistant initial={tasks} ai={conn.ai} open={task} stopped={ctx.workspace.emergency_stop} />;
}
