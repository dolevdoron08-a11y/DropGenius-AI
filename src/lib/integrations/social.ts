import "server-only";
import type { Ctx } from "../context";
import { env, metaConfigured, tiktokConfigured, youtubeConfigured } from "../env";
import { AppError, ExternalError } from "../errors";
import { callExternal } from "../http";
import type { SocialId, SocialPost } from "../types";
import { readCredential, saveCredential } from "./credentials";

/**
 * Official publishing APIs. Each `step` does one small piece and says where things stand, so a crash or a lost answer never means posting twice:
 * the platform's own id for the upload is saved before the next piece, and the platform is asked what happened before anything is tried again.
 * "published" is only ever returned after the platform itself says the post is up.
 */
export type Where = { state: "wait"; after: number } | { state: "inbox" } | { state: "published" | "private"; id: string; url: string | null };
export interface Media { url: string; bytes(): Promise<Buffer> }
export interface Stats { views: number | null; likes: number | null; comments: number | null; shares: number | null }
export interface SocialPort { step(ctx: Ctx, p: SocialPost, m: Media, save: (remote: Record<string, any>) => Promise<void>): Promise<Where>; stats(ctx: Ctx, p: SocialPost): Promise<Stats | null> }
/** `never` = trying again can't help until a person does something. */
export class PostError extends AppError { constructor(message: string, public never = true, public relink = false) { super(message, 502, relink ? "relink" : never ? "post_refused" : "post_later"); } }

const n = (x: unknown) => (x === undefined || x === null || !Number.isFinite(Number(x)) ? null : Number(x)), cut = (s: string, m: number) => { const a = [...s]; return a.length <= m ? s : a.slice(0, m - 1).join("").trimEnd() + "…"; };
async function put(name: string, url: string, headers: Record<string, string>, body: Buffer | null, method = "PUT") { try { return await fetch(url, { method, headers, body: body as unknown as BodyInit, redirect: "manual", signal: AbortSignal.timeout(180_000) }); } catch { throw new PostError(`${name} didn't answer in time.`, false); } }
const host = (url: unknown, ok: RegExp, name: string) => { const u = typeof url === "string" && URL.canParse(url) ? new URL(url) : null; if (!u || u.protocol !== "https:" || !ok.test(u.hostname)) throw new PostError(`${name} sent an upload address I don't trust.`, false); return u.href; };

