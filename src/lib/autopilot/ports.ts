import type { Ctx } from "../context";
import type { Purchase, PurchaseItem } from "../types";
/** What the engine needs from a store and a supplier. Real accounts always use the real ones; "practice" exists only in demo mode. */
export interface Address { name: string; company: string; address1: string; address2: string; city: string; province: string; zip: string; country: string; country_code: string; phone: string }
export interface StoreLine { id: string; title: string; quantity: number; ships: boolean; product: string | null; variant: string | null; variant_title: string | null }
export interface StoreOrder { id: string; name: string; placed_at: string; cancelled: boolean; test: boolean; money: string; risk: string | null; currency: string; total: number; refunded: number; email: string | null; incomplete: boolean; address: Address | null; lines: StoreLine[] }
export interface StorePort {
  read(ctx: Ctx, id: string): Promise<StoreOrder | null>;
  ship(ctx: Ctx, id: string, t: { number: string; carrier: string | null; url: string | null; tell: boolean }): Promise<string>;
  delivered(ctx: Ctx, fulfillment: string): Promise<void>;
  setStock(ctx: Ctx, product: string, stock: (variant: string) => number | null, key: string): Promise<number>;
  setPrice(ctx: Ctx, product: string, price: number): Promise<void>;
}
export interface Variant { vid: string; label: string; price: number }
export interface Freight { name: string; price: number; days: number | null }
export type SupplierState = "missing" | "unpaid" | "paid" | "shipped" | "delivered" | "cancelled";
export interface SupplierStatus { state: SupplierState; number: string | null; carrier: string | null; url: string | null }
export interface SupplierPort {
  id: string; name: string;
  variants(ctx: Ctx, product: string): Promise<Variant[]>;
  /** Today's price and stock per country. Null when the item is gone. */
  item(ctx: Ctx, vid: string): Promise<{ price: number; stock: Record<string, number> } | null>;
  freight(ctx: Ctx, from: string, to: Address, items: { vid: string; quantity: number }[]): Promise<Freight[]>;
  /** Creates an unpaid order. Repeating it with the same key returns the same order. */
  create(ctx: Ctx, p: Purchase, to: Address, items: PurchaseItem[]): Promise<{ external_id: string }>;
  /** Gets the exact amount to pay. Nothing is charged yet. */
  prepare(ctx: Ctx, p: Purchase): Promise<{ paid: true } | { paid: false; shipment_id: string; pay_id: string; amount: number }>;
  pay(ctx: Ctx, p: Purchase): Promise<void>;
  status(ctx: Ctx, p: Purchase): Promise<SupplierStatus>;
  balance(ctx: Ctx): Promise<number>;
  /** Removes an unpaid order. Best effort. */
  discard(ctx: Ctx, p: Purchase): Promise<void>;
}
