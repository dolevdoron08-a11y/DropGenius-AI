export type Source = "manual" | "demo" | "ai_estimate" | "supplier_api" | "shopify";
export type Role = "owner" | "admin" | "member";
export type Plan = "free" | "growth" | "scale";
interface Base { id: string; workspace_id: string; is_demo: boolean; created_at: string }

import type { Format, Look } from "./marketing/looks";
/** Who wrote something. "demo" is a fixed template, only used in this project's own tests. */
export type Writer = "claude" | "gemini" | "demo";
export interface Workspace { id: string; name: string; owner_id: string; currency: string; target_market: string; emergency_stop: boolean; emergency_reason: string | null; emergency_at: string | null; guide: { product_id?: string; money_ok?: string; launched?: string }; created_at: string; /** The first store of the account, which holds the plan. Null for that store itself. */ billing_workspace_id?: string | null }
export interface Store extends Base { platform: string; name: string; domain: string; status: "connected" | "disconnected" | "error"; scopes: string | null; last_synced_at: string | null; shop_id: string | null; url: string | null; plan_name: string | null; currency: string | null; error: string | null; checked_at: string | null; products_synced_at: string | null; full_check_at: string | null; hooks: number; sync: StoreSync }
/** Where the first copy is, so it can go on after a break. */
export interface StoreSync { phase?: "products" | "orders" | "done"; cursor?: string | null; since?: string | null; started?: string; products?: number; orders?: number; skipped?: number }
export interface StoreVariant { id: string; title: string; price: number; sku: string | null; item: string; tracked: boolean; qty: number | null }
/** What Shopify had the last time both sides agreed. Comparing with it shows which side changed. */
export interface Snapshot { title: string; html: string; tags: string[]; seo_title: string | null; seo_description: string | null; price: number; status: string; images: string[] }
export interface Supplier extends Base { name: string; platform: string; url: string | null; country: string | null; contact_email: string | null; notes: string | null }
export interface Competitor { name: string; url: string; price: number; note?: string; source: "manual" | "ai_estimate" }
export interface ProductPage { headline: string; description: string; benefits: string[]; faq: { q: string; a: string }[]; provider: Writer; /** Which writing rules it was made with. */ v?: number }
export interface Product extends Base {
  title: string; niche: string | null; market: string | null; description: string | null; page: ProductPage | null;
  seo_title: string | null; seo_description: string | null; tags: string[]; image_urls: string[]; video_urls: string[]; selling: Selling | null;
  price: number; unit_cost: number; shipping_cost: number; fee_percent: number; fee_fixed: number; ad_cost: number;
  ship_days_min: number | null; ship_days_max: number | null; supplier_id: string | null; competitors: Competitor[];
  evidence: { note?: string; /** The seller's own description, as plain text. */ about?: string; sources?: { url: string; title: string }[]; competition?: string; points?: string[]; risks?: string[] };
  source: Source; status: "draft" | "ready" | "published" | "simulated" | "archived";
  external_id: string | null; external_url: string | null; published_at: string | null;
  inventory_qty: number | null; reorder_point: number; updated_at: string; variants: StoreVariant[]; synced: Snapshot | null; external_updated_at: string | null;
}
export interface Quote extends Base { product_id: string; supplier_id: string; unit_cost: number; shipping_cost: number; shipping_known: boolean; days_min: number | null; days_max: number | null; moq: number; source: string; external_ref: string | null; /** Set on a similar item from another seller: a person has to choose it. */ label: string | null }
export type OrderStatus = "new" | "supplier_approved" | "supplier_ordered" | "shipped" | "delivered" | "cancelled" | "refunded";
export interface LineItem { title: string; quantity: number; unit_price: number; product_id?: string | null }
export type Autopilot = "queued" | "watching" | "held" | "manual" | "done";
export interface Order extends Base {
  store_id: string | null; external_id: string | null; order_number: string; customer_name: string | null; customer_email: string | null;
  shipping_country: string | null; product_id: string | null; supplier_id: string | null; line_items: LineItem[]; quantity: number;
  total: number; refunded_total: number; cost_total: number | null; currency: string; status: OrderStatus; tracking_number: string | null;
  carrier: string | null; supplier_order_ref: string | null; exception: string | null; source: string; placed_at: string; updated_at: string;
  autopilot: Autopilot | null; hold_code: string | null; allowed: string[]; next_run_at: string | null; run_lock: string | null; tries: number;
  fulfillment_id: string | null; shipped_at: string | null; delivered_at: string | null; delay_told_at: string | null; /** The link code of the post or ad this sale came from, read from the store's own order. */ ad_code: string | null;
}
export interface CampaignCopy { headline?: string; primary_text?: string; description?: string; cta?: string; variant?: number; provider?: Writer }
export interface Campaign extends Base {
  product_id: string | null; name: string; platform: string; objective: string; daily_budget: number; days: number; audience: string | null; copy: CampaignCopy;
  status: "draft" | "created_paused" | "simulated" | "ended" | "queued" | "building" | "running" | "stopped"; external_id: string | null; spend: number; impressions: number; clicks: number; conversions: number; revenue: number;
  metrics_synced_at: string | null; updated_at: string;
  /** Made and looked after by Autopilot Marketing. */ auto: boolean; /** The most it can ever cost. */ cap: number | null; reserved_at: string | null; starts_at: string | null; ends_at: string | null; /** Its final cost is known. */ settled: boolean;
  remote: Record<string, any>; videos: string[]; ads: PaidAd[]; reason: string | null; error: string | null; tries: number; next_run_at: string | null; run_lock: string | null;
}
export interface PaidAd { video_id: string; code: string; external_id: string | null; state: "on" | "off"; why?: string; review?: string; spend: number; impressions: number; clicks: number; sales: number; revenue: number }
export interface Selling { summary: string; points: { point: string; why: string }[]; buyers: string; worries: string[]; plan: string; sources: { url: string; title: string }[]; provider: Writer; at: string }
export type SocialId = "tiktok" | "instagram" | "facebook" | "youtube";
export interface Scene { say: string; /** Big words on screen. */ show: string; photo: number; /** What should move, when an AI clip is made for this scene. */ motion: string; clip: boolean; /** How the scene is drawn. Older ads have none, and get the style's own order. */ look?: Look; /** Up to three short lines, for a list or a before and after. */ points?: string[] }
export interface AdPlan { concept: string; hook_kind: string; hook: string; scenes: Scene[]; headline: string; cta: string; words: Record<SocialId, { title: string; text: string; hashtags: string[] }>; note?: string; /** The owner allowed paid AI scenes for this one. */ ai?: boolean }
export interface Clip { scene: number; state: "wanted" | "starting" | "making" | "ready" | "failed"; job?: string; url?: string; error?: string }
export interface MarketingSettings extends Base { enabled: boolean; enabled_by: string | null; enabled_at: string | null; ask_first: boolean; posts_per_week: number; post_hour: number; time_zone: string; use_clips: boolean; max_videos_month: number; music: boolean; /** What one AI scene costs, about. */ clip_usd: number; /** The most to spend on AI scenes in a month. */ clip_month_usd: number; clips_per_video: number; paid_enabled: boolean; paid_by: string | null; paid_at: string | null; ad_max: number; ad_month: number; ad_days: number; ad_stop: number | null; countries: string[]; last_tick_at: string | null; last_stats_at: string | null; last_plan_at: string | null; updated_at: string }
export interface AdVideo extends Base { product_id: string; style: string; hook: string; plan: AdPlan; provider: Writer; format: Format; platform: SocialId | null; wish: string | null; /** What was spent on AI scenes, about. */ cost_usd: number; status: "queued" | "clips" | "render" | "ready" | "failed"; clips: Clip[]; url: string | null; /** The same ad without promotional words on it, for TikTok. */ clean_url: string | null; poster_url: string | null; seconds: number | null; made_with: { voice?: string; music?: string; clips?: number; preview?: boolean }; origin: "person" | "autopilot"; approved_at: string | null; error: string | null; tries: number; next_run_at: string | null; run_lock: string | null; updated_at: string }
export type PostStatus = "scheduled" | "sending" | "inbox" | "published" | "private" | "practice" | "failed" | "cancelled";
/** An ordinary post. It never costs money: paid ads are campaigns. */
export interface SocialPost extends Base { video_id: string; product_id: string; platform: SocialId; account: string | null; title: string | null; body: string; code: string; status: PostStatus; scheduled_at: string; remote: Record<string, any>; external_id: string | null; external_url: string | null; confirmed_at: string | null; views: number | null; likes: number | null; comments: number | null; shares: number | null; stats_at: string | null; error: string | null; tries: number; next_run_at: string | null; run_lock: string | null; updated_at: string }
export interface TrackLink extends Base { code: string; kind: "post" | "profile" | "ad"; platform: string; url: string; clicks: number }
export interface MarketingReport extends Base { week: string; facts: MarketingFacts }
export interface MarketingFacts { made: number; posted: number; views: number; clicks: number; sales: number; revenue: number; ad_spend: number; ad_sales: number; ad_revenue: number; currency: string; best: string | null; learned: string[] }
export type StepKind = "find_products" | "compare_suppliers" | "create_product_pages" | "create_video_ads" | "create_social_posts" | "draft_campaign" | "request_publish" | "request_campaign_launch" | "business_review";
export interface Step { kind: StepKind; title: string; params: { niche?: string; market?: string; count?: number; daily_budget?: number }; status: "pending" | "running" | "done" | "failed"; done: number; total: number | null; notes: string[]; error?: string }
export interface AiTask extends Base { created_by: string | null; title: string; command: string; reply: string | null; provider: Writer; steps: Step[]; context: { product_ids?: string[]; campaign_ids?: string[] }; status: "answered" | "planned" | "running" | "completed" | "failed" | "cancelled"; version: number; locked_until: string | null; updated_at: string }
export interface VideoContent { concept: string; hook: string; hooks: string[]; script: { time: string; visual: string; voiceover: string }[]; captions: string[]; brief: { format: string; duration: string; style: string; music: string; shots: string[] }; render_prompt: string }
export interface SocialContent { text: string; hashtags: string[]; image_idea: string }
export interface InsightContent { items: { title: string; detail: string; based_on: string }[] }
export interface Asset extends Base { product_id: string | null; task_id: string | null; kind: "video" | "social_post" | "product_page" | "insight"; title: string; content: any; channel: string | null; scheduled_for: string | null; provider: Writer; model: string | null; external_job_id: string | null; external_status: string | null; output_url: string | null; updated_at: string }
export type ActionType = "publish_product" | "launch_campaign" | "place_supplier_order" | "issue_refund" | "send_customer_message";
export type ApprovalStatus = "pending" | "approved" | "rejected" | "executing" | "executed" | "failed" | "unknown" | "cancelled" | "expired";
export interface Approval extends Base {
  task_id: string | null; action_type: ActionType; title: string; summary: string; payload: Record<string, any>; payload_hash: string; entity_table: string | null; entity_id: string | null;
  amount: number | null; currency: string | null; status: ApprovalStatus; requested_by: string | null; requested_via: "user" | "assistant"; decided_by: string | null; decided_at: string | null; decision_note: string | null;
  executed_at: string | null; result: { message: string; simulated?: boolean; url?: string; /** It worked in part, and the message says what is missing. */ partial?: boolean } | null; error: string | null; idempotency_key: string; expires_at: string; updated_at: string;
}
export interface Subscription { id: string; workspace_id: string; plan: Plan; status: string; stripe_customer_id: string | null; stripe_subscription_id: string | null; current_period_end: string | null; created_at: string }
export interface ActivityLog extends Base { actor_id: string | null; actor_type: "user" | "assistant" | "system" | "webhook"; action: string; summary: string; entity_table: string | null; entity_id: string | null; metadata: Record<string, any> }
export interface Credential { id: string; workspace_id: string; provider: string; account_ref: string | null; secret_encrypted: string; expires_at: string | null; meta: Record<string, any>; created_at: string; updated_at: string }
export interface AutopilotSettings extends Base {
  enabled: boolean; enabled_by: string | null; enabled_at: string | null; mode: "test" | "live"; max_order: number; max_day: number; max_month: number; min_profit: number; usd_rate: number | null; /** False once the owner typed a rate. */ usd_rate_auto: boolean; usd_rate_at: string | null;
  max_days: number; max_units: number; use_backups: boolean; sync_stock: boolean; raise_prices: boolean; tell_customers: boolean; answer_customers: boolean; refund_max: number; time_zone: string; report_hour: number;
  last_tick_at: string | null; last_store_check_at: string | null; last_catalog_at: string | null; updated_at: string;
}
/** Full autopilot: what it may do, chosen by the owner. */
export interface ManagerSettings extends Base {
  enabled: boolean; enabled_by: string | null; enabled_at: string | null; kinds: string[]; products_target: number; per_week: number; max_price: number; min_profit: number; max_days: number; /** Days without a sale before a product is replaced. 0 = never. */ swap_days: number; ask_first: boolean;
  orders: "off" | "test" | "live"; marketing: boolean; orders_started: string | null; marketing_started: string | null; queue: { ref: string; why: string }[]; pages: Record<string, number>; /** What it's waiting for the owner to do. */ waiting: string | null; last_tick_at: string | null; last_find_at: string | null; last_review_at: string | null; updated_at: string;
}
export interface ManagerItem extends Base { ref: string; title: string; why: string | null; stage: "write" | "link" | "publish" | "asking" | "live" | "skipped" | "removed" | "failed"; reason: string | null; product_id: string | null; vid: string | null; label: string | null; approval_id: string | null; live_at: string | null; tries: number; next_run_at: string | null; updated_at: string }
export interface SupplierLink extends Base { product_id: string; store_variant_id: string | null; provider: string; supplier_product_id: string; supplier_variant_id: string; label: string; position: number; unit_cost: number | null; stock: number | null; checked_at: string | null }
export interface PurchaseItem { vid: string; quantity: number; label: string; unit_cost: number; line_id: string; backup: boolean }
export type PurchaseStatus = "claimed" | "created" | "paying" | "paid" | "shipped" | "delivered" | "failed" | "cancelled";
/** One purchase from a supplier. All amounts are US dollars, which is what the supplier charges. */
export interface Purchase extends Base {
  order_id: string; provider: string; request_key: string; attempt: number; status: PurchaseStatus; test: boolean; items: PurchaseItem[]; shipping_method: string | null; from_country: string | null; quoted: number; amount: number | null;
  reserved_at: string | null; paid_at: string | null; external_id: string | null; shipment_id: string | null; pay_id: string | null; tracking_number: string | null; tracking_url: string | null; carrier: string | null; error: string | null; updated_at: string;
}
export interface Alert extends Base { key: string; kind: string; message: string; order_id: string | null; product_id: string | null; detail: { variant?: string | null; variant_title?: string | null }; resolved_at: string | null }
export interface SupportMessage extends Base { order_id: string | null; email: string; body: string; intent: string; reply: string; outcome: string }
export interface DailyReport extends Base { day: string; facts: { orders: number; sales: number; currency: string; bought: number; spent: number; shipped: number; delivered: number; waiting: number; kept: number | null; test: boolean } }
/** What the assistant did, as recorded by the server. Shown to the person next to its words. */
export interface ChatStep { id: string; label: string; state: "working" | "done" | "failed"; detail?: string }
export type ChatCard =
  | { type: "approval"; id: string; approval?: Approval }
  | { type: "confirm"; ask: string; tell: string; yes: string; action: string; input: Record<string, unknown>; done?: "yes" | "no" | "failed"; say?: string }
  | { type: "products"; items: { id: string; title: string; price: number; keep: number | null; image: string | null; niche: string | null; sample: boolean }[]; currency: string }
  | { type: "numbers"; title: string; items: { label: string; value: string }[]; note?: string }
  | { type: "bars"; title: string; items: { label: string; value: number }[]; currency: string }
  | { type: "sources"; items: { title: string; url: string }[] }
  | { type: "link"; label: string; href: string };
