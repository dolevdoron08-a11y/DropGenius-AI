import type { Metadata } from "next";
import { AuthForm } from "@/components/auth";
import { redirect } from "next/navigation";
import { getCtx } from "@/lib/context";
import { env, isDemoMode } from "@/lib/env";
export const metadata: Metadata = { title: "Create account" };
export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; problem?: string; step?: string }> }) {
  const q = await searchParams, next = /^\/app(?=[/?]|$)/.test(q.next ?? "") ? q.next! : "/app";
  if (!isDemoMode() && (await getCtx().catch(() => null))) redirect(next);
  return <AuthForm mode={"signup"} demo={isDemoMode()} next={next} problem={q.problem === "link" ? "That link has run out, was already used, or was opened on another device. Your email may be confirmed already, so try to sign in." : undefined} google={env.google} url={env.supabaseUrl} anon={env.supabaseKey} />;
}
