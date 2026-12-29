import type { Metadata } from "next";
import { ConnectShopify } from "@/components/easy/shopify";
import { Connect } from "@/components/easy/steps";
import { storeLimit } from "@/lib/actions";
import { easy } from "@/lib/easy";
import { env } from "@/lib/env";
import { isOperator } from "@/lib/operator";
import { SCOPES } from "@/lib/integrations/shopify";
import { myStore, storeHealth } from "@/lib/integrations/shopify-sync";
import { ago } from "@/lib/ago";
export const metadata: Metadata = { title: "Shopify" };
export const maxDuration = 300;
const VIEWS = ["new", "mine", "setup"] as const;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, e = await easy(), { ctx, conn } = e;
  if (q.what === "ads") return <Connect ready={conn.meta.ready} connected={conn.meta.connected} admin={e.common.canSay} accounts={!conn.meta.account ? conn.meta.accounts : []} />;
  const [store, logs, products] = await Promise.all([myStore(ctx), ctx.db.list("activity_logs", { limit: 200 }), ctx.db.list("products", { limit: 1000 })]), mine = products.filter((p) => !p.is_demo && p.external_id), https = env.appUrl.startsWith("https://"), shop = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(q.shop ?? "") && q.shop !== store?.domain ? q.shop! : null;
  return <ConnectShopify store={store} ready={conn.shopify.ready} demo={ctx.demo} admin={e.common.canSay} operator={await isOperator(ctx)} email={ctx.user.email} install={conn.shopify.install} signup={conn.shopify.signup} health={store ? storeHealth(store, { currency: ctx.workspace.currency, https }) : []} counts={{ products: mine.length, visible: mine.filter((p) => p.status === "published").length, orders: store ? e.orders.filter((o) => o.source === "shopify" && !o.is_demo).length : 0 }}
    log={logs.filter((l) => !l.is_demo && /^(shopify\.|integration\.|order\.received|privacy\.|approval\.(executed|failed))/.test(l.action)).slice(0, 12).map((l) => ({ id: l.id, text: l.summary, when: ago(l.created_at), bad: /problem|failed/.test(l.action) }))} checked={store?.checked_at ? ago(store.checked_at).toLowerCase() : null} askShop={shop} problem={q.problem?.slice(0, 300)} view={VIEWS.find((v) => v === q.do) ?? "start"} justNow={q.new === "1"} canAdd={!ctx.demo && (ctx.stores.length < storeLimit(ctx) || ctx.stores.some((s) => !s.domain))}
    setup={{ app: `${env.appUrl}/api/oauth/shopify/install`, redirect: `${env.appUrl}/api/oauth/shopify/callback`, hooks: `${env.appUrl}/api/webhooks/shopify`, scopes: SCOPES, https }} />;
}
