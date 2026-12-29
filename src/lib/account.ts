import "server-only";
import { createClient } from "@supabase/supabase-js";
import { systemCtx } from "./autopilot/connect";
import { log, type Ctx } from "./context";
import { adminClient, userClient } from "./db/supabase";
import { env } from "./env";
import { AppError } from "./errors";
import { uninstall } from "./integrations/shopify";
import { stopAds } from "./marketing/paid";
import type { Table } from "./types";

export interface AccountInfo { name: string; email: string; /** Waiting to be confirmed. */ newEmail: string | null; password: boolean; google: boolean; since: string }
const real = (ctx: Ctx) => { if (ctx.demo) throw new AppError("Practice has no account, so there's nothing to change.", 409, "demo"); };
export async function accountInfo(ctx: Ctx): Promise<AccountInfo | null> {
  if (ctx.demo) return null; const { data } = await (await userClient()).auth.getUser(), u = data.user; if (!u) return null;
  const by = new Set((u.identities ?? []).map((i) => i.provider)); return { name: ctx.user.name, email: u.email ?? "", newEmail: u.new_email ?? null, password: by.has("email") || !by.size, google: by.has("google"), since: u.created_at };
}
/** Asks for the password again before anything that could lock the owner out. A few tries, then a pause. */
async function confirmPassword(ctx: Ctx, password: string) {
  const info = await accountInfo(ctx); if (!info?.password) throw new AppError("You sign in with Google. Set a password first with “Forgot your password?” on the sign-in page.", 409, "no_password");
  if (!(await ctx.root.rateLimit(`${ctx.user.id}:password`, 5, 900))) throw new AppError("Too many tries. Wait 15 minutes, then try again.", 429, "rate_limited");
  const c = createClient(env.supabaseUrl!, env.supabaseKey!, { auth: { persistSession: false, autoRefreshToken: false } }), { data, error } = await c.auth.signInWithPassword({ email: info.email, password });
  if (error) throw error.code === "over_request_rate_limit" ? new AppError("Too many tries. Wait a few minutes.", 429, "rate_limited") : new AppError("That isn't your password.", 422, "wrong_password");
  if (data.user?.id !== ctx.user.id) throw new AppError("That isn't your password.", 422, "wrong_password");
  await c.auth.signOut({ scope: "local" }).catch(() => null); // only a check, so it leaves no extra sign-in behind
}
const said = (e: { code?: string; message: string }) => { const m: Record<string, string> = { same_password: "That's already your password. Choose a new one.", weak_password: "That password is too easy to guess. Make it longer, or add words and numbers.", email_exists: "That email can't be used. Try another one.", email_address_invalid: "That email doesn't look right.", email_address_not_authorized: "The app can't send email to that address yet. The person who runs it has to set up email in Supabase first.", over_email_send_rate_limit: "Too many emails were sent. Wait an hour, then try again.", reauthentication_needed: "To be safe, sign out, sign in again, and then try this again." }; if (!m[e.code ?? ""]) console.error("auth", e.code, e.message); return new AppError(m[e.code ?? ""] ?? "That didn't work. Nothing was changed. Try again.", 422, e.code ?? "auth"); };

export async function changeName(ctx: Ctx, name: string) {
  real(ctx); const { error } = await (await userClient()).auth.updateUser({ data: { full_name: name } }); if (error) throw said(error);
  await adminClient().from("users").update({ full_name: name }).eq("id", ctx.user.id); return {};
}
export async function changePassword(ctx: Ctx, now: string, next: string) {
  real(ctx); await confirmPassword(ctx, now); const a = (await userClient()).auth, { error } = await a.updateUser({ password: next }); if (error) throw said(error);
  const others = await a.signOut({ scope: "others" }); await log(ctx, "account.password", "Changed the password", { is_demo: false }); return { others: !others.error };
}
export async function changeEmail(ctx: Ctx, password: string, email: string) {
  real(ctx); if (email.toLowerCase() === ctx.user.email.toLowerCase()) throw new AppError("That's already your email.", 422); await confirmPassword(ctx, password);
  const { data, error } = await (await userClient()).auth.updateUser({ email }, { emailRedirectTo: `${env.appUrl}/auth/callback?next=/app/account` }); if (error) throw said(error);
  await log(ctx, "account.email", "Asked to change the sign-in email", { is_demo: false }); return { waiting: data.user?.email?.toLowerCase() !== email.toLowerCase() };
}
export async function signOutOthers(ctx: Ctx) { real(ctx); const { error } = await (await userClient()).auth.signOut({ scope: "others" }); if (error) throw said(error); await log(ctx, "account.signout", "Signed out all other devices", { is_demo: false }); return {}; }

