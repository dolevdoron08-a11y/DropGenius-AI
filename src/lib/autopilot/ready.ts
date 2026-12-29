import "server-only";
import type { Ctx } from "../context";
import { emailConfigured, env } from "../env";
import { missingScopes } from "../integrations/shopify";
import { buyersClosed } from "../integrations/shopify-sync";
import type { AutopilotSettings } from "../types";
/** What still has to be done before orders can run by themselves. Each line is a fact that was checked, not a promise. */
export async function ready(ctx: Ctx, s: AutopilotSettings) {
  const [creds, stores, links, products] = await Promise.all([ctx.sys.list("integration_credentials"), ctx.sys.list("stores", { eq: { status: "connected" } }), ctx.sys.list("supplier_links"), ctx.sys.list("products", { limit: 1000 })]);
  const real = products.filter((p) => ctx.demo || !p.is_demo), store = stores.find((x) => !x.is_demo), miss = store ? missingScopes(store.scopes) : [], live = real.filter((p) => ["published", "simulated"].includes(p.status)), sell = live.length ? live : real.filter((p) => p.id === ctx.workspace.guide?.product_id), todo = sell.filter((p) => !links.some((l) => l.product_id === p.id));
  const steps = [
    { id: "store", done: ctx.demo || (!!store && !miss.length && creds.some((c) => c.provider === "shopify")), label: ctx.demo ? "Practice store" : "Your store is linked", todo: miss.length ? "Link your store again" : "Link your store", fix: miss.length ? "Your store has to be linked again, so I'm allowed to mark orders as sent." : "Link your store first.", href: "/app/connect" },
    ...(store && buyersClosed(store) ? [{ id: "buyers", done: false, label: "I can see where to send orders", todo: "Let me see where to send orders", fix: "Shopify keeps the buyers' addresses closed. Your store page shows how to open them.", href: "/app/connect" }] : []),
    { id: "seller", done: ctx.demo || creds.some((c) => c.provider === "cj"), label: ctx.demo ? "Practice seller" : "Your seller is linked", todo: "Link your seller", fix: "Link your seller first.", href: "/app/auto?do=seller" },
    { id: "items", done: sell.length > 0 && !todo.length, label: "I know what to buy", todo: "Show me what to buy", fix: sell.length ? `Tell me what to buy for “${todo[0]?.title}”.` : "Find something to sell first.", href: sell.length ? "/app/auto?do=items" : "/app/find" },
  ];
  const tick = s.last_tick_at ? Date.now() - Date.parse(s.last_tick_at) : null;
  return { steps, todo, sell, email: emailConfigured(), clock: ctx.demo || (tick !== null && tick < 30 * 60_000), clockSet: ctx.demo || !!env.cronSecret, public: env.appUrl.startsWith("https://") };
}
