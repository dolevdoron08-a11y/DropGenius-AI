import type { Plan } from "./types";
export type Metric = "ai" | "research" | "video" | "chat" | "voice" | "ad";
export const METRICS: Record<Metric, string> = { ai: "AI generations", research: "Web research runs", video: "AI video clips", chat: "Messages to your helper", voice: "Spoken messages", ad: "Finished video ads" };
/** Limits per calendar month (UTC). Prices are placeholders: the amount charged is whatever your Stripe price says. */
export const PLANS: Record<Plan, { name: string; price: number; limits: Record<Metric, number>; products: number; /** Shopify stores in one account. */ stores: number; /** The most one business can spend on the assistant in a month, in US dollars of Claude usage. */ chatUsd: number }> = {
  free: { name: "Free", price: 0, limits: { ai: 60, research: 5, video: 6, chat: 200, voice: 200, ad: 10 }, products: 50, stores: 1, chatUsd: 3 },
  growth: { name: "Growth", price: 39, limits: { ai: 1000, research: 100, video: 30, chat: 3000, voice: 3000, ad: 100 }, products: 1000, stores: 3, chatUsd: 20 },
  scale: { name: "Scale", price: 129, limits: { ai: 6000, research: 500, video: 150, chat: 15000, voice: 15000, ad: 500 }, products: 10000, stores: 10, chatUsd: 75 },
};
export const period = (d = new Date()) => d.toISOString().slice(0, 7);