// ---------------------------------------------------------------- Meta: Facebook Pages and Instagram
const graph = () => `https://graph.facebook.com/${env.metaVersion}`;
export interface Page { id: string; name: string; ig: { id: string; username: string } | null }
interface MetaSecret { access_token: string; pages?: Record<string, string> }
export async function metaPages(token: string): Promise<{ pages: Page[]; tokens: Record<string, string> }> {
  const r = await callExternal("Meta", `${graph()}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=50`, { safeToRepeat: true, headers: { Authorization: `Bearer ${token}` } }), list = (r?.data ?? []) as any[];
  return { pages: list.map((p) => ({ id: String(p.id), name: String(p.name), ig: p.instagram_business_account ? { id: String(p.instagram_business_account.id), username: String(p.instagram_business_account.username ?? "") } : null })), tokens: Object.fromEntries(list.filter((p) => p.access_token).map((p) => [String(p.id), String(p.access_token)])) };
}
export async function metaPage(ctx: Ctx) {
  const c = await readCredential<MetaSecret>(ctx, "meta"); if (!c) throw new PostError("Link Facebook first.", true, true); if (c.expires_at && Date.parse(c.expires_at) < Date.now()) throw new PostError("Facebook needs you to link it again.", true, true);
  const page = (c.meta.pages as Page[] | undefined)?.find((p) => p.id === c.meta.page), token = page && c.secret.pages?.[page.id]; if (!page || !token) throw new PostError("Choose which Facebook page to use.", true, true); return { page, token, user: c.secret.access_token };
}
/** Graph errors: 190 = signed out, 4/17/32/613 = too fast, 1/2 = a hiccup on their side. */
async function meta(path: string, token: string, body?: Record<string, string>): Promise<any> {
  const r = await callExternal("Meta", path.startsWith("https://") ? path : `${graph()}${path}`, { method: body ? "POST" : "GET", safeToRepeat: !body, readErrors: true, timeoutMs: 60_000, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: new URLSearchParams(body) } : {}) }).catch((e) => { throw e instanceof ExternalError ? new PostError(e.message, false) : e; });
  if (r?.error) { const { code, error_user_msg, message, is_transient } = r.error; throw new PostError(code === 190 ? "Facebook needs you to link it again." : `Meta said no: ${cut(String(error_user_msg ?? message), 250)}`, !(is_transient || [1, 2, 4, 17, 32, 613, 9007].includes(code)), code === 190); } return r;
}
const instagram: SocialPort = {
  async step(ctx, p, m, save) {
    const { page, user } = await metaPage(ctx), r = { ...p.remote }; if (!page.ig) throw new PostError("This Facebook page has no Instagram business account linked to it.", true, true);
    if (!r.box) { const c = await meta(`/${page.ig.id}/media`, user, { media_type: "REELS", video_url: m.url, caption: cut(p.body, 2200), share_to_feed: "true" }); r.box = String(c.id); r.asked = false; await save(r); return { state: "wait", after: 30 }; }
    const s = await meta(`/${r.box}?fields=status_code,status`, user);
    if (s.status_code === "IN_PROGRESS") return { state: "wait", after: 45 }; if (["ERROR", "EXPIRED"].includes(s.status_code)) { await save({}); throw new PostError(`Instagram couldn't use the video${s.status ? `: ${cut(String(s.status), 160)}` : ""}.`, false); }
    if (s.status_code === "PUBLISHED") { // it went out, but the answer with its id got lost: find it by its words
      const l = await meta(`/${page.ig.id}/media?fields=id,permalink,caption,timestamp&limit=10`, user), hit = (l.data ?? []).find((x: any) => String(x.caption ?? "").trim() === cut(p.body, 2200).trim() && Date.parse(x.timestamp) > Date.parse(p.scheduled_at) - 3600_000); if (!hit) return { state: "wait", after: 300 }; return { state: "published", id: String(hit.id), url: hit.permalink ?? null };
    }
    if (s.status_code !== "FINISHED") return { state: "wait", after: 60 }; r.asked = true; await save(r);
    const done = await meta(`/${page.ig.id}/media_publish`, user, { creation_id: r.box }); if (!done?.id) return { state: "wait", after: 60 };
    const link = await meta(`/${done.id}?fields=permalink`, user).catch(() => null); return { state: "published", id: String(done.id), url: link?.permalink ?? null };
  },
  async stats(ctx, p) { const { user } = await metaPage(ctx), r = await meta(`/${p.external_id}/insights?metric=views,likes,comments,shares`, user), v = (k: string) => n(r.data?.find((x: any) => x.name === k)?.values?.[0]?.value); return { views: v("views"), likes: v("likes"), comments: v("comments"), shares: v("shares") }; },
};
const facebook: SocialPort = {
  async step(ctx, p, m, save) {
    const { page, token } = await metaPage(ctx), r = { ...p.remote };
    if (!r.video) { const s = await meta(`/${page.id}/video_reels`, token, { upload_phase: "start" }); r.video = String(s.video_id); r.to = host(s.upload_url, /^rupload\.facebook\.com$/, "Facebook"); await save(r); }
    if (!r.sent) { const up = await put("Facebook", r.to, { Authorization: `OAuth ${token}`, file_url: m.url }, null, "POST"), j: any = await up.json().catch(() => null); if (!up.ok || !j?.success) { await save({}); throw new PostError("Facebook couldn't fetch the video.", false); } r.sent = true; await save(r); return { state: "wait", after: 20 }; }
    // Finishing the same upload twice still gives one reel, so this is safe to repeat.
    if (!r.finished) { await meta(`/${page.id}/video_reels`, token, { upload_phase: "finish", video_id: r.video, video_state: "PUBLISHED", description: p.body, ...(p.title ? { title: cut(p.title, 80) } : {}) }); r.finished = true; await save(r); return { state: "wait", after: 40 }; }
    const s = await meta(`/${r.video}?fields=status,permalink_url`, token), st = s.status ?? {}; if (st.video_status === "error" || [st.uploading_phase, st.processing_phase, st.publishing_phase].some((x) => x?.status === "error")) { const why = [st.uploading_phase, st.processing_phase, st.publishing_phase].flatMap((x) => x?.errors ?? (x?.error ? [x.error] : []))[0]?.message; throw new PostError(`Facebook couldn't use the video${why ? `: ${cut(String(why), 160)}` : ""}.`); }
    if (st.publishing_phase?.status !== "complete" && st.publishing_phase?.publish_status !== "published") return { state: "wait", after: 60 };
    return { state: "published", id: r.video, url: s.permalink_url ? new URL(s.permalink_url, "https://www.facebook.com").href : null };
  },
  async stats(ctx, p) { const { token } = await metaPage(ctx), r = await meta(`/${p.external_id}/video_insights?metric=fb_reels_total_plays,post_video_likes_by_reaction_type,post_video_social_actions`, token), v = (k: string) => r.data?.find((x: any) => x.name === k)?.values?.[0]?.value, sum = (o: any) => (o && typeof o === "object" ? Object.values(o).reduce((a: number, b) => a + Number(b), 0) : n(o)), act = v("post_video_social_actions"); return { views: n(v("fb_reels_total_plays")), likes: sum(v("post_video_likes_by_reaction_type")) as number | null, comments: n(act?.COMMENT ?? act?.comment), shares: n(act?.SHARE ?? act?.share) }; },
};

