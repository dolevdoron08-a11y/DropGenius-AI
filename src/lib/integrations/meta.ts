import "server-only";
import type { Ctx } from "../context";
import { env } from "../env";
import { AppError, ExternalError } from "../errors";
import { callExternal } from "../http";
import type { Campaign } from "../types";
import { metaPages, type Page } from "./social";
import { readCredential, saveCredential } from "./credentials";

const ZERO_DECIMAL = ["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"];
const base = () => `https://graph.facebook.com/${env.metaVersion}`;
const callback = () => `${env.appUrl}/api/oauth/meta/callback`;
const SCOPES = "ads_management,ads_read,business_management,pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_ads,read_insights,instagram_basic,instagram_content_publish,instagram_manage_insights";
export const authorizeUrl = (state: string) => `https://www.facebook.com/${env.metaVersion}/dialog/oauth?${new URLSearchParams({ client_id: env.metaId!, redirect_uri: callback(), state, response_type: "code", ...(env.metaConfig ? { config_id: env.metaConfig } : { scope: SCOPES }) })}`;
const post = (path: string, body: Record<string, string>, auth?: string) => callExternal("Meta", `${base()}${path}`, { method: "POST", safeToRepeat: false, headers: auth ? { Authorization: `Bearer ${auth}` } : {}, body: new URLSearchParams(body) });
const get = (path: string, auth: string) => callExternal("Meta", `${base()}${path}`, { safeToRepeat: true, headers: { Authorization: `Bearer ${auth}` } });

export async function connect(ctx: Ctx, code: string) {
  const short = await post("/oauth/access_token", { client_id: env.metaId!, client_secret: env.metaSecret!, redirect_uri: callback(), code });
  const long = await post("/oauth/access_token", { grant_type: "fb_exchange_token", client_id: env.metaId!, client_secret: env.metaSecret!, fb_exchange_token: short.access_token });
  const accounts = await get("/me/adaccounts?fields=id,name,currency&limit=50", long.access_token);
  const list = (accounts.data ?? []).map((a: any) => ({ id: a.id, name: a.name, currency: a.currency }));
  const { pages, tokens } = await metaPages(long.access_token).catch(() => ({ pages: [] as Page[], tokens: {} }));
  await saveCredential(ctx, "meta", { access_token: long.access_token, pages: tokens }, { account_ref: list.length === 1 ? list[0].id : null, expires_at: long.expires_in ? new Date(Date.now() + long.expires_in * 1000).toISOString() : null, meta: { accounts: list, pages, page: pages.length === 1 ? pages[0].id : null } });
}
export async function account(ctx: Ctx) {
  const c = await readCredential<{ access_token: string }>(ctx, "meta");
  if (!c) throw new AppError("Connect Meta in Settings first.", 409, "meta_not_connected");
  if (c.expires_at && Date.parse(c.expires_at) < Date.now()) throw new AppError("The Meta connection has expired. Reconnect it in Settings.", 409, "meta_reconnect");
  if (!c.account_ref) throw new AppError("Choose which Meta ad account to use in Settings.", 409, "meta_account");
  return { id: c.account_ref, token: c.secret.access_token, currency: (c.meta.accounts ?? []).find((x: any) => x.id === c.account_ref)?.currency as string | undefined };
}
/**
 * Creates the campaign PAUSED, so it can't spend until the person adds an ad set and creative
 * and switches it on in Ads Manager. Meta has no idempotency key: an unclear answer is reported as unknown.
 */
