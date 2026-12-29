import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Metadata } from "next";
import { FirstSetup } from "@/components/easy/first";
import { env } from "@/lib/env";
export const metadata: Metadata = { title: "Set up DropGenius AI" };
export const dynamic = "force-dynamic";
export default async function Page() {
  const here = process.env.NODE_ENV === "development", missing = [["NEXT_PUBLIC_SUPABASE_URL", env.supabaseUrl], ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", env.supabaseKey], ["SUPABASE_SECRET_KEY", env.supabaseSecret], ["ENCRYPTION_KEY", env.encryptionKey], ["CRON_SECRET", env.cronSecret]].filter(([, v]) => !v).map(([k]) => k!);
  // The project this copy belongs to. Both values are meant to be public; the secret key never goes in a file that is shared.
  const mine = await readFile(path.join(process.cwd(), "supabase/project.json"), "utf8").then((t) => JSON.parse(t) as { url: string; publishable: string }, () => null);
  return <FirstSetup mine={mine} here={here} missing={missing} sql={await readFile(path.join(process.cwd(), "supabase/setup/new-project.sql"), "utf8").catch(() => "")} />;
}