// ---------------------------------------------------------------- shared sign-in for TikTok and Google
interface Tokens { access_token: string; refresh_token: string }
async function fresh(ctx: Ctx, provider: "tiktok" | "youtube", name: string, force = false) {
  const c = await readCredential<Tokens>(ctx, provider); if (!c) throw new PostError(`Link ${name} first.`, true, true); if (!force && c.expires_at && Date.parse(c.expires_at) > Date.now() + 5 * 60_000) return { token: c.secret.access_token, meta: c.meta };
  const r = await (provider === "tiktok" ? tiktokToken({ grant_type: "refresh_token", refresh_token: c.secret.refresh_token }) : googleToken({ grant_type: "refresh_token", refresh_token: c.secret.refresh_token }));
  if (!r?.access_token) throw new PostError(`${name} needs you to link it again.`, true, true);
  await saveCredential(ctx, provider, { access_token: r.access_token, refresh_token: r.refresh_token ?? c.secret.refresh_token }, { account_ref: c.account_ref, expires_at: new Date(Date.now() + Number(r.expires_in ?? 3600) * 1000).toISOString(), meta: c.meta }); return { token: r.access_token as string, meta: c.meta };
}
const back = (p: string) => `${env.appUrl}/api/oauth/${p}/callback`;

// ---------------------------------------------------------------- TikTok
const TT = "https://open.tiktokapis.com/v2";
/** Drafts are sent to the person's TikTok inbox and they press post. TikTok requires a person to agree to every direct post, so this is the official way to automate it. */
export const tiktokScopes = "user.info.basic,video.upload,video.list";
export const tiktokAuthorize = (state: string) => `https://www.tiktok.com/v2/auth/authorize/?${new URLSearchParams({ client_key: env.tiktokKey!, response_type: "code", scope: tiktokScopes, redirect_uri: back("tiktok"), state })}`;
const tiktokToken = (b: Record<string, string>) => callExternal("TikTok", `${TT}/oauth/token/`, { method: "POST", safeToRepeat: false, readErrors: true, body: new URLSearchParams({ client_key: env.tiktokKey!, client_secret: env.tiktokSecret!, ...b }) });
async function tt(ctx: Ctx, path: string, body: unknown, again = true): Promise<any> {
  const { token } = await fresh(ctx, "tiktok", "TikTok"), r = await callExternal("TikTok", `${TT}${path}`, { method: "POST", safeToRepeat: false, readErrors: true, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify(body) }).catch((e) => { throw e instanceof ExternalError ? new PostError(e.message, false) : e; }), code = r?.error?.code;
  if (code === "access_token_invalid" && again) { await fresh(ctx, "tiktok", "TikTok", true); return tt(ctx, path, body, false); }
  if (code && code !== "ok") throw code === "spam_risk_too_many_pending_share" ? new PostError("You have 5 drafts waiting in TikTok. Post or delete some there first.", false) : code === "rate_limit_exceeded" ? new PostError("TikTok asked me to slow down.", false) : code === "scope_not_authorized" ? new PostError("TikTok needs you to link it again and allow uploads.", true, true) : new PostError(`TikTok said no: ${cut(String(r.error.message || code), 200)}`); return r.data;
}
const FAILS: Record<string, [string, boolean]> = { internal: ["TikTok had a problem on its side.", false], file_format_check_failed: ["TikTok can't read this video file.", true], duration_check_failed: ["TikTok says the video is too long or too short.", true], frame_rate_check_failed: ["TikTok can't use this video's frame rate.", true], picture_size_check_failed: ["TikTok can't use this picture size.", true], auth_removed: ["TikTok needs you to link it again.", true], publish_cancelled: ["The draft was cancelled in TikTok.", true] };
const tiktok: SocialPort = {
  async step(ctx, p, m, save) {
    const r = { ...p.remote };
    if (!r.id) {
      const bytes = await m.bytes(), size = bytes.length; if (size > 64_000_000) throw new PostError("The video file is too big for TikTok."); const d = await tt(ctx, "/post/publish/inbox/video/init/", { source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: size, total_chunk_count: 1 } });
      const to = host(d.upload_url, /(^|\.)tiktokapis\.com$/, "TikTok"); r.id = String(d.publish_id); await save(r);
      const up = await put("TikTok", to, { "Content-Type": "video/mp4", "Content-Length": String(size), "Content-Range": `bytes 0-${size - 1}/${size}` }, bytes); if (!up.ok) { await save({}); throw new PostError("The video didn't reach TikTok.", false); } r.sent = true; await save(r); return { state: "wait", after: 30 };
    }
    const s = await tt(ctx, "/post/publish/status/fetch/", { publish_id: r.id });
    if (s.status === "FAILED") { const [why, never] = FAILS[s.fail_reason] ?? [`TikTok refused it (${s.fail_reason}).`, true]; if (!never) await save({}); throw new PostError(why, never, s.fail_reason === "auth_removed"); }
    if (s.status === "SEND_TO_USER_INBOX") return { state: "inbox" };
    if (s.status === "PUBLISH_COMPLETE") { const id = s.publicaly_available_post_id?.[0]; if (!id) return { state: "private", id: `draft:${r.id}`, url: null }; const v = await tt(ctx, "/video/query/?fields=id,share_url", { filters: { video_ids: [String(id)] } }).catch(() => null); return { state: "published", id: String(id), url: v?.videos?.[0]?.share_url ?? null }; }
    if (!r.sent && Date.now() - Date.parse(p.updated_at) > 3600_000) { await save({}); throw new PostError("The video didn't reach TikTok.", false); } return { state: "wait", after: 45 };
  },
  async stats(ctx, p) { if (p.external_id!.startsWith("draft:")) return null; const v = (await tt(ctx, "/video/query/?fields=id,view_count,like_count,comment_count,share_count", { filters: { video_ids: [p.external_id] } }))?.videos?.[0]; return v ? { views: n(v.view_count), likes: n(v.like_count), comments: n(v.comment_count), shares: n(v.share_count) } : null; },
};
export async function connectTiktok(ctx: Ctx, code: string) {
  const t = await tiktokToken({ grant_type: "authorization_code", code, redirect_uri: back("tiktok") }); if (!t?.access_token) throw new AppError(`TikTok didn't accept the sign-in${t?.error_description ? `: ${t.error_description}` : ""}.`, 502); if (!String(t.scope).includes("video.upload")) throw new AppError("TikTok didn't allow uploads. Link it again and leave every switch on.", 409);
  const u = await callExternal("TikTok", `${TT}/user/info/?fields=open_id,display_name`, { safeToRepeat: true, headers: { Authorization: `Bearer ${t.access_token}` } }).catch(() => null);
  await saveCredential(ctx, "tiktok", { access_token: t.access_token, refresh_token: t.refresh_token }, { account_ref: String(t.open_id), expires_at: new Date(Date.now() + Number(t.expires_in) * 1000).toISOString(), meta: { name: u?.data?.user?.display_name ?? "TikTok" } });
}

