import "server-only";
import type { Ctx } from "../context";
import { hmac, safeEqual } from "../crypto";
import { env } from "../env";
import { callExternal } from "../http";
import type { Plan } from "../types";

const call = (path: string, body: Record<string, string>) => callExternal("Stripe", `https://api.stripe.com/v1${path}`, { method: "POST", safeToRepeat: false, headers: { Authorization: `Bearer ${env.stripeKey}` }, body: new URLSearchParams(body) });
export async function checkout(ctx: Ctx, plan: Exclude<Plan, "free">) {
  const s = await call("/checkout/sessions", {
    mode: "subscription", "line_items[0][price]": plan === "growth" ? env.stripeGrowth! : env.stripeScale!, "line_items[0][quantity]": "1",
    client_reference_id: ctx.workspace.id, "metadata[workspace_id]": ctx.workspace.id, "subscription_data[metadata][workspace_id]": ctx.workspace.id,
    customer_email: ctx.user.email, success_url: `${env.appUrl}/app/advanced/settings?tab=plan&billing=done`, cancel_url: `${env.appUrl}/app/advanced/settings?tab=plan`,
  });
  return s.url as string;
}
export const portal = async (customer: string) => (await call("/billing_portal/sessions", { customer, return_url: `${env.appUrl}/app/advanced/settings?tab=plan` })).url as string;
export const planForPrice = (price?: string): Plan => (price && price === env.stripeScale ? "scale" : price && price === env.stripeGrowth ? "growth" : "free");
export function validSignature(raw: string, header: string | null, now = Date.now()) {
  const parts = (header ?? "").split(",").map((p) => p.split("=") as [string, string]);
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!t || Math.abs(now / 1000 - Number(t)) > 300) return false;
  const want = hmac(env.stripeWebhookSecret!, `${t}.${raw}`);
  return parts.some(([k, v]) => k === "v1" && safeEqual(v, want));
}
