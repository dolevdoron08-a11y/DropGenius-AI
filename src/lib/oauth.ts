import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireAdmin, requireCtx, type Ctx } from "./context";
import { randomToken, readState, safeEqual, signState } from "./crypto";
import { env } from "./env";
import { AppError } from "./errors";

const NAME = "dg_oauth";
/** State is signed, expires in 10 minutes, and must match a cookie in the browser that started the flow. */
export async function beginOAuth(provider: string, extra: Record<string, string> = {}) {
  const ctx = await requireCtx(); requireAdmin(ctx);
  const nonce = randomToken();
  (await cookies()).set(NAME, nonce, { httpOnly: true, sameSite: "lax", secure: env.appUrl.startsWith("https"), path: "/api/oauth", maxAge: 600 });
  return signState({ provider, nonce, user: ctx.user.id, ws: ctx.workspace.id, ...extra });
}
export async function finishOAuth(provider: string, state: string | null): Promise<{ ctx: Ctx; state: Record<string, string> }> {
  const ctx = await requireCtx(); requireAdmin(ctx);
  const s = state ? readState(state) : null, jar = await cookies(), nonce = jar.get(NAME)?.value ?? "";
  jar.set(NAME, "", { path: "/api/oauth", maxAge: 0 });
  if (!s || s.provider !== provider || !safeEqual(s.nonce, nonce) || s.user !== ctx.user.id || s.ws !== ctx.workspace.id) throw new AppError("The sign-in link expired or didn't match. Start again.", 400, "bad_state");
  return { ctx, state: s };
}
export function backToSettings(message: string, ok: boolean): never { redirect(`/app/advanced/settings?tab=connections&${new URLSearchParams({ [ok ? "done" : "problem"]: message })}`); }
export function backTo(message: string, ok: boolean): never { redirect(`/app/market?do=accounts&${new URLSearchParams({ [ok ? "done" : "problem"]: message })}`); }
export function backToShop(q: Record<string, string>): never { redirect(`/app/connect?${new URLSearchParams(q)}`); }
export const messageOf = (e: unknown) => { if (e instanceof AppError) return e.message; console.error(e); return "The connection didn't complete. Try again."; };