export async function createCampaign(ctx: Ctx, c: Pick<Campaign, "name" | "objective" | "daily_budget">, currency: string, ref: string) {
  const a = await account(ctx);
  if (a.currency !== currency) throw new AppError(`This budget is in ${currency} but the Meta ad account uses ${a.currency ?? "an unknown currency"}. Change the workspace currency or choose another ad account.`, 409, "currency_mismatch");
  if (ZERO_DECIMAL.includes(currency)) throw new AppError(`${currency} budgets aren't supported yet. Create this campaign in Ads Manager.`, 409, "currency_unsupported");
  const r = await post(`/${a.id}/campaigns`, { name: `${c.name} [DG-${ref}]`, objective: c.objective, status: "PAUSED", special_ad_categories: "[]", daily_budget: String(Math.round(Number(c.daily_budget) * 100)), bid_strategy: "LOWEST_COST_WITHOUT_CAP" }, a.token);
  if (!r?.id) throw new ExternalError("Meta didn't confirm the campaign.", true);
  return { external_id: String(r.id), url: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${a.id.replace("act_", "")}` };
}
export async function campaignStats(ctx: Ctx, externalId: string) {
  const a = await account(ctx);
  const r = await get(`/${externalId}/insights?fields=spend,impressions,clicks,actions,action_values&date_preset=maximum`, a.token);
  const d = r?.data?.[0]; const of = (l: any[] | undefined) => Number(l?.find((x) => x.action_type === "purchase")?.value ?? 0);
  return { spend: Number(d?.spend ?? 0), impressions: Number(d?.impressions ?? 0), clicks: Number(d?.clicks ?? 0), conversions: of(d?.actions), revenue: of(d?.action_values) };
}

// ---- Paid ads made and watched by Autopilot Marketing. Everything is created switched off; `turnOn` is the only call that lets money be spent.
const need = (r: any, what: string) => { if (!r?.id) throw new ExternalError(`Meta didn't confirm the ${what}.`, true); return String(r.id); };
export async function adSetup(ctx: Ctx) {
  const a = await account(ctx), c = (await readCredential(ctx, "meta"))!, page = (c.meta.pages as Page[] | undefined)?.find((p) => p.id === c.meta.page); if (!page) throw new AppError("Choose which Facebook page to use first.", 409, "meta_page");
  const [info, px] = await Promise.all([get(`/${a.id}?fields=account_status,currency,name,min_daily_budget`, a.token), get(`/${a.id}/adspixels?fields=id,name,last_fired_time&limit=10`, a.token).catch(() => null)]);
  // A pixel only helps if the store is really sending it visits.
  const pixel = (px?.data ?? []).find((p: any) => p.last_fired_time && Date.now() - Date.parse(p.last_fired_time) < 7 * 864e5);
  return { id: a.id, token: a.token, currency: String(info.currency), active: info.account_status === 1, min: Number(info.min_daily_budget ?? 0) / 100, page, pixel: pixel ? String(pixel.id) : null };
}
export type AdSetup = Awaited<ReturnType<typeof adSetup>>;
export const moneyUnits = (n: number, currency: string) => { if (ZERO_DECIMAL.includes(currency)) throw new AppError(`Automatic ads can't use ${currency} yet.`, 409, "currency_unsupported"); return String(Math.round(n * 100)); };
const EU = "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" ");
/** Looks for something this app already made, by the tag in its name, so a lost answer never leads to a second one. */
export async function findByTag(s: AdSetup, edge: "campaigns" | "adsets" | "ads", tag: string): Promise<string | null> { const r = await get(`/${s.id}/${edge}?fields=id,name&limit=5&filtering=${encodeURIComponent(JSON.stringify([{ field: "name", operator: "CONTAIN", value: tag }]))}`, s.token); return r?.data?.[0]?.id ? String(r.data[0].id) : null; }
export const makeCampaign = async (s: AdSetup, name: string) => need(await post(`/${s.id}/campaigns`, { name, objective: s.pixel ? "OUTCOME_SALES" : "OUTCOME_TRAFFIC", status: "PAUSED", special_ad_categories: "[]", is_adset_budget_sharing_enabled: "false" }, s.token), "campaign");
/** The budget is for the ad's whole life, which Meta doesn't go over. A daily budget would allow it to overspend on a busy day. */
export async function makeAdSet(s: AdSetup, i: { name: string; campaign: string; cap: number; start: string; end: string; countries: string[]; key: string }) {
  const eu = i.countries.some((c) => EU.includes(c));
  return need(await post(`/${s.id}/adsets`, { name: i.name, campaign_id: i.campaign, status: "PAUSED", lifetime_budget: moneyUnits(i.cap, s.currency), start_time: i.start, end_time: i.end, billing_event: "IMPRESSIONS", bid_strategy: "LOWEST_COST_WITHOUT_CAP", ...(s.pixel ? { optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: JSON.stringify({ pixel_id: s.pixel, custom_event_type: "PURCHASE" }) } : { optimization_goal: "LINK_CLICKS" }), destination_type: "WEBSITE",
    targeting: JSON.stringify({ geo_locations: { countries: i.countries }, age_min: 18, targeting_automation: { advantage_audience: 1 } }), ...(eu ? { dsa_beneficiary: s.page.name, dsa_payor: s.page.name } : {}) }, s.token), "audience");
}
export const sendAdVideo = async (s: AdSetup, url: string, name: string) => need(await post(`/${s.id}/advideos`, { file_url: url, name }, s.token), "video");
export async function adVideoState(s: AdSetup, id: string): Promise<"ready" | "wait" | "error"> { const v = (await get(`/${id}?fields=status`, s.token))?.status?.video_status; return v === "ready" ? "ready" : v === "error" ? "error" : "wait"; }
export async function makeAd(s: AdSetup, i: { name: string; adset: string; video: string; poster: string; text: string; headline: string; link: string }) {
  const creative = { name: i.name, object_story_spec: { page_id: s.page.id, ...(s.page.ig ? { instagram_user_id: s.page.ig.id } : {}), video_data: { video_id: i.video, image_url: i.poster, message: i.text, title: i.headline, call_to_action: { type: "SHOP_NOW", value: { link: i.link } } } } };
  return need(await post(`/${s.id}/ads`, { name: i.name, adset_id: i.adset, status: "PAUSED", creative: JSON.stringify(creative) }, s.token), "ad");
}
/** Setting a switch to where it already is changes nothing, so this may be repeated until Meta says yes. */
export async function setSwitch(token: string, id: string, on: boolean) { const r = await callExternal("Meta", `${base()}/${id}`, { method: "POST", safeToRepeat: true, headers: { Authorization: `Bearer ${token}` }, body: new URLSearchParams({ status: on ? "ACTIVE" : "PAUSED" }) }); if (!r?.success) throw new ExternalError("Meta didn't confirm the change."); }
export async function switchState(token: string, id: string): Promise<{ on: boolean; state: string }> { const r = await get(`/${id}?fields=status,effective_status`, token); return { on: r.status === "ACTIVE", state: String(r.effective_status) }; }
export interface AdNumbers { id: string; state: string; spend: number; impressions: number; clicks: number; sales: number; revenue: number }
export async function adNumbers(token: string, campaign: string): Promise<AdNumbers[]> {
  const [l, r] = await Promise.all([get(`/${campaign}/ads?fields=id,effective_status&limit=50`, token), get(`/${campaign}/insights?level=ad&fields=ad_id,spend,impressions,inline_link_clicks,actions,action_values&date_preset=maximum&limit=50`, token)]), of = (x: any[] | undefined) => Number((x?.find((a) => a.action_type === "omni_purchase") ?? x?.find((a) => a.action_type === "purchase"))?.value ?? 0);
  return (l?.data ?? []).map((a: any) => { const d = r?.data?.find((x: any) => x.ad_id === a.id); return { id: String(a.id), state: String(a.effective_status), spend: Number(d?.spend ?? 0), impressions: Number(d?.impressions ?? 0), clicks: Number(d?.inline_link_clicks ?? 0), sales: of(d?.actions), revenue: of(d?.action_values) }; });
}
