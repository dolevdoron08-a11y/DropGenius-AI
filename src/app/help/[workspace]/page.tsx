import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AskShop } from "@/components/easy/auto";
import { getCtx } from "@/lib/context";
import { adminClient } from "@/lib/db/supabase";
import { isDemoMode } from "@/lib/env";
export const metadata: Metadata = { title: "Help with your order", robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params; if (!/^[0-9a-f-]{36}$/.test(workspace)) notFound(); let shop = "Demo shop";
  if (isDemoMode()) { if (!(await getCtx())) notFound(); }
  else { const { data } = await adminClient().from("stores").select("name").eq("workspace_id", workspace).eq("status", "connected").eq("is_demo", false).maybeSingle(); if (!data) notFound(); shop = data.name; }
  return <AskShop workspace={workspace} shop={shop} />;
}
