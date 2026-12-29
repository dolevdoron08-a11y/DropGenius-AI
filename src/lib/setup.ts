/** The five steps from nothing to a business that runs by itself. Each one is done only when it was really checked. */
export const SETUP = [
  { id: "store", name: "Connect Shopify", line: "That's your store, where people buy.", go: "Connect Shopify", href: "/app/connect", art: "shop" },
  { id: "seller", name: "Connect dropshipping products", line: "Pick from a real seller. They send the orders for you.", go: "Connect products", href: "/app/find", art: "find" },
  { id: "rules", name: "Choose how much I may spend", line: "I never go over it.", go: "Choose my limits", href: "/app/auto?do=money", art: "money" },
  { id: "on", name: "Turn it on", line: "Send one test order first, then switch to real ones.", go: "Turn it on", href: "/app/auto", art: "launch" },
  { id: "run", name: "Let it run", line: "I send your orders, and ask you only when I have to.", go: "See what I'm doing", href: "/app/auto", art: "orders" },
] as const;
export type SetupId = (typeof SETUP)[number]["id"];
export function setupState(f: { store: boolean; seller: boolean; limits: boolean; on: boolean; clock: boolean }) {
  const done: Record<SetupId, boolean> = { store: f.store, seller: f.seller, rules: f.limits, on: f.on, run: f.on && f.store && f.seller && f.clock };
  return { done, next: SETUP.find((s) => !done[s.id])?.id ?? null };
}