export interface Chat extends Base { user_id: string; title: string; updated_at: string }
export interface ChatMessage extends Base { chat_id: string; user_id: string; role: "user" | "assistant"; text: string; steps: ChatStep[]; cards: ChatCard[]; /** Facts the tools returned, kept so follow-up questions make sense. */ notes: string; engine: "claude" | "gemini" | "basic"; model: string | null; cost_usd: number }
export interface UsageCounter { workspace_id: string; period: string; metric: string; used: number }

export interface Tables {
  workspaces: Workspace; stores: Store; suppliers: Supplier; products: Product; supplier_quotes: Quote; orders: Order; campaigns: Campaign;
  ai_tasks: AiTask; generated_assets: Asset; approvals: Approval; subscriptions: Subscription; activity_logs: ActivityLog;
  integration_credentials: Credential; usage_counters: UsageCounter;
  chats: Chat; chat_messages: ChatMessage;
  autopilot_settings: AutopilotSettings; supplier_links: SupplierLink; supplier_orders: Purchase; alerts: Alert; support_messages: SupportMessage; daily_reports: DailyReport;
  marketing_settings: MarketingSettings; ad_videos: AdVideo; social_posts: SocialPost; track_links: TrackLink; marketing_reports: MarketingReport;
  manager_settings: ManagerSettings; manager_items: ManagerItem;
}
export type Table = keyof Tables;
