import "server-only";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AppError } from "../errors";
import { period } from "../plans";
import type { Table } from "../types";
import { DEMO_TABLES, type Db } from "./types";
import { sampleData, DEMO_WS, DEMO_USER } from "./seed";

/**
 * Demo storage: one private workspace per browser, kept in memory and mirrored to .data/demo
 * so it survives a restart on a normal machine. It never talks to an outside service.
 */
type State = Record<string, any[]>;
const g = globalThis as unknown as { __demo?: Map<string, State>; __hits?: Map<string, { t: number; n: number }> };
const states = (g.__demo ??= new Map());
const hits = (g.__hits ??= new Map());
const dir = path.join(/* turbopackIgnore: true */ process.cwd(), ".data", "demo");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const defaults: Partial<Record<Table, Record<string, any>>> = {
  products: { niche: null, market: null, description: null, page: null, seo_title: null, seo_description: null, tags: [], image_urls: [], video_urls: [], selling: null, price: 0, unit_cost: 0, shipping_cost: 0, fee_percent: 2.9, fee_fixed: 0.3, ad_cost: 0, ship_days_min: null, ship_days_max: null, supplier_id: null, competitors: [], evidence: {}, source: "manual", status: "draft", external_id: null, external_url: null, published_at: null, inventory_qty: null, reorder_point: 10, variants: [], synced: null, external_updated_at: null },
  stores: { platform: "shopify", status: "connected", scopes: null, last_synced_at: null, shop_id: null, url: null, plan_name: null, currency: null, error: null, checked_at: null, products_synced_at: null, full_check_at: null, hooks: 0, sync: {} },
  suppliers: { platform: "manual", url: null, country: null, contact_email: null, notes: null },
  supplier_quotes: { shipping_cost: 0, shipping_known: true, days_min: null, days_max: null, moq: 1, source: "manual", external_ref: null, label: null },
  orders: { store_id: null, external_id: null, customer_name: null, customer_email: null, shipping_country: null, product_id: null, supplier_id: null, line_items: [], quantity: 1, total: 0, refunded_total: 0, cost_total: null, currency: "USD", status: "new", tracking_number: null, carrier: null, supplier_order_ref: null, exception: null, source: "manual", autopilot: null, hold_code: null, allowed: [], next_run_at: null, run_lock: null, tries: 0, fulfillment_id: null, shipped_at: null, delivered_at: null, delay_told_at: null, ad_code: null },
  autopilot_settings: { enabled: false, enabled_by: null, enabled_at: null, mode: "test", max_order: 50, max_day: 200, max_month: 2000, min_profit: 1, usd_rate: null, usd_rate_auto: true, usd_rate_at: null, max_days: 20, max_units: 5, use_backups: true, sync_stock: true, raise_prices: false, tell_customers: true, answer_customers: true, refund_max: 0, time_zone: "UTC", report_hour: 18, last_tick_at: null, last_store_check_at: null, last_catalog_at: null },
  manager_settings: { enabled: false, enabled_by: null, enabled_at: null, kinds: [], products_target: 5, per_week: 3, max_price: 40, min_profit: 5, max_days: 15, swap_days: 30, ask_first: false, orders: "test", marketing: true, orders_started: null, marketing_started: null, queue: [], pages: {}, waiting: null, last_tick_at: null, last_find_at: null, last_review_at: null },
  manager_items: { why: null, reason: null, product_id: null, vid: null, label: null, approval_id: null, live_at: null, tries: 0, next_run_at: null },
  supplier_links: { store_variant_id: null, provider: "cj", position: 0, unit_cost: null, stock: null, checked_at: null },
  supplier_orders: { provider: "cj", attempt: 1, status: "claimed", test: false, items: [], shipping_method: null, from_country: null, quoted: 0, amount: null, reserved_at: null, paid_at: null, external_id: null, shipment_id: null, pay_id: null, tracking_number: null, tracking_url: null, carrier: null, error: null },
  chat_messages: { text: "", steps: [], cards: [], notes: "", engine: "claude", model: null, cost_usd: 0 },
  alerts: { order_id: null, product_id: null, detail: {}, resolved_at: null },
  support_messages: { order_id: null },
  campaigns: { product_id: null, platform: "meta", objective: "OUTCOME_SALES", daily_budget: 0, days: 7, audience: null, copy: {}, status: "draft", external_id: null, spend: 0, impressions: 0, clicks: 0, conversions: 0, revenue: 0, metrics_synced_at: null, auto: false, cap: null, reserved_at: null, starts_at: null, ends_at: null, settled: false, remote: {}, videos: [], ads: [], reason: null, error: null, tries: 0, next_run_at: null, run_lock: null },
  marketing_settings: { enabled: false, enabled_by: null, enabled_at: null, ask_first: true, posts_per_week: 3, post_hour: 18, time_zone: "UTC", use_clips: true, max_videos_month: 12, music: true, clip_usd: 0.5, clip_month_usd: 10, clips_per_video: 3, paid_enabled: false, paid_by: null, paid_at: null, ad_max: 20, ad_month: 60, ad_days: 4, ad_stop: null, countries: ["US"], last_tick_at: null, last_stats_at: null, last_plan_at: null },
  ad_videos: { provider: "demo", format: "9:16", platform: null, wish: null, cost_usd: 0, status: "queued", clips: [], url: null, clean_url: null, poster_url: null, seconds: null, made_with: {}, origin: "person", approved_at: null, error: null, tries: 0, next_run_at: null, run_lock: null },
  social_posts: { account: null, title: null, body: "", status: "scheduled", remote: {}, external_id: null, external_url: null, confirmed_at: null, views: null, likes: null, comments: null, shares: null, stats_at: null, error: null, tries: 0, next_run_at: null, run_lock: null },
  track_links: { clicks: 0 },
  ai_tasks: { reply: null, provider: "demo", steps: [], context: {}, status: "planned", version: 0, locked_until: null },
  generated_assets: { product_id: null, task_id: null, content: {}, channel: null, scheduled_for: null, provider: "demo", model: null, external_job_id: null, external_status: null, output_url: null },
  approvals: { task_id: null, entity_table: null, entity_id: null, amount: null, currency: null, status: "pending", requested_by: null, requested_via: "user", decided_by: null, decided_at: null, decision_note: null, executed_at: null, result: null, error: null },
  activity_logs: { actor_id: null, actor_type: "user", entity_table: null, entity_id: null, metadata: {} },
};

