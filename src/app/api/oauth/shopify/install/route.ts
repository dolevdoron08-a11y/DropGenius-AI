import { redirect } from "next/navigation";
import { loadKeys } from "@/lib/vault";
import { getCtx, isAdmin } from "@/lib/context";
import { shopifyConfigured } from "@/lib/env";
import { authorizeUrl, shopDomain, validCallback } from "@/lib/integrations/shopify";
import { myStore } from "@/lib/integrations/shopify-sync";
import { backToShop, beginOAuth, messageOf } from "@/lib/oauth";
/** The app's "App URL" in Shopify. Someone pressed Install (or opened the app) there, so Shopify already knows which store it is. */
export async function GET(req: Request) {
  await loadKeys();
  const q = new URL(req.url).searchParams; let to = "/app/connect";
  try {
    if (!shopifyConfigured()) backToShop({ problem: "Shopify isn't set up on the server yet." });
    if (!q.get("shop") || !q.get("hmac")) backToShop({});
    if (!validCallback(q) || Math.abs(Date.now() / 1000 - Number(q.get("timestamp"))) > 86_400) backToShop({ problem: "That link from Shopify couldn't be verified. Start again." });
    const shop = shopDomain(q.get("shop")!), ctx = await getCtx(), here = `/app/connect?shop=${shop}`;
    if (!ctx) redirect(`/login?next=${encodeURIComponent(here)}`);
    const mine = await myStore(ctx);
    if (mine?.domain === shop && mine.status === "connected") to = "/app/connect"; // already linked: they just opened the app
    else if (mine && mine.domain !== shop) to = here; // this page runs another store, so ask what to do
    else if (!isAdmin(ctx)) to = here; else to = authorizeUrl(shop, await beginOAuth("shopify", { shop }));
  } catch (e) { if ((e as any)?.digest) throw e; backToShop({ problem: messageOf(e) }); }
  redirect(to);
}
