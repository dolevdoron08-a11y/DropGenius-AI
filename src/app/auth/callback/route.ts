import type { EmailOtpType } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { userClient } from "@/lib/db/supabase";
import { isDemoMode } from "@/lib/env";
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, next = q.get("next") ?? "/app";
  const safe = /^\/(?![/\\])/.test(next) ? next : "/app";
  if (isDemoMode()) redirect("/app");
  const a = (await userClient()).auth, hash = q.get("token_hash"), type = q.get("type");
  // token_hash also works when the link is opened on another device. It needs one small change to the email template: see README.md.
  const { error } = hash && ["signup", "invite", "magiclink", "recovery", "email_change", "email"].includes(type ?? "") ? await a.verifyOtp({ token_hash: hash, type: type as EmailOtpType }) : q.get("code") ? await a.exchangeCodeForSession(q.get("code")!) : { error: new Error("no code") };
  // A new password without the old one is only offered right after opening the link from the email.
  if (!error && safe.startsWith("/reset")) (await cookies()).set("dg_reset", "1", { httpOnly: true, sameSite: "lax", secure: new URL(req.url).protocol === "https:", path: "/reset", maxAge: 900 });
  redirect(error ? "/login?problem=link" : safe);
}
