import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AuthForm } from "@/components/auth";
import { env, isDemoMode } from "@/lib/env";
export const metadata: Metadata = { title: "Reset password" };
export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; problem?: string; step?: string }> }) {
  const q = await searchParams, next = /^\/app(?=[/?]|$)/.test(q.next ?? "") ? q.next! : "/app";
  return <AuthForm mode={q.step === "new" && (await cookies()).has("dg_reset") ? "update" : "reset"} demo={isDemoMode()} next={next} problem={q.problem === "link" ? "That link has run out, was already used, or was opened on another device. Your email may be confirmed already, so try to sign in." : undefined} google={env.google} url={env.supabaseUrl} anon={env.supabaseKey} />;
}
