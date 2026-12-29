import { redirect } from "next/navigation";
import { shopifyConfigured } from "@/lib/env";
import { authorizeUrl, shopDomain } from "@/lib/integrations/shopify";
import { backToShop, beginOAuth, messageOf } from "@/lib/oauth";
export async function GET(req: Request) {
  let to: string;
  try { if (!shopifyConfigured()) backToShop({ problem: "Shopify isn't set up on the server yet." }); const shop = shopDomain(new URL(req.url).searchParams.get("shop") ?? ""); to = authorizeUrl(shop, await beginOAuth("shopify", { shop })); }
  catch (e) { if ((e as any)?.digest) throw e; backToShop({ problem: messageOf(e) }); }
  redirect(to);
}