function fresh(): State {
  const now = new Date().toISOString();
  return {
    workspaces: [{ id: DEMO_WS, name: "Demo workspace", owner_id: DEMO_USER, currency: "USD", target_market: "United States", emergency_stop: false, emergency_reason: null, emergency_at: null, guide: {}, created_at: now }],
    subscriptions: [{ id: randomUUID(), workspace_id: DEMO_WS, plan: "free", status: "active", stripe_customer_id: null, stripe_subscription_id: null, current_period_end: null, created_at: now }],
    usage_counters: [], integration_credentials: [],
  };
}
function load(sid: string): State {
  if (!UUID.test(sid)) throw new AppError("Demo session is missing. Reload the page.", 401, "no_session");
  let s = states.get(sid);
  if (!s) {
    try { s = JSON.parse(readFileSync(path.join(dir, `${sid}.json`), "utf8")) as State; } catch { s = fresh(); }
    if (states.size >= 300) states.delete(states.keys().next().value!);
    states.set(sid, s!);
  }
  return s!;
}
function save(sid: string) {
  try { mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify(states.get(sid))); } catch { /* read-only host: memory only */ }
}

export function memoryRateLimit(key: string, limit: number, windowSeconds: number) {
  const now = Date.now(), h = hits.get(key);
  if (!h || now - h.t > windowSeconds * 1000) { if (hits.size > 5000) hits.clear(); hits.set(key, { t: now, n: 1 }); return limit >= 1; }
  return ++h.n <= limit;
}

const matches = (row: any, where: Record<string, any>) => Object.entries(where).every(([k, v]) => Array.isArray(v) ? v.includes(row[k] ?? null) : (row[k] ?? null) === v);

