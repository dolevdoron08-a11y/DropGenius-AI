import { economics } from "../economics";
import type { Product } from "../types";
import type { CampaignOut, InsightOut, PageOut, PlanOut, SocialOut, VideoOut } from "./schemas";
import type { Metrics } from "../metrics";

/** Fill-in-the-blank templates used only when no Claude key is set. Results are labelled "Demo template". */
type P = Pick<Product, "title" | "niche" | "price">;
const audience: Record<string, string> = { pets: "pet owners", home: "people tidying up a busy home", fitness: "people who train at home", beauty: "people with a simple beauty routine", kitchen: "home cooks" };
const who = (p: P) => audience[p.niche ?? ""] ?? "everyday shoppers";
const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export const TEMPLATE_MARK = "This is demo template text.";
export const demoPage = (p: P): PageOut => ({
  title: p.title, headline: `${p.title}, made for ${who(p)}`,
  description: `Meet the ${low(p.title)}. It does one job and does it without fuss.\n\n${TEMPLATE_MARK} Connect Claude to write a full description from your product's real details, or edit it here before publishing.`,
  benefits: ["Simple to use from day one", "Easy to store when you're done", `Chosen for ${who(p)}`],
  faq: [{ q: "When will it arrive?", a: "Delivery time depends on your country. The estimate is shown at checkout." }, { q: "Can I return it?", a: "See the store's returns policy for how to send it back." }],
  seo_title: p.title.slice(0, 58), seo_description: `Shop the ${low(p.title)} for ${who(p)}. See the price, photos and delivery details.`.slice(0, 154),
  tags: [p.niche ?? "general", ...p.title.toLowerCase().split(/\W+/).filter((w) => w.length > 4).slice(0, 3)],
});

const angles = [["Problem, then fix", "Still doing this the hard way?"], ["One-take demo", "Watch this once and you'll get it."], ["Things I wish I'd bought sooner", "I put this off for a year. Bad idea."]];
export const demoVideo = (p: P, i = 0): VideoOut => {
  const [concept, hook] = angles[i % angles.length];
  return {
    title: `${p.title}: ${low(concept)}`, concept: `${concept}. A 15 second vertical ad showing the ${low(p.title)} in a real home.`, hook,
    hooks: angles.filter((_, j) => j !== i % 3).map((a) => a[1]).concat(`If you're one of the ${who(p)} I know, stop scrolling.`),
    script: [
      { time: "0:00-0:03", visual: "Close-up of the everyday annoyance", voiceover: hook },
      { time: "0:03-0:09", visual: `The ${low(p.title)} in use, one continuous shot`, voiceover: `This is the ${low(p.title)}.` },
      { time: "0:09-0:13", visual: "The result, side by side with the start", voiceover: "That's all there is to it." },
      { time: "0:13-0:15", visual: "Product on a plain background with the shop name", voiceover: "Link's below." },
    ],
    captions: [`${hook} Meet the ${low(p.title)}.`, `Made for ${who(p)}.`],
    brief: { format: "Vertical 9:16", duration: "15 seconds", style: "Handheld, natural light, no filters", music: "Light, upbeat, low in the mix", shots: ["Problem close-up", "Product in hand", "Product in use", "Result", "End card"] },
    render_prompt: `Vertical handheld shot in soft daylight of a ${low(p.title)} being used in a lived-in home, slow push in, shallow depth of field, realistic, no text on screen.`,
  };
};
export const demoSocial = (p: P, count: number): SocialOut => ({
  posts: Array.from({ length: count }, (_, i) => ({
    channel: (["Instagram", "TikTok", "Facebook", "Pinterest"] as const)[i % 4], title: ["Product intro", "Quick demo", "Question post", "Save for later"][i % 4],
    text: [`New in: the ${low(p.title)}. Made for ${who(p)}.`, `15 seconds with the ${low(p.title)}. Would you use it?`, `What's the one chore you'd hand over tomorrow? We picked the ${low(p.title)} for ours.`, `The ${low(p.title)}, saved for when you need it.`][i % 4],
    hashtags: [p.niche ?? "shop", "smallshop", "newin"], image_idea: `The ${low(p.title)} in use, natural light, plain background`,
  })),
});
const adWords = [(p: P) => [p.title, `Made for ${who(p)}. See how it works.`], (p: P) => ["Make today easier", `Meet the ${low(p.title)}. Simple to use, right from the start.`], (p: P) => ["Take a closer look", `This is the ${low(p.title)}. One small thing that does its job.`]];
export const demoCampaign = (p: P, market: string, i = 0): CampaignOut => ({
  name: `${p.title}: first test`, audience: `Interested in ${p.niche ?? "this category"}, 25 to 54, ${market}`, headline: adWords[i % 3](p)[0].slice(0, 39),
  primary_text: adWords[i % 3](p)[1], description: "See photos, price and delivery details.", cta: "Shop now",
});

const NICHES: [RegExp, string][] = [[/\b(pets?|dogs?|cats?|puppy|kitten)\b/i, "pets"], [/\b(kitchen|cook\w*)\b/i, "kitchen"], [/\b(fitness|gym|workout|yoga)\b/i, "fitness"], [/\b(beauty|skin\w*|makeup|hair)\b/i, "beauty"], [/\b(home|house\w*|decor|laundry)\b/i, "home"]];
const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (s: string, re: RegExp) => { const m = s.match(re)?.[1]?.toLowerCase(); return m ? WORDS[m] ?? Number(m) : null; };
const N = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)";

