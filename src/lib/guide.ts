import { economics } from "./economics";
import type { Approval, Campaign, Order, Product, Workspace } from "./types";

/** The six steps, in everyday words. Everything the simple screens say about a step starts here. */
export const STEPS = [
  { id: "find", href: "/app/find", name: "Find a product", line: "I'll find things you can sell.", go: "Find a product" },
  { id: "money", href: "/app/money", name: "Check if it can make money", line: "I'll do the counting for you.", go: "Check the money" },
  { id: "shop", href: "/app/shop", name: "Build my store", line: "I'll write the page people buy from.", go: "Build my store" },
  { id: "ad", href: "/app/ad", name: "Create an advertisement", line: "I'll write an ad that shows your product.", go: "Make my ad" },
  { id: "launch", href: "/app/launch", name: "Launch my marketing", line: "Help people find out about your store.", go: "Launch it" },
  { id: "orders", href: "/app/orders", name: "Manage my orders", line: "When someone buys, we send it to them.", go: "See my orders" },
] as const;
export type StepId = (typeof STEPS)[number]["id"];
export interface GuideState { product: Product | null; campaign: Campaign | null; done: Record<StepId, boolean>; next: StepId; ordersWaiting: number }

export const needsYou = (o: Order) => !["queued", "watching", "held"].includes(o.autopilot ?? "") && !["cancelled", "refunded", "delivered"].includes(o.status) && (!!o.exception || ["new", "supplier_approved"].includes(o.status));
export function guideState(w: Pick<Workspace, "guide">, products: Product[], campaigns: Campaign[], orders: Order[]): GuideState {
  const product = products.find((p) => p.id === w.guide?.product_id && p.status !== "archived") ?? null;
  const mine = campaigns.filter((c) => !c.auto && product && c.product_id === product.id), campaign = mine.find((c) => c.status !== "draft") ?? mine[0] ?? null;
  const done = { find: !!product, money: !!product && w.guide.money_ok === product.id, shop: !!product && ["published", "simulated"].includes(product.status), ad: !!campaign, launch: !!campaign && (campaign.status !== "draft" || w.guide.launched === product?.id), orders: false };
  return { product, campaign, done, next: STEPS.find((s) => !done[s.id])!.id, ordersWaiting: orders.filter(needsYou).length };
}

/** A plain yes, maybe or no. Not a forecast: it only looks at what one sale leaves over. */
export function verdict(p: Product): "yes" | "little" | "no" | "unknown" {
  if (!(Number(p.price) > 0) || !(Number(p.unit_cost) > 0)) return "unknown";
  const e = economics(p); return e.profit <= 0 ? "no" : e.profit >= 5 && e.margin >= 15 ? "yes" : "little";
}

const cash = (n: number, c = "USD") => new Intl.NumberFormat("en-US", { style: "currency", currency: c }).format(n);
export interface Question { ask: string; tell: string; yes: string; more?: string[] }
/** Turns an approval into one question a beginner can answer. The numbers come from the frozen request itself. */
export function question(a: Approval, practice: boolean, currency = "USD"): Question {
  const x = a.payload, cur = a.currency ?? currency, only = practice ? " This is only practice." : "";
  switch (a.action_type) {
    case "publish_product": return { ask: "Put this in your store?", tell: practice ? `“${x.product.title}” for ${cash(Number(x.product.price), currency)}. This is only practice, so nobody will really see it.` : `People will see “${x.product.title}” for ${cash(Number(x.product.price), currency)} and can buy it.`, yes: "Yes, put it in", more: [x.product.description, ...(x.product.page?.benefits ?? []), ...(x.product.page?.faq ?? []).map((f: any) => `${f.q} ${f.a}`)] };
    case "launch_campaign": return { ask: "Set up this ad?", tell: `The plan is ${cash(Number(x.campaign.daily_budget), cur)} a day for ${x.campaign.days} days. That's about ${cash(Number(a.amount), cur)}.${practice ? " This is only practice, so no money is spent." : " I'll put it in Facebook switched off. No money is spent until you turn it on there."}`, yes: "Yes, set it up" };
    case "place_supplier_order": return { ask: `Buy this from ${x.supplier.name}?`, tell: `${x.order.line_items.map((l: any) => `${l.quantity} × ${l.title}`).join(", ")}. It costs you about ${cash(Number(a.amount), cur)}.${only}`, yes: "Yes, buy it" };
    case "issue_refund": return { ask: `Give back ${cash(Number(a.amount), cur)}?`, tell: practice ? `This is for order ${x.order.order_number}. This is only practice, so no money moves.` : `The money goes back to the person who paid for order ${x.order.order_number}. You can't undo this.`, yes: "Yes, give it back" };
    case "send_customer_message": return { ask: "Send this email?", tell: `It goes to ${x.to}.${only}`, yes: "Yes, send it", more: [x.subject, x.body] };
  }
}
/** What happened, in plain words. Only says "done" when the app has a confirmed result. */
export function outcome(a: Approval, practice: boolean): { good: boolean; say: string } {
  if (a.status === "unknown") return { good: false, say: "I'm not sure if that worked. Please check before you try again." };
  if (a.status !== "executed") return { good: false, say: a.error ?? "That didn't work. Nothing was changed." };
  if (a.result?.partial) return { good: false, say: `${a.result.message}.` };
  const p = practice ? "Practice done! " : "Done! ";
  return { good: true, say: p + { publish_product: practice ? "In real life, your product would now be in your store." : "Your product is in your store.", launch_campaign: practice ? "In real life, your ad would now be waiting in Facebook." : "Your ad is in Facebook, switched off.", place_supplier_order: "You can buy it now.", issue_refund: practice ? "In real life, the money would go back now." : "The money is on its way back.", send_customer_message: practice ? "In real life, the email would be sent now." : "The email is sent." }[a.action_type] };
}

