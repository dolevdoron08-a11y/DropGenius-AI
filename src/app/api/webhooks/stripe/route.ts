import { adminClient } from "@/lib/db/supabase";
import { loadKeys } from "@/lib/vault";
import { billingConfigured } from "@/lib/env";
import { planForPrice, validSignature } from "@/lib/integrations/stripe";

/** Plans change only here, after Stripe confirms them. */
export async function POST(req: Request) {
  await loadKeys();
  const raw = await req.text();
  if (!billingConfigured() || !validSignature(raw, req.headers.get("stripe-signature"))) return new Response("Invalid signature", { status: 401 });
  const e = JSON.parse(raw), o = e.data.object, db = adminClient();
  if (["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(e.type)) {
    const ws = o.metadata?.workspace_id, item = o.items?.data?.[0], ended = e.type.endsWith("deleted");
    if (ws) {
      const end = item?.current_period_end ?? o.current_period_end;
      const { error } = await db.from("subscriptions").update({ plan: ended ? "free" : planForPrice(item?.price?.id), status: ended ? "active" : o.status, stripe_customer_id: o.customer, stripe_subscription_id: ended ? null : o.id, current_period_end: end ? new Date(end * 1000).toISOString() : null }).eq("workspace_id", ws);
      if (error) { console.error(error); return new Response("retry", { status: 500 }); }
    }
  }
  return new Response("ok");
}
