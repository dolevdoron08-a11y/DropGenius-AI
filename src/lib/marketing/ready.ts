import "server-only";
import type { Ctx } from "../context";
import { aiConfigured, clipsConfigured, env } from "../env";
import { accounts } from "../integrations/social";
import { sellable } from "./jobs";
import { marketing } from "./studio";
/** What still has to be done before marketing can run by itself. Every line was checked just now. */
export async function marketingReady(ctx: Ctx) {
  const [s, products, creds] = await Promise.all([marketing(ctx), ctx.sys.list("products", { limit: 1000 }), ctx.sys.list("integration_credentials")]), acc = await accounts(ctx), sell = sellable(products, ctx), linked = ctx.demo || acc.some((a) => a.linked), meta = creds.find((c) => c.provider === "meta"), tick = s.last_tick_at ? Date.now() - Date.parse(s.last_tick_at) : null, live = ctx.demo ? products.find((p) => p.id === ctx.workspace.guide?.product_id) : products.find((p) => p.status === "published" && !p.is_demo);
  const steps = [
    { id: "item", done: sell.length > 0, label: sell.length === 1 ? `I'll advertise “${sell[0].title}”` : `I'll advertise ${sell.length} things`, todo: live && !ctx.demo ? "Add a photo of your product" : "Put something in your store", fix: "Put something with a photo in your store first.", href: live ? "/app/shop" : "/app/find" },
    { id: "writer", done: ctx.demo || aiConfigured(), label: ctx.demo ? "Practice ad writer" : "I can write your ads", todo: "Switch on the AI, so I can write", fix: "The AI isn't switched on yet. The person who set up this app has to add its key.", href: "/app/market?do=works" },
    { id: "accounts", done: linked, label: ctx.demo ? "Practice accounts" : `Linked: ${acc.filter((a) => a.linked).map((a) => ({ tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", youtube: "YouTube" })[a.id]).join(", ")}`, todo: "Link where you want to post", fix: "Link at least one account first.", href: "/app/market?do=accounts" },
  ];
  return { s, steps, accounts: acc, sell, clock: ctx.demo || (tick !== null && tick < 40 * 60_000), clockSet: ctx.demo || !!env.cronSecret, clips: clipsConfigured(), adAccounts: (meta?.meta.accounts ?? []) as { id: string; name: string; currency: string }[], adAccount: meta?.account_ref ?? null, pages: (meta?.meta.pages ?? []) as { id: string; name: string; ig: { username: string } | null }[], page: (meta?.meta.page ?? null) as string | null };
}