export interface Reply { say: string; open: StepId | "ok" | null; kind: string | null }
export const KINDS: [RegExp, string][] = [[/\b(pets?|dogs?|cats?)\b/i, "pets"], [/\b(kitchen|cook\w*|food)\b/i, "kitchen"], [/\b(sports?|gym|fitness|exercise|yoga)\b/i, "fitness"], [/\b(beauty|makeup|skin|hair)\b/i, "beauty"], [/\b(home|house|room|clean\w*)\b/i, "home"]];
export function moneyLine(p: Product | null, currency: string) {
  if (!p) return "Let's find something to sell first. Then I can count the money for you.";
  const v = verdict(p), e = economics(p);
  if (v === "unknown") return `I don't know what “${p.title}” costs you yet. Tell me, and I'll do the counting.`;
  if (v === "no") return `Right now you'd lose money on “${p.title}”. I can fix the price for you.`;
  return `You keep about ${cash(e.profit, currency)} each time you sell “${p.title}”. If you sell 10, that's about ${cash(e.profit * 10, currency)}. I can't promise how many people will buy.`;
}
/** Understands everyday requests without Claude. Also the safety net for what the helper is able to open. */
export function plainReply(text: string, s: GuideState, waiting: number, currency: string): Reply {
  const t = text.toLowerCase(), r = (say: string, open: Reply["open"] = null, kind: string | null = null): Reply => ({ say, open, kind }), kind = KINDS.find(([re]) => re.test(t))?.[1] ?? null;
  const need = (id: StepId, say: string) => (s.product ? r(say, id) : r("Sure! First we need something to sell. Let's find it.", "find"));
  if (/refund|money back|(give|get).*back|order|customer|bought/.test(t)) return r(s.ordersWaiting ? `${s.ordersWaiting} order${s.ordersWaiting === 1 ? "" : "s"} need you. I'll show you one at a time.` : "No orders need you right now.", "orders");
  if (/how much|money|earn|profit|rich/.test(t)) return r(moneyLine(s.product, currency), s.product ? "money" : "find");
  if (/launch|promot|market|facebook|instagram|more people/.test(t)) return s.campaign ? r("Let's show your ad to people.", "launch") : need("ad", "Let's make your ad first. Then we can show it to people.");
  if (/\b(ads?|adverts?|advertis\w*|video)\b/.test(t)) return need("ad", "Yes! I'll write an ad for you.");
  if (/store|shop|website|page/.test(t)) return need("shop", "Yes! I'll build it for you.");
  if (/find|sell|product|idea|start/.test(t) || (kind && !/next/.test(t))) return r(kind ? "Good choice! I'll look for some." : "Sure! Tell me what you like, and I'll find things to sell.", "find", kind);
  if (/approve|waiting|\bok\b/.test(t) && waiting) return r(`${waiting} thing${waiting === 1 ? " needs" : "s need"} your OK.`, "ok");
  if (/next|help|what (do|should|now)|how|stuck|\bhi\b|hello|hey/.test(t)) { const n = STEPS.find((x) => x.id === s.next)!; return waiting ? r("I need your OK on something first.", "ok") : r(n.id === "orders" ? (s.ordersWaiting ? "You have orders to send. Let's do them." : "You're all set. When someone buys, I'll show it here.") : `Next: ${n.name.toLowerCase().replace("my", "your")}. ${n.line}`, n.id); }
  return r("I didn't understand that yet. Try one of the buttons, or say it another way.");
}
