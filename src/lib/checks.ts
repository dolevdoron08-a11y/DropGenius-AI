import "server-only";
import { z } from "zod";
import type { Ctx } from "./context";
import { adminClient } from "./db/supabase";
import { env, savedKeys } from "./env";
import { BACK, KEY_FORMS } from "./keys";
import * as on from "./env";
import { AppError } from "./errors";
import { database, LATE, lastBeat } from "./health";
import { cjSupplier } from "./integrations/cj";
import { readCredential } from "./integrations/credentials";
import { missingScopes } from "./integrations/shopify";
import { accounts } from "./integrations/social";
import { myStore, readShop } from "./integrations/shopify-sync";
import { ffmpeg, run } from "./marketing/render";
import { GEMINI, geminiJson } from "./ai/gemini";
import { clipModel } from "./integrations/video";
import { phoneMakes } from "./marketing/phone";
import { packReady } from "./marketing/sounds";
import { voiceKind } from "./marketing/speak";

/**
 * Asks every outside service a harmless question with the real key, and reports the real answer. Nothing is bought, sent, posted or changed.
 * works = it answered and accepted the key. problem = it didn't. off = not set up, so nothing was asked. part = the key is good, but something about it isn't finished.
 */
export interface Check { id: string; name: string; what: string; state: "works" | "part" | "problem" | "off"; say: string; /** What the person who runs the app has to do. */ fix?: string; cost: string; must: boolean; href?: string; /** Some of its keys were saved in the app, so they can be changed there. */ saved?: boolean; /** Where the company must send people back to. */ back?: string }
type Answer = Pick<Check, "state" | "say" | "fix">;
const yes = (say: string): Answer => ({ state: "works", say }), no = (say: string, fix?: string): Answer => ({ state: "problem", say, fix }), part = (say: string, fix?: string): Answer => ({ state: "part", say, fix }), off = (fix: string): Answer => ({ state: "off", say: "Not set up yet.", fix });

export async function ask(url: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
  let r: Response; try { r = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(12_000) }); } catch { return { status: 0, body: null }; }
  return { status: r.status, body: await r.json().catch(() => null) };
}
const quiet = (name: string, s: number) => no(s ? `${name} has a problem right now (${s}).` : `I couldn't reach ${name}.`, "Try again in a few minutes.");
const wrong = (name: string, key: string) => no(`${name} didn't accept the key.`, `Copy ${key} again, and save it again.`);
const bearer = (k: string) => ({ headers: { Authorization: `Bearer ${k}` } });

