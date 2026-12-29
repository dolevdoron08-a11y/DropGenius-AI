import "server-only";
import type { Ctx } from "../context";
import { open, seal } from "../crypto";
import type { Credential } from "../types";
type HasSys = Pick<Ctx, "sys" | "workspace">;

export async function readCredential<T>(ctx: HasSys, provider: string): Promise<(Credential & { secret: T }) | null> {
  const [c] = await ctx.sys.list("integration_credentials", { eq: { provider }, limit: 1 });
  return c ? { ...c, secret: open<T>(c.secret_encrypted, `${ctx.workspace.id}:${provider}`) } : null;
}
export async function saveCredential(ctx: HasSys, provider: string, secret: unknown, rest: { account_ref?: string | null; expires_at?: string | null; meta?: Record<string, any> } = {}) {
  const row = { provider, secret_encrypted: seal(secret, `${ctx.workspace.id}:${provider}`), ...rest };
  const [old] = await ctx.sys.list("integration_credentials", { eq: { provider }, limit: 1 });
  return old ? ctx.sys.update("integration_credentials", old.id, row) : ctx.sys.insert("integration_credentials", row);
}
export async function dropCredential(ctx: HasSys, provider: string) {
  const [c] = await ctx.sys.list("integration_credentials", { eq: { provider }, limit: 1 });
  if (c) await ctx.sys.remove("integration_credentials", c.id);
}
