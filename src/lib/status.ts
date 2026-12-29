import "server-only";
import type { Ctx } from "./context";
import * as env from "./env";
import { myStore } from "./integrations/shopify-sync";
/** Yes/no facts about what's connected. Safe to send to the browser: no secrets. */
export async function connections(ctx: Ctx) {
  const [auto] = await ctx.sys.list("autopilot_settings", { limit: 1 }), last = auto?.last_tick_at ?? null;
  const [creds, shop] = await Promise.all([ctx.sys.list("integration_credentials"), myStore(ctx)]), of = (p: string) => creds.find((c) => c.provider === p), meta = of("meta");
  return {
    demo: ctx.demo, ai: env.aiConfigured(), aiModel: env.aiConfigured() ? env.env.anthropicModel : null, video: env.videoConfigured(), email: env.emailConfigured(), billing: env.billingConfigured(), voice: env.voiceConfigured(), helperModel: env.aiConfigured() ? env.env.assistantModel : null,
    shopify: { ready: env.shopifyConfigured(), connected: !!of("shopify") && shop?.status !== "error", broken: shop?.status === "error", account: of("shopify")?.account_ref ?? null, name: shop?.name ?? null, install: env.env.shopifyInstall ?? null, signup: env.env.shopifySignup },
    meta: { ready: env.metaConfigured(), connected: !!meta, account: meta?.account_ref ?? null, accounts: (meta?.meta.accounts ?? []) as { id: string; name: string; currency: string }[] },
    clock: { set: !!env.env.cronSecret, running: !!last && Date.now() - Date.parse(last) < 30 * 60_000, last },
    cj: { connected: !!of("cj"), account: of("cj")?.account_ref ?? null },
  };
}
export type Connections = Awaited<ReturnType<typeof connections>>;
