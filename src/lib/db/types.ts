import type { Table, Tables } from "../types";
type Scalar = string | number | boolean | null;
export interface Query { eq?: Record<string, Scalar>; in?: Record<string, Scalar[]>; gte?: Record<string, string>; order?: string; desc?: boolean; limit?: number }
/** Everything is already limited to one workspace: callers can't forget the filter. */
export interface Db {
  list<T extends Table>(table: T, q?: Query): Promise<Tables[T][]>;
  get<T extends Table>(table: T, id: string): Promise<Tables[T] | null>;
  insert<T extends Table>(table: T, row: Partial<Tables[T]>): Promise<Tables[T]>;
  /** Updates only if the row still matches `where`. Returns null when it doesn't. */
  update<T extends Table>(table: T, id: string, patch: Partial<Tables[T]>, where?: Record<string, Scalar | Scalar[]>): Promise<Tables[T] | null>;
  remove(table: Table, id: string): Promise<void>;
  removeDemo(): Promise<void>;
  consumeUsage(metric: string, amount: number, limit: number): Promise<boolean>;
  /** Checks every spending limit and marks the purchase as being paid, in one locked step. */
  reserveSpend(purchaseId: string, amount: number, allowed: boolean): Promise<"ok" | "off" | "stopped" | "busy" | "over_order" | "over_day" | "over_month">;
  /** Sets aside the most a paid ad can cost, if it fits the budget, in one locked step. */
  reserveAds(campaignId: string): Promise<"ok" | "off" | "stopped" | "busy" | "over_one" | "over_month">;
  rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}
export const DEMO_TABLES: Table[] = ["chat_messages", "chats", "social_posts", "ad_videos", "track_links", "marketing_reports", "approvals", "supplier_orders", "supplier_links", "alerts", "support_messages", "daily_reports", "generated_assets", "ai_tasks", "orders", "campaigns", "supplier_quotes", "products", "suppliers", "stores", "activity_logs"];