// ---------------------------------------------------------------- YouTube
export const googleAuthorize = (state: string) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: env.googleId!, redirect_uri: back("youtube"), response_type: "code", scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly", access_type: "offline", prompt: "consent", state })}`;
const googleToken = (b: Record<string, string>) => callExternal("Google", "https://oauth2.googleapis.com/token", { method: "POST", safeToRepeat: false, readErrors: true, body: new URLSearchParams({ client_id: env.googleId!, client_secret: env.googleSecret!, ...b }) });
async function yt(ctx: Ctx, path: string) { const { token } = await fresh(ctx, "youtube", "YouTube"), r = await callExternal("YouTube", `https://www.googleapis.com/youtube/v3${path}`, { safeToRepeat: true, readErrors: true, headers: { Authorization: `Bearer ${token}` } }).catch((e) => { throw e instanceof ExternalError ? new PostError(e.message, false) : e; }); if (r?.error) throw new PostError(r.error.code === 401 ? "YouTube needs you to link it again." : `YouTube said no: ${cut(String(r.error.message).replace(/<[^>]+>/g, ""), 200)}`, r.error.errors?.[0]?.reason !== "quotaExceeded", r.error.code === 401); return r; }
const plain = (s: string) => s.replace(/[<>]/g, "");
const youtube: SocialPort = {
  async step(ctx, p, m, save) {
    const r = { ...p.remote };
    if (!r.id) {
      const { token } = await fresh(ctx, "youtube", "YouTube"), bytes = await m.bytes(), size = bytes.length;
      if (!r.to) {
        const s = await put("YouTube", "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(size), "X-Upload-Content-Type": "video/mp4" }, Buffer.from(JSON.stringify({ snippet: { title: cut(plain(p.title || p.body.split("\n")[0] || "New video"), 100), description: cut(plain(p.body), 4500), categoryId: "22" }, status: { privacyStatus: "public", selfDeclaredMadeForKids: false, containsSyntheticMedia: !!r.ai } })), "POST");
        if (!s.ok) { const j: any = await s.json().catch(() => null), why = j?.error?.errors?.[0]?.reason; throw new PostError(s.status === 401 ? "YouTube needs you to link it again." : why === "youtubeSignupRequired" ? "This Google account has no YouTube channel yet. Make one first." : `YouTube said no: ${cut(String(j?.error?.message ?? s.status), 200)}`, !(s.status >= 500 || ["quotaExceeded", "uploadLimitExceeded", "rateLimitExceeded"].includes(why)), s.status === 401); }
        r.to = host(s.headers.get("location"), /(^|\.)googleapis\.com$/, "YouTube"); await save(r);
      } else { // an earlier try may have got through: ask before sending again
        const q = await put("YouTube", r.to, { "Content-Range": `bytes */${size}`, "Content-Length": "0" }, null), j: any = await q.json().catch(() => null); if (q.ok && j?.id) { r.id = j.id; await save(r); return { state: "wait", after: 20 }; } if (q.status === 404 || q.status === 410) { await save({ ai: r.ai }); throw new PostError("The upload to YouTube ran out of time.", false); }
        const got = Number(q.headers.get("range")?.match(/-(\d+)$/)?.[1] ?? -1) + 1; if (q.status === 308 && got > 0 && got < size) { const rest = await put("YouTube", r.to, { "Content-Range": `bytes ${got}-${size - 1}/${size}`, "Content-Type": "video/mp4" }, bytes.subarray(got)), b: any = await rest.json().catch(() => null); if (!rest.ok || !b?.id) throw new PostError("The upload to YouTube stopped halfway.", false); r.id = b.id; await save(r); return { state: "wait", after: 30 }; }
      }
      const up = await put("YouTube", r.to, { "Content-Type": "video/mp4", "Content-Length": String(size) }, bytes), j: any = await up.json().catch(() => null); if (!up.ok || !j?.id) throw new PostError("The upload to YouTube stopped halfway.", false); r.id = String(j.id); await save(r); return { state: "wait", after: 30 };
    }
    const v = (await yt(ctx, `/videos?part=status&id=${encodeURIComponent(r.id)}`)).items?.[0]; if (!v) throw new PostError("YouTube removed this video."); const s = v.status, url = `https://www.youtube.com/shorts/${r.id}`;
    if (s.uploadStatus === "rejected" || s.uploadStatus === "failed") throw new PostError(`YouTube refused the video (${s.rejectionReason ?? s.failureReason ?? "no reason given"}).`); if (s.uploadStatus !== "processed") return { state: "wait", after: 60 }; return { state: s.privacyStatus === "public" ? "published" : "private", id: r.id, url };
  },
  async stats(ctx, p) { const s = (await yt(ctx, `/videos?part=statistics&id=${encodeURIComponent(p.external_id!)}`)).items?.[0]?.statistics; return s ? { views: n(s.viewCount), likes: n(s.likeCount), comments: n(s.commentCount), shares: null } : null; },
};
export async function connectYoutube(ctx: Ctx, code: string) {
  const t = await googleToken({ grant_type: "authorization_code", code, redirect_uri: back("youtube") }); if (!t?.access_token || !t.refresh_token) throw new AppError("Google didn't accept the sign-in. Try again.", 502); if (!String(t.scope).includes("youtube.upload")) throw new AppError("Google didn't allow uploads. Link it again and tick every box.", 409);
  const c = (await callExternal("YouTube", "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { safeToRepeat: true, headers: { Authorization: `Bearer ${t.access_token}` } }))?.items?.[0]; if (!c) throw new AppError("This Google account has no YouTube channel yet. Make one on YouTube first.", 409);
  await saveCredential(ctx, "youtube", { access_token: t.access_token, refresh_token: t.refresh_token }, { account_ref: c.id, expires_at: new Date(Date.now() + Number(t.expires_in) * 1000).toISOString(), meta: { name: c.snippet?.title ?? "YouTube" } });
}

export const ports: Record<SocialId, SocialPort> = { tiktok, instagram, facebook, youtube };
export const socialReady: Record<SocialId, () => boolean> = { tiktok: tiktokConfigured, instagram: metaConfigured, facebook: metaConfigured, youtube: youtubeConfigured };
export interface Linked { id: SocialId; name: string | null; linked: boolean; /** The app's own keys for this platform are on the server. */ ready: boolean; problem: string | null }
/** Which accounts are really linked, read from the saved sign-ins. */
export async function accounts(ctx: Ctx): Promise<Linked[]> {
  const creds = await ctx.sys.list("integration_credentials"), of = (p: string) => creds.find((c) => c.provider === p), m = of("meta"), page = (m?.meta.pages as Page[] | undefined)?.find((p) => p.id === m?.meta.page), dead = !!m?.expires_at && Date.parse(m.expires_at) < Date.now(), t = of("tiktok"), y = of("youtube");
  return [{ id: "tiktok", name: t?.meta.name ?? null, linked: !!t, ready: tiktokConfigured(), problem: t?.meta.broken ?? null }, { id: "instagram", name: page?.ig ? `@${page.ig.username}` : null, linked: !!page?.ig && !dead, ready: metaConfigured(), problem: dead ? "Link it again" : m && page && !page.ig ? "This page has no Instagram business account" : m?.meta.broken ?? null }, { id: "facebook", name: page?.name ?? null, linked: !!page && !dead, ready: metaConfigured(), problem: dead ? "Link it again" : m && !page ? "Choose a page" : m?.meta.broken ?? null }, { id: "youtube", name: y?.meta.name ?? null, linked: !!y, ready: youtubeConfigured(), problem: y?.meta.broken ?? null }];
}
export const providerOf = (p: SocialId) => (p === "instagram" || p === "facebook" ? "meta" : p);
