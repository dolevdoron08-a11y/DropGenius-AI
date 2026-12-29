import { economics } from "../economics";
import type { Campaign, MarketingSettings, PaidAd, Product } from "../types";
/** The rules for paid ads, kept apart from everything else so they can be read and tested on their own. */
const r2 = (n: number) => Math.round(n * 100) / 100;
/** What one sale leaves before ads. An ad has to bring in a sale for less than this. */
export const roomPerSale = (p: Product | null) => (p && Number(p.price) > 0 && Number(p.unit_cost) > 0 ? Math.max(0, economics(p).beforeAds) : null);
/** Stop a whole ad once this much is spent without a single sale. The owner's own number wins. Without one: twice what a sale leaves, and never the ad's whole budget. */
export const stopAfter = (s: Pick<MarketingSettings, "ad_stop" | "ad_max">, p: Product | null) => { const room = roomPerSale(p); return r2(Math.min(Number(s.ad_max), Number(s.ad_stop) || Math.min(Number(s.ad_max) * 0.75, room ? Math.max(5, room * 2) : Infinity))); };
export type Verdict = { stop: string | null; off: { video_id: string; why: string }[]; good: boolean };
export function judge(c: Pick<Campaign, "ads">, s: Pick<MarketingSettings, "ad_stop" | "ad_max">, p: Product | null): Verdict {
  const on = c.ads.filter((a) => a.state === "on"), spend = c.ads.reduce((a, x) => a + x.spend, 0), sales = c.ads.reduce((a, x) => a + x.sales, 0), room = roomPerSale(p), limit = stopAfter(s, p), out: Verdict = { stop: null, off: [], good: false };
  if (!sales && spend >= limit) return { ...out, stop: `Spent ${r2(spend).toFixed(2)} and sold nothing` };
  if (sales && room !== null && spend / sales > room * 1.15 && spend >= Math.max(limit, room * 2)) return { ...out, stop: `Each sale cost ${r2(spend / sales).toFixed(2)}, but you only keep ${room.toFixed(2)}` };
  // Compare versions only once each has been shown enough to say something, and always leave one running.
  const rate = (a: PaidAd) => a.clicks / Math.max(1, a.impressions), best = Math.max(0, ...on.filter((a) => a.impressions >= 1000).map(rate)); let left = on.length;
  for (const a of [...on].sort((x, y) => rate(x) - rate(y))) { if (left <= 1) break; if (a.sales) continue; if (a.impressions >= 1500 && rate(a) < best * 0.5) { out.off.push({ video_id: a.video_id, why: "Far fewer people clicked this one" }); left--; } else if (a.spend >= limit * 0.7 && sales > 0) { out.off.push({ video_id: a.video_id, why: "It cost money, and another version is selling" }); left--; } }
  out.good = sales >= 2 && room !== null && spend / sales < room * 0.8; return out;
}
/** Money that may already be promised to ads this month: full caps until a final cost is known. The database works this out again, locked, before anything starts. */
export const promised = (l: Pick<Campaign, "auto" | "reserved_at" | "settled" | "spend" | "cap">[], month = new Date().toISOString().slice(0, 7)) => r2(l.filter((c) => c.auto && c.reserved_at && (!c.settled || c.reserved_at >= month)).reduce((a, c) => a + (c.settled ? Number(c.spend) : Math.max(Number(c.cap), Number(c.spend))), 0));