const owned = async (ctx: Ctx) => { const { data, error } = await adminClient().from("workspaces").select("id, name").eq("owner_id", ctx.user.id); if (error) throw new AppError("Couldn't look up your stores. Try again.", 500, "database"); return data as { id: string; name: string }[]; };
const COPY: Table[] = ["stores", "products", "suppliers", "supplier_quotes", "supplier_links", "orders", "supplier_orders", "campaigns", "generated_assets", "ad_videos", "social_posts", "marketing_reports", "approvals", "alerts", "support_messages", "daily_reports", "ai_tasks", "autopilot_settings", "marketing_settings", "manager_settings", "manager_items", "activity_logs"];
/** Everything the app keeps about this person's own stores. Keys and passwords are never in it. */
export async function exportData(ctx: Ctx) {
  real(ctx); const c = adminClient(), out: Record<string, unknown> = { made_at: new Date().toISOString(), account: { name: ctx.user.name, email: ctx.user.email }, note: "Keys and passwords are left out on purpose." }, stores: unknown[] = [];
  const all = async (t: string, ws: string, col = "workspace_id") => { const rows: any[] = []; for (let i = 0; i < 100; i++) { const { data, error } = await c.from(t).select("*").eq(col, ws).order(t === "workspaces" ? "id" : "created_at").order("id").range(i * 1000, i * 1000 + 999); if (error) { console.error("export", t, error); throw new AppError("The copy couldn't be finished. Try again.", 500, "database"); } rows.push(...data); if (data.length < 1000) break; } return rows; };
  for (const w of await owned(ctx)) { const s: Record<string, unknown> = { business: (await all("workspaces", w.id, "id"))[0] }; for (const t of COPY) s[t] = await all(t, w.id); s.chats = (await all("chats", w.id)).filter((x) => x.user_id === ctx.user.id); s.chat_messages = (await all("chat_messages", w.id)).filter((x) => x.user_id === ctx.user.id); stores.push(s); }
  out.stores = stores; return out;
}
/** Deletes the account and everything in it. First it makes sure nothing keeps running or costing money without an owner. */
export async function deleteAccount(ctx: Ctx, i: { email: string; password?: string }) {
  real(ctx); if (i.email.trim().toLowerCase() !== ctx.user.email.toLowerCase()) throw new AppError("Type your own email to confirm.", 422, "confirm");
  const info = await accountInfo(ctx); if (info?.password) await confirmPassword(ctx, i.password ?? "");
  const mine = await owned(ctx), c = adminClient(), jobs = await Promise.all(mine.map((w) => systemCtx(w.id)));
  for (const j of jobs) { const [sub] = await j.sys.list("subscriptions", { limit: 1 }); if (sub?.stripe_subscription_id && sub.plan !== "free") throw new AppError("You still have a paid plan. Cancel it first under Settings, Plan and usage, so you aren't charged again.", 409, "paid_plan"); }
  // Stopped first, so no clock starts something new halfway through.
  for (const j of jobs) await j.sys.update("workspaces", j.workspace.id, { emergency_stop: true, emergency_reason: "The account is being deleted", emergency_at: new Date().toISOString() });
  for (const j of jobs) { const r = await stopAds(j, "The account is being deleted"); if (r.unsure.length) throw new AppError(`Facebook didn't confirm that these paid ads are off: ${r.unsure.join(", ")}. Switch them off in Ads Manager, then try again. Nothing is deleted yet, and everything is stopped.`, 409, "ads_on"); }
  for (const j of jobs) await uninstall(j).catch(() => null); // no store, or already gone: the key is deleted below either way
  for (const w of mine) for (const b of ["product-images", "ads"]) try { for (let n = 0; n < 50; n++) { const { data } = await c.storage.from(b).list(w.id, { limit: 100 }); if (!data?.length) break; const { error } = await c.storage.from(b).remove(data.map((f) => `${w.id}/${f.name}`)); if (error) throw error; } } catch (e) { console.error("delete files", b, e); }
  const { error } = await c.auth.admin.deleteUser(ctx.user.id); if (error) { console.error("delete user", error.code, error.message); throw new AppError("The account couldn't be deleted. Everything is stopped, so nothing runs. Try again in a minute.", 502, "delete_failed"); }
  await (await userClient()).auth.signOut({ scope: "local" }).catch(() => null); return {};
}
