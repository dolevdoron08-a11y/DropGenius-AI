import "server-only";
import { env } from "../env";
import { ExternalError } from "../errors";
import { callExternal } from "../http";
/** Resend ignores a repeat with the same Idempotency-Key, so a retry can't send the email twice. */
export async function sendEmail(to: string, subject: string, text: string, key: string) {
  const r = await callExternal("Resend", "https://api.resend.com/emails", { method: "POST", safeToRepeat: true, headers: { Authorization: `Bearer ${env.resendKey}`, "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify({ from: env.emailFrom, to: [to], subject, text }) });
  if (!r?.id) throw new ExternalError("Resend didn't confirm the email.", true);
  return r.id as string;
}