export function demoDb(sid: string): Db & { reset(): void; loadSample(): void } {
  const s = load(sid);
  const rows = (t: Table) => (s[t] ??= []);
  const copy = <T,>(x: T): T => structuredClone(x);
  return {
    async list(table, q = {}) {
      let r = rows(table).filter((x) => matches(x, q.eq ?? {}) && matches(x, q.in ?? {}) && Object.entries(q.gte ?? {}).every(([k, v]) => x[k] >= v));
      const o = q.order ?? "created_at", dir = q.desc === false ? 1 : -1;
      r = [...r].sort((a, b) => (a[o] < b[o] ? -dir : a[o] > b[o] ? dir : 0));
      return copy(r.slice(0, q.limit ?? 500));
    },
    async get(table, id) { return copy(rows(table).find((x) => x.id === id) ?? null); },
    async insert(table, row: any) {
      if (table === "approvals" && rows(table).some((x) => x.idempotency_key === row.idempotency_key || (x.entity_id && x.entity_id === row.entity_id && x.action_type === row.action_type && ["pending", "approved", "executing"].includes(x.status))))
        throw new AppError("That already exists or is already in progress.", 409, "duplicate");
      // The same uniqueness rules Postgres enforces.
      const live = (x: any) => !["failed", "cancelled"].includes(x.status), clash = (f: (x: any) => boolean) => rows(table).some(f);
      if ((table === "supplier_orders" && clash((x) => x.request_key === row.request_key || (x.order_id === row.order_id && live(x)))) || (table === "alerts" && clash((x) => x.key === row.key && !x.resolved_at)) || (table === "daily_reports" && clash((x) => x.day === row.day)) || (table === "marketing_reports" && clash((x) => x.week === row.week)) || (table === "social_posts" && clash((x) => x.video_id === row.video_id && x.platform === row.platform && live(x))) || (table === "track_links" && clash((x) => x.code === row.code)) || (table === "products" && row.external_id && !row.is_demo && clash((x) => x.external_id === row.external_id)) || (table === "orders" && row.external_id && clash((x) => x.external_id === row.external_id)) || (table === "marketing_settings" && rows(table).length) || (table === "autopilot_settings" && rows(table).length))
        throw new AppError("That already exists or is already in progress.", 409, "duplicate");
      const now = new Date().toISOString();
      const r = { ...copy(defaults[table] ?? {}), id: randomUUID(), workspace_id: DEMO_WS, is_demo: true, created_at: now, updated_at: now, ...(table === "orders" ? { placed_at: now } : {}), ...copy(row) };
      for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k];
      rows(table).push(r); save(sid); return copy(r);
    },
    async update(table, id, patch, where = {}) {
      const r = rows(table).find((x) => x.id === id);
      if (!r || !matches(r, where)) return null;
      const t = new Date().toISOString(); Object.assign(r, copy(patch), { updated_at: t > r.updated_at || !r.updated_at ? t : new Date(Date.parse(r.updated_at) + 1).toISOString() }); save(sid); return copy(r);
    },
    async remove(table, id) { s[table] = rows(table).filter((x) => x.id !== id); if (table === "chats") s.chat_messages = rows("chat_messages").filter((x) => x.chat_id !== id); if (table === "products") s.supplier_quotes = rows("supplier_quotes").filter((x) => x.product_id !== id); save(sid); },
    async removeDemo() { for (const t of DEMO_TABLES) s[t] = []; save(sid); },
    async consumeUsage(metric, amount, limit) {
      const p = period(); let c = rows("usage_counters").find((x) => x.period === p && x.metric === metric);
      if (!c) rows("usage_counters").push((c = { workspace_id: DEMO_WS, period: p, metric, used: 0 }));
      if (amount > 0 && c.used + amount > limit) return false;
      c.used = Math.max(0, c.used + amount); save(sid); return true;
    },
    async reserveSpend(id, amount, allowed) {
      const cfg = rows("autopilot_settings")[0], so = rows("supplier_orders").find((x) => x.id === id), today = new Date().toISOString().slice(0, 10);
      if (!cfg?.enabled) return "off"; if (rows("workspaces")[0].emergency_stop) return "stopped";
      if (!so || so.status !== "created" || !so.pay_id || !(amount > 0)) return "busy";
      if (!allowed) {
        const sum = (from: string) => rows("supplier_orders").filter((x) => x.test === so.test && x.reserved_at && x.reserved_at >= from).reduce((a, x) => a + Number(x.amount), 0);
        if (amount > Number(cfg.max_order)) return "over_order"; if (sum(today) + amount > Number(cfg.max_day)) return "over_day"; if (sum(today.slice(0, 7)) + amount > Number(cfg.max_month)) return "over_month";
      }
      Object.assign(so, { status: "paying", amount, reserved_at: new Date().toISOString() }); save(sid); return "ok";
    },
    async reserveAds(id) {
      const cfg = rows("marketing_settings")[0], c = rows("campaigns").find((x) => x.id === id), month = new Date().toISOString().slice(0, 7);
      if (!cfg?.enabled || !cfg.paid_enabled) return "off"; if (rows("workspaces")[0].emergency_stop) return "stopped"; if (!c?.auto || c.status !== "queued" || !(Number(c.cap) > 0)) return "busy"; if (Number(c.cap) > Number(cfg.ad_max)) return "over_one";
      const used = rows("campaigns").filter((x) => x.auto && x.reserved_at && (!x.settled || x.reserved_at >= month)).reduce((a, x) => a + (x.settled ? Number(x.spend) : Math.max(Number(x.cap), Number(x.spend))), 0);
      if (used + Number(c.cap) > Number(cfg.ad_month)) return "over_month"; Object.assign(c, { status: "building", reserved_at: new Date().toISOString() }); save(sid); return "ok";
    },
    async rateLimit(key, limit, w) { return memoryRateLimit(`${sid}:${key}`, limit, w); },
    reset() { states.set(sid, fresh()); save(sid); },
    loadSample() { Object.assign(s, sampleData()); save(sid); },
  };
}
