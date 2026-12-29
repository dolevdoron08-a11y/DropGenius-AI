import { after } from "next/server";
import { loadKeys } from "@/lib/vault";
import { systemCtx } from "@/lib/autopilot/connect";
import { advance, alert, enqueue } from "@/lib/autopilot/engine";
import { log } from "@/lib/context";
import { adminClient } from "@/lib/db/supabase";
import { shopifyConfigured } from "@/lib/env";
import { fetchOrder, upsertOrder, validWebhook } from "@/lib/integrations/shopify";
import { forgetCustomers, productGone, refreshProduct, refreshStock, refreshStore } from "@/lib/integrations/shopify-sync";

export const maxDuration = 300;
/** The body only tells us what changed. The facts are fetched from Shopify, so late, repeated or mixed-up messages are harmless. */
export async function POST(req: Request) {
  await loadKeys();
  const raw = Buffer.from(await req.arrayBuffer());
  if (!shopifyConfigured() || !validWebhook(raw, req.headers.get("x-shopify-hmac-sha256"))) return new Response("Invalid signature", { status: 401 });
  const db = adminClient(), topic = req.headers.get("x-shopify-topic") ?? "", shop = req.headers.get("x-shopify-shop-domain") ?? "", event_id = req.headers.get("x-shopify-webhook-id") ?? "";
  let body: any; try { body = JSON.parse(raw.toString() || "{}"); } catch { return new Response("Not JSON", { status: 400 }); }
  const legal = ["customers/data_request", "customers/redact", "shop/redact"].includes(topic);
  // Requests by law also come after a store has left.
  const { data: found, error } = await db.from("stores").select("*").eq("platform", "shopify").eq("domain", shop).eq("is_demo", false);
  if (error) return new Response("retry", { status: 500 });
  const stores = (found ?? []).filter((s) => legal || s.status !== "disconnected"); if (!stores.length) return new Response("ok");
  const { error: seen } = await db.from("webhook_events").insert({ provider: "shopify", event_id });
  if (seen?.code === "23505") return new Response("ok");
  if (seen) return new Response("retry", { status: 500 });
  try {
    for (const store of stores) {
      const ctx = await systemCtx(store.workspace_id), { sys } = ctx, gid = body.admin_graphql_api_id as string | undefined;
      if (topic === "app/uninstalled") {
        // A late message about an earlier goodbye must not cut a new connection: this one was made after it was sent.
        const at = Date.parse(req.headers.get("x-shopify-triggered-at") ?? ""), { data: c } = await db.from("integration_credentials").select("updated_at, meta").eq("workspace_id", store.workspace_id).eq("provider", "shopify").maybeSingle();
        if (at && c?.meta?.connected_at && Date.parse(c.meta.connected_at) > at) continue;
        await sys.update("stores", store.id, { status: "disconnected", error: null });
        await db.from("integration_credentials").delete().eq("workspace_id", store.workspace_id).eq("provider", "shopify");
        await log({ sys }, "integration.disconnected", `The app was removed in Shopify, so ${shop} is no longer connected`, { actor_type: "webhook", is_demo: false });
        await alert(ctx, { key: "store_link", kind: "store_link", message: "Your Shopify store was disconnected in Shopify. Connect it again to go on" });
      } else if (topic === "customers/redact") {
        await forgetCustomers(ctx, body.orders_to_redact?.length ? body.orders_to_redact.map((x: number) => `gid://shopify/Order/${x}`) : null, body.customer?.email ?? "nobody"); await log({ sys }, "privacy.redact", "Removed a customer's details because Shopify asked", { actor_type: "webhook", is_demo: false });
      } else if (topic === "shop/redact") {
        if (store.status !== "disconnected") continue; // they came back in the meantime
        await forgetCustomers(ctx, null); await log({ sys }, "privacy.redact", `Removed the customer details of ${shop}`, { actor_type: "webhook", is_demo: false });
      } else if (topic === "customers/data_request") {
        await alert(ctx, { key: `privacy:${body.data_request?.id ?? event_id}`, kind: "privacy", message: `A customer asked to see the details you keep about them${body.orders_requested?.length ? ` (${body.orders_requested.length} orders)` : ""}. Look them up under Orders and send them within 30 days` });
      } else if (topic === "products/delete") await productGone(ctx, `gid://shopify/Product/${body.id}`);
      else if (topic.startsWith("products/") && gid) await refreshProduct(ctx, shop, gid);
      else if (topic === "inventory_levels/update" && body.inventory_item_id) await refreshStock(ctx, shop, `gid://shopify/InventoryItem/${body.inventory_item_id}`);
      else if (topic === "shop/update" || topic === "app/scopes_update") await refreshStore(ctx, store);
      else if (topic.startsWith("orders/") && gid) {
        const o = await fetchOrder(ctx, gid);
        if (o) { await upsertOrder(ctx, store.id, o, await sys.list("products", { limit: 1000 })); await log({ sys }, "order.received", `Order ${o.name} updated from Shopify`, { actor_type: "webhook", is_demo: false });
          // Answer Shopify straight away, then do the work.
          after(async () => { try { const c = await systemCtx(store.workspace_id), [mine] = await sys.list("orders", { eq: { external_id: o.id }, limit: 1 }); if (mine) { await enqueue(c, mine); await advance(c, mine.id); } } catch (e) { console.error("autopilot after webhook", e); } }); }
      }
    }
    return new Response("ok");
  } catch (e) {
    console.error("shopify webhook failed", topic, e);
    await db.from("webhook_events").delete().eq("provider", "shopify").eq("event_id", event_id); // let Shopify send it again
    return new Response("retry", { status: 500 });
  }
}