async function claude(): Promise<Answer> {
  if (!on.claudeConfigured()) return on.aiConfigured() ? off("Optional, because Google's AI already writes for you. Claude also lets me look things up on the web.") : off("This, or Google's free AI, so I can think and write.");
  const models = [...new Set([env.anthropicModel, env.assistantModel])];
  for (const m of models) { const r = await ask(`https://api.anthropic.com/v1/models/${encodeURIComponent(m)}`, { headers: { "x-api-key": env.anthropicKey!, "anthropic-version": "2023-06-01" } }); if ([401, 403].includes(r.status)) return wrong("Claude", "ANTHROPIC_API_KEY"); if (r.status === 404) return no(`Claude has no model called ${m}.`, "Correct ANTHROPIC_MODEL, or remove it to use the normal one."); if (r.status !== 200) return quiet("Claude", r.status); }
  // The list of models is free to read, even with no credit. One very short real answer shows that it can really write.
  const t = await ask("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": env.anthropicKey!, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model: env.anthropicModel, max_tokens: 16, messages: [{ role: "user", content: "Reply with the word OK." }] }) });
  if (t.status === 200) return yes(`Claude answered, with ${env.anthropicModel}.`); if (t.status === 429) return part("The key is good, but Claude is busy or you reached your limit.", "Check your limits at platform.claude.com."); const why = String(t.body?.error?.message ?? "");
  return /credit|billing/i.test(why) ? no("The key is good, but there's no credit left.", "Add credit at platform.claude.com under Billing.") : t.status >= 500 || !t.status ? quiet("Claude", t.status) : no(`Claude refused to answer${why ? `: ${why.slice(0, 160)}` : "."}`);
}
async function gemini(): Promise<Answer> {
  if (!env.geminiKey) return on.claudeConfigured() ? off("Optional, because Claude already writes for you.") : off("Free. This, or Claude, so I can think and write.");
  let last = 0; for (const m of env.geminiModel ? [env.geminiModel] : GEMINI) { const r = await ask(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, { method: "POST", headers: { "x-goog-api-key": env.geminiKey, "content-type": "application/json" }, body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with the word OK." }] }] }) }), why = String(r.body?.error?.message ?? ""); last = r.status; if (r.status === 200) { try { await geminiJson({ schema: z.object({ word: z.string() }), system: "You test a connection.", text: "Put the word OK in it.", maxTokens: 500 }); } catch (e) { return no(`Google's AI answers, but it can't write for me yet. ${(e as Error).message}`, "Press “Check again” in a minute."); } return yes(`Google's AI answered, with ${m}.${on.claudeConfigured() ? " I use Claude first, because you have both." : ""}`); } if ([401, 403].includes(r.status) || /api key/i.test(why)) return wrong("Google", "the key"); if (r.status === 400 && /location|region/i.test(why)) return no("Google doesn't offer its free level in your country.", "Use Claude, or switch on paid use at Google."); }
  return last === 429 ? part("The key is good, but its free use is finished for now.", "Try again later.") : quiet("Google", last);
}
async function resend(): Promise<Answer> {
  if (!env.resendKey || !env.emailFrom) return off("Lets me email you and your customers.");
  const r = await ask("https://api.resend.com/domains", bearer(env.resendKey)), mine = env.emailFrom.match(/@([^>\s]+)/)?.[1]?.toLowerCase();
  if (r.status === 401 && r.body?.name === "restricted_api_key") return part("The key may send emails. It isn't allowed to tell me if your domain is ready.", "Send yourself a test email from resend.com to be sure."); if ([400, 401, 403].includes(r.status)) return wrong("Resend", "RESEND_API_KEY"); if (r.status !== 200) return quiet("Resend", r.status);
  const d = (r.body?.data ?? []).find((x: any) => mine === String(x.name).toLowerCase() || mine?.endsWith(`.${String(x.name).toLowerCase()}`)); if (!d) return no(`EMAIL_FROM uses ${mine ?? "no domain"}, and that domain isn't in your Resend account.`, "Add the domain in Resend, or change EMAIL_FROM.");
  return d.status === "verified" ? yes(`Emails can go out from ${env.emailFrom}.`) : no(`Resend hasn't confirmed ${d.name} yet (${d.status}).`, "Add the DNS records Resend shows you, then press Verify there.");
}
async function eleven(): Promise<Answer> {
  if (!on.voiceConfigured()) return off("Optional. A nicer voice for me and your ads."); for (const id of new Set([env.elevenVoice, env.adVoice])) { const r = await ask(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(id)}`, { headers: { "xi-api-key": env.elevenKey! } }), s = r.body?.detail?.status; if (s === "missing_permissions") return part("The key is good, but it isn't allowed to read voices, so I can't check the voice you chose."); if (r.status === 401) return wrong("ElevenLabs", "ELEVENLABS_API_KEY"); if ([400, 404].includes(r.status)) return no("ElevenLabs doesn't have the voice you chose.", "Correct ELEVENLABS_VOICE_ID or AD_VOICE_ID."); if (r.status !== 200) return quiet("ElevenLabs", r.status); } return yes("ElevenLabs accepted the key and has your voice.");
}
async function replicate(): Promise<Answer> {
  if (!env.replicateToken) return off("Optional. Brings your product photos to life in ads."); 
  const a = await ask("https://api.replicate.com/v1/account", bearer(env.replicateToken)); if (a.status === 401) return wrong("Replicate", "REPLICATE_API_TOKEN"); if (a.status !== 200) return quiet("Replicate", a.status);
  const model = await clipModel(), m = await ask(`https://api.replicate.com/v1/models/${model}`, bearer(env.replicateToken)); return m.status === 404 ? no(`Replicate has no model called ${model}.`, "Correct the video model, or leave it empty.") : m.status === 200 ? yes(`Ready to make moving scenes with ${model}. You pay Replicate for each one.`) : quiet("Replicate", m.status);
}
async function stripe(): Promise<Answer> {
  if (!on.billingConfigured()) return off("Only if other people will pay you to use this app."); let test = false;
  for (const [k, id] of [["STRIPE_PRICE_GROWTH", env.stripeGrowth!], ["STRIPE_PRICE_SCALE", env.stripeScale!]]) { const r = await ask(`https://api.stripe.com/v1/prices/${encodeURIComponent(id)}`, bearer(env.stripeKey!)); if (r.status === 401) return wrong("Stripe", "STRIPE_SECRET_KEY"); if (r.status === 404 || r.status === 400) return no(`Stripe doesn't know the price in ${k}.`, "Use the price's id. It starts with price_."); if (r.status === 403) return no("This Stripe key isn't allowed to read prices.", "Use a key that can."); if (r.status !== 200) return quiet("Stripe", r.status); if (!r.body.active || r.body.recurring?.interval !== "month") return no(`The price in ${k} isn't an active monthly price.`); test = !r.body.livemode; }
  return test ? part("Stripe works, in test mode. Nobody can really pay you yet.", "Switch to your live Stripe key and prices when you're ready.") : yes("Stripe is ready to take real payments.");
}
async function metaApp(): Promise<Answer> {
  if (!on.metaConfigured()) return off("Lets me post on Facebook and Instagram, and run ads."); const r = await ask(`https://graph.facebook.com/${env.metaVersion}/${encodeURIComponent(env.metaId!)}?fields=id,name`, bearer(`${env.metaId}|${env.metaSecret}`)); return r.status === 200 ? yes("Facebook knows the app. Now each person links their own page.") : r.status && r.status < 500 ? wrong("Facebook", "META_APP_ID and META_APP_SECRET") : quiet("Facebook", r.status);
}
async function tiktokApp(): Promise<Answer> {
  if (!on.tiktokConfigured()) return off("Lets me send videos to TikTok."); const r = await ask("https://open.tiktokapis.com/v2/oauth/token/", { method: "POST", body: new URLSearchParams({ client_key: env.tiktokKey!, client_secret: env.tiktokSecret!, grant_type: "client_credentials" }) }); return r.body?.access_token ? yes("TikTok knows the app.") : r.status && r.status < 500 ? wrong("TikTok", "TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET") : quiet("TikTok", r.status);
}
/** Google only checks an app's own keys while signing someone in. A made-up sign-in is refused either way, but the reason tells whether the keys are right. */
async function googleApp(): Promise<Answer> {
  if (!on.youtubeConfigured()) return off("Lets me post on YouTube."); const r = await ask("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ client_id: env.googleId!, client_secret: env.googleSecret!, grant_type: "refresh_token", refresh_token: "check" }) }); return r.body?.error === "invalid_grant" ? yes("Google knows the app.") : ["invalid_client", "unauthorized_client"].includes(r.body?.error) ? wrong("Google", "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET") : quiet("Google", r.status);
}
async function data(): Promise<Answer> {
  const d = await database(); if (d === "key") return wrong("Supabase", "SUPABASE_SECRET_KEY"); if (d === "down") return quiet("Supabase", 0); if (d === "missing") return no("The database is empty.", "In Supabase, open SQL Editor, paste in supabase/setup/new-project.sql and press Run."); if (d === "old") return no("The database is missing the newest part.", "In Supabase, open SQL Editor, paste in supabase/setup/update.sql and press Run.");
  const { error } = await adminClient().storage.getBucket("ads"); return error ? part("Saving works, but there's no place for videos.", "Run supabase/setup/update.sql in Supabase.") : yes("Saving and videos both work.");
}
async function signIn(): Promise<Answer> {
  const r = await ask(`${env.supabaseUrl}/auth/v1/settings`, { headers: { apikey: env.supabaseKey! } }); if ([401, 403].includes(r.status)) return wrong("Supabase", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"); if (r.status !== 200) return quiet("Supabase", r.status);
  if (!r.body?.external?.email) return no("Signing in with email is switched off in Supabase.", "Switch it on under Authentication, Sign In / Providers."); if (env.google && !r.body.external.google) return no("The Google button shows here, but Google is switched off in Supabase.", "Switch Google on in Supabase, or remove GOOGLE_SIGN_IN."); if (r.body.mailer_autoconfirm) return part("People can sign in, but their email isn't checked first.", "In Supabase, switch on “Confirm email”."); return yes(`People can sign in with email${env.google ? " and Google" : ""}.`);
}
async function address(): Promise<Answer> {
  if (!env.appUrl.startsWith("https://")) return no("The app only runs on this computer, so Shopify and your seller can't send it messages.", "Put the app online, then set APP_URL to its https address."); const r = await ask(`${env.appUrl}/api/health`); return r.body?.app === "dropgenius" ? yes(`Online at ${env.appUrl}.`) : no(`Nothing from this app answers at ${env.appUrl}.`, "Correct APP_URL. It must be exactly the address you open the app with.");
}
async function clock(): Promise<Answer> {
  if (!env.cronSecret) return off("Save CRON_SECRET, and CLOCK=on if your host keeps the app running."); const b = await lastBeat(); if (!b) return no("It has never run.", "Set CLOCK=on on the server, or run supabase/setup/clock.sql."); if (Date.now() - Date.parse(b.at) > LATE) return no("It stopped running, so orders and posts are waiting.", "Restart the app. If you use supabase/setup/clock.sql, check it's still scheduled there."); return b.failed ? part(`It runs, but ${b.failed} ${b.failed === 1 ? "job" : "jobs"} went wrong last time.`, "Look in the server's log for the reason.") : yes("It wakes me up every few minutes.");
}
async function videos(): Promise<Answer> {
  try { await run(["-version"], { timeoutMs: 10_000 }); await ffmpeg(); } catch { return no("The video maker doesn't run on this server.", "Install ffmpeg and set FFMPEG_PATH."); } const v = voiceKind(); if (phoneMakes()) return yes(`Your phone or computer makes the videos for free while the app is open, because this server is small${v === "eleven" ? ". The ElevenLabs voice is on" : packReady() ? ". The free voice is built in" : ". They have music and words, but no voice"}.`); return v ? yes(`I can make finished videos, with ${v === "eleven" ? "the ElevenLabs voice" : "the free built-in voice"}.`) : part("I can make videos, but without a voice.", "Run “npm run voice” once, or set up ElevenLabs.");
}
async function store(ctx: Ctx): Promise<Answer> {
  if (!on.shopifyConfigured()) return { ...off("The person who runs this app has to make a Shopify app first."), say: "Shopify isn't set up in this app yet." }; const s = await myStore(ctx); if (!s) return { ...off("Link your store."), say: "No store is linked." };
  const i = await readShop(ctx); return missingScopes(i.scopes).length ? no(`${i.name} answered, but some permissions are missing.`, "Link your store again and say yes to everything.") : yes(`${i.name} answered, and I'm allowed to do my job.`);
}
async function seller(ctx: Ctx): Promise<Answer> { if (!(await readCredential(ctx, "cj"))) return { ...off("Link your seller."), say: "No seller is linked." }; const b = await cjSupplier.balance(ctx); return b > 0 ? yes(`CJdropshipping answered. Your wallet has $${b.toFixed(2)}.`) : part("CJdropshipping answered. Your wallet is empty.", "Add money to your CJdropshipping wallet before you use real money."); }

/** One failing check never hides the others, and an unexpected crash is shown as a problem, not as fine. */
const safe = async (f: () => Promise<Answer>): Promise<Answer> => { try { return await Promise.race([f(), new Promise<Answer>((r) => setTimeout(() => r(no("This took too long to answer.", "Try again in a few minutes.")), 25_000).unref())]); } catch (e) { if (!(e instanceof AppError)) console.error("check", e); return no(e instanceof AppError ? e.message : "I couldn't check this one."); } };

/** Things that belong to one business. Its owner sees them. */
export async function businessChecks(ctx: Ctx): Promise<Check[]> {
  const linked = await accounts(ctx).catch(() => []), social = linked.filter((a) => a.linked), broken = social.filter((a) => a.problem), [s, j] = await Promise.all([safe(() => store(ctx)), safe(() => seller(ctx))]);
  return [
    { id: "store", name: "Your Shopify store", what: "Where people buy", ...s, cost: "Shopify's monthly plan", must: true, href: "/app/connect" },
    { id: "seller", name: "Your seller", what: "Who sends the things", ...j, cost: "Free. You pay for each order", must: true, href: "/app/find" },
    { id: "social", name: "Your social accounts", what: "Where I post", ...(broken.length ? no(broken.map((a) => a.problem).join(" "), "Link it again.") : social.length ? yes(`Linked: ${social.map((a) => a.name ?? a.id).join(", ")}.`) : { ...off("Link one when you want me to post."), say: "None linked." }), cost: "Free", must: false, href: "/app/market" },
  ];
}
/** Keys and hosting. Only the person who runs the app sees these. */
export async function appChecks(only?: string): Promise<Check[]> {
  const list: [Omit<Check, "state" | "say" | "fix">, () => Promise<Answer>][] = [
    [{ id: "database", name: "Saving your work", what: "Supabase", cost: "Free to start", must: true }, data], [{ id: "signin", name: "Signing in", what: "Supabase", cost: "Free", must: true }, signIn],
    [{ id: "address", name: "Being online", what: "Your web host", cost: "Paid hosting, monthly", must: true }, address], [{ id: "clock", name: "The clock", what: "Keeps me working day and night", cost: "Free", must: true }, clock],
    [{ id: "gemini", name: "Thinking and writing, free", what: "Google's AI", cost: "Free level. Google may use what is sent to improve its products", must: !on.claudeConfigured() }, gemini], [{ id: "claude", name: "Thinking, writing and talking", what: "Claude", cost: "Paid by use", must: !on.aiConfigured() }, claude], [{ id: "shopify", name: "The Shopify app", what: "Lets people link a store", cost: "Free", must: true }, async () => (on.shopifyConfigured() ? part("The keys are saved. Shopify only checks them when someone links a store.", "Link a store to test them.") : { ...off("Set it up, step by step."), href: "/app/connect?do=setup" })],
    [{ id: "email", name: "Sending emails", what: "Resend", cost: "Free to start. You need your own domain", must: false }, resend], [{ id: "videos", name: "Making videos", what: "Built in", cost: "Free", must: false }, videos],
    [{ id: "voice", name: "A more natural voice", what: "ElevenLabs", cost: "Paid", must: false }, eleven], [{ id: "clips", name: "AI-made moving scenes", what: "Replicate", cost: "Paid for each clip", must: false }, replicate],
    [{ id: "meta", name: "Facebook and Instagram", what: "Meta", cost: "Free. Meta has to approve it for other people's accounts", must: false }, metaApp], [{ id: "tiktok", name: "TikTok", what: "TikTok", cost: "Free. TikTok has to approve it", must: false }, tiktokApp],
    [{ id: "youtube", name: "YouTube", what: "Google", cost: "Free. Google has to check it, or videos stay private", must: false }, googleApp], [{ id: "stripe", name: "Selling plans to others", what: "Stripe", cost: "Stripe takes a part of each payment", must: false }, stripe],
  ];
  return Promise.all(list.filter(([c]) => !only || c.id === only).map(async ([c, f]) => ({ ...c, ...(await safe(f)), ...(KEY_FORMS[c.id]?.fields.some((k) => savedKeys().values[k.name]) ? { saved: true } : {}), ...(BACK[c.id] ? { back: env.appUrl + BACK[c.id] } : {}) })));
}