/** Keyword planner for demo mode. It only understands the phrases below, and says so when it doesn't. */
export function demoPlan(command: string, market: string): PlanOut {
  const c = command.toLowerCase();
  const niche = NICHES.find(([re]) => re.test(c))?.[1] ?? null;
  const mk = /\b(us|usa|united states|america)\b/i.test(command) ? "United States" : /\b(uk|united kingdom|britain)\b/i.test(command) ? "United Kingdom" : /\bcanada\b/.test(c) ? "Canada" : /\baustralia\b/.test(c) ? "Australia" : /\beurope|\beu\b/.test(c) ? "Europe" : market;
  const steps: PlanOut["steps"] = [];
  const add = (kind: PlanOut["steps"][number]["kind"], title: string, count: number | null = null, daily_budget: number | null = null) => steps.push({ kind, title, niche, market: mk, count, daily_budget });
  const videos = num(c, new RegExp(`${N}\\s+(?:\\w+\\s+){0,2}(?:videos?|ads?\\b|scripts?)`)), posts = num(c, new RegExp(`${N}\\s+(?:\\w+\\s+){0,2}posts?`));
  const finds = /\b(find|discover|research|look for|hunt|search)\b/.test(c);
  const count = Math.min(num(c, new RegExp(`(?:find|discover|research|look for|hunt|search)\\D{0,20}?${N}\\b`)) ?? 5, 20);
  if (finds) add("find_products", `Find ${count} ${niche ? niche.replace(/^pets$/, "pet") + " " : ""}products for ${mk}`, count);
  if (/supplier|cheapest|quotes?/.test(c)) add("compare_suppliers", "Compare supplier cost, shipping and delivery time");
  if (/product pages?|descriptions?|listings?|seo/.test(c)) add("create_product_pages", "Write the product pages", finds ? count : 3);
  if (/videos?|scripts?/.test(c)) add("create_video_ads", `Write ${videos ?? 3} video ads`, videos ?? 3);
  if (/social|posts?\b|instagram|tiktok content/.test(c)) add("create_social_posts", `Draft ${posts ?? 4} social posts`, posts ?? 4);
  const budget = Number(c.match(/\$\s?(\d+)/)?.[1] ?? 0) || null;
  if (/campaign/.test(c)) add("draft_campaign", "Draft an ad campaign", 1, budget ?? 20);
  if (/\bpublish\b/.test(c)) add("request_publish", "Ask for your approval to publish", finds ? count : 3);
  if (/\blaunch\b/.test(c)) { if (!/campaign/.test(c)) add("draft_campaign", "Draft an ad campaign", 1, budget ?? 20); add("request_campaign_launch", "Ask for your approval to launch"); }
  if (/how.*(doing|going|business)|review|improve|suggest|perform/.test(c)) add("business_review", "Review your numbers and suggest improvements");
  return steps.length
    ? { title: command.slice(0, 58), reply: `Here's a ${steps.length}-step plan. Nothing runs until you start it, and publishing or spending always waits for your approval.`, steps }
    : { title: command.slice(0, 58), reply: "I'm running without Claude, so I only understand a few requests: find products, compare suppliers, create product pages, videos, social posts or a campaign, publish, launch, and review my business. Try one of those, or add a Claude API key to talk freely.", steps: [] };
}

export function demoInsights(m: Metrics, products: Product[]): InsightOut {
  const items: InsightOut["items"] = [];
  const losing = products.filter((p) => p.price > 0 && economics(p).profit < 3);
  if (losing.length) items.push({ title: "Raise prices or cut ad cost on thin products", detail: `${losing.map((p) => p.title).slice(0, 3).join(", ")} earn under $3 an order after ads.`, based_on: losing.slice(0, 3).map((p) => `${p.title}: $${economics(p).profit.toFixed(2)}`).join("; ") });
  const out = products.filter((p) => p.inventory_qty !== null && p.inventory_qty <= p.reorder_point);
  if (out.length) items.push({ title: "Restock before you lose sales", detail: `${out.map((p) => p.title).join(", ")} ${out.length === 1 ? "is" : "are"} at or below the reorder point.`, based_on: out.map((p) => `${p.title}: ${p.inventory_qty} left, reorder at ${p.reorder_point}`).join("; ") });
  if (m.exceptions) items.push({ title: "Clear the order problems", detail: "Orders with an open problem are the likeliest to become refunds.", based_on: `${m.exceptions} open` });
  const best = m.topProducts[0];
  if (best) items.push({ title: `Put more behind ${best.title}`, detail: "It brings in the most revenue. Test a second video angle before trying a new product.", based_on: `$${best.revenue.toFixed(2)} from ${best.units} units in ${m.days} days` });
  if (!items.length) items.push({ title: "Not enough data yet", detail: "Add products with costs, and some orders, to get suggestions.", based_on: `${products.length} products, ${m.orders} orders` });
  return { items };
}
