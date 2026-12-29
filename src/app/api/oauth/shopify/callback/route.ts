import { shopifyConfigured } from "@/lib/env";
import { loadKeys } from "@/lib/vault";
import { AppError } from "@/lib/errors";
import { dropCredential } from "@/lib/integrations/credentials";
import { connect, validCallback } from "@/lib/integrations/shopify";
import { adopt, myStore } from "@/lib/integrations/shopify-sync";
import { backToShop, finishOAuth, messageOf } from "@/lib/oauth";
export const maxDuration = 60;
export async function GET(req: Request) {
  await loadKeys();
  const q = new URL(req.url).searchParams;
  try {
    if (!shopifyConfigured()) throw new AppError("Shopify isn't set up on the server yet.");
    const { ctx, state } = await finishOAuth("shopify", q.get("state")), shop = state.shop;
    if (!validCallback(q) || q.get("shop") !== shop) throw new AppError("Shopify's reply couldn't be verified. Start again.");
    if (!q.get("code")) throw new AppError("You didn't give permission in Shopify, so nothing was connected. You can try again.");
    const mine = await myStore(ctx); if (mine && mine.domain !== shop) throw new AppError(`This page already runs ${mine.name}. Add another store first, or disconnect this one.`, 409, "store_busy");
    const scopes = await connect(ctx, shop, q.get("code")!);
    try { await adopt(ctx, shop, scopes); } catch (e) { if (!mine) await dropCredential(ctx, "shopify"); throw e; }
  } catch (e) { if ((e as any)?.digest) throw e; backToShop({ problem: messageOf(e) }); }
  backToShop({ copy: "1" });
}
