import { z } from "zod";

export const STEP_KINDS = ["find_products", "compare_suppliers", "create_product_pages", "create_video_ads", "create_social_posts", "draft_campaign", "request_publish", "request_campaign_launch", "business_review"] as const;

export const planSchema = z.object({
  title: z.string().describe("Short name for the task, under 60 characters"),
  reply: z.string().describe("What you say to the person. One or two plain sentences."),
  steps: z.array(z.object({
    kind: z.enum(STEP_KINDS),
    title: z.string().describe("What this step does, starting with a verb"),
    niche: z.string().nullable(), market: z.string().nullable(),
    count: z.number().nullable(), daily_budget: z.number().nullable(),
  })),
});
export const pageSchema = z.object({
  title: z.string().describe("Product title, under 70 characters"),
  headline: z.string(), description: z.string().describe("Two or three short paragraphs, plain text"),
  benefits: z.array(z.string()), faq: z.array(z.object({ q: z.string(), a: z.string() })),
  seo_title: z.string().describe("Under 60 characters"), seo_description: z.string().describe("Under 155 characters"), tags: z.array(z.string()),
});
export const videoSchema = z.object({
  title: z.string(), concept: z.string(), hook: z.string().describe("The strongest opening line"), hooks: z.array(z.string()).describe("Three alternative opening lines"),
  script: z.array(z.object({ time: z.string().describe("For example 0:00-0:03"), visual: z.string(), voiceover: z.string() })),
  captions: z.array(z.string()).describe("Two or three post captions"),
  brief: z.object({ format: z.string(), duration: z.string(), style: z.string(), music: z.string(), shots: z.array(z.string()) }),
  render_prompt: z.string().describe("One paragraph describing a single 5 to 8 second shot for a video generation model. No on-screen text."),
});
export const socialSchema = z.object({ posts: z.array(z.object({ channel: z.enum(["Instagram", "TikTok", "Facebook", "Pinterest"]), title: z.string(), text: z.string(), hashtags: z.array(z.string()), image_idea: z.string() })) });
export const campaignSchema = z.object({ name: z.string(), audience: z.string(), headline: z.string().describe("Under 40 characters"), primary_text: z.string().describe("Under 125 characters"), description: z.string(), cta: z.enum(["Shop now", "Learn more", "Get offer"]) });
export const insightSchema = z.object({ items: z.array(z.object({ title: z.string(), detail: z.string(), based_on: z.string().describe("The exact figures from the data that support this") })) });
export const researchSchema = z.object({
  products: z.array(z.object({
    title: z.string(), why: z.string(), typical_price: z.number().nullable(), estimated_unit_cost: z.number().nullable(), estimated_shipping: z.number().nullable(),
    competition: z.string(), risks: z.array(z.string()), source_urls: z.array(z.string()),
    competitors: z.array(z.object({ name: z.string(), url: z.string(), price: z.number() })),
  })),
});
export const competitorSchema = z.object({ competitors: z.array(z.object({ name: z.string(), url: z.string(), price: z.number(), note: z.string() })), summary: z.string() });

const social = z.object({ title: z.string(), text: z.string(), hashtags: z.array(z.string()) });
export const sellingSchema = z.object({
  summary: z.string().describe("What this is and why someone buys it, in two plain sentences"),
  points: z.array(z.object({ point: z.string().describe("Under 8 words"), why: z.string().describe("Why a buyer cares. Name where it comes from: the page, the photos or the web notes") })).describe("3 to 6, strongest first"),
  buyers: z.string().describe("Who is most likely to buy it"), worries: z.array(z.string()).describe("Up to 4 doubts a buyer may have"),
  plan: z.string().describe("Two or three sentences: how to market this product on short-video platforms, and why"),
});
export const adsSchema = z.object({ ads: z.array(z.object({
  concept: z.string().describe("The idea in one sentence"), hook: z.string().describe("The first line said out loud. Under 9 words"),
  scenes: z.array(z.object({ say: z.string().describe("Spoken words. One or two short sentences, 5 to 16 words"), show: z.string().describe("One to four big words for the screen. Not the same as the spoken words"), look: z.enum(["float", "close", "points", "split", "burst", "photo"]).describe("How it is drawn. float: the product flies in on a moving background. close: a slow move over its details. points: a list of short facts pops up. split: the old way next to the new way. burst: several quick shots, for energy. photo: a photo full screen"), points: z.array(z.string()).describe("Only for points and split, otherwise empty. points: 2 or 3 true facts of 1 to 3 words. split: exactly 2, first the old way, then the new way, 2 to 4 words each"), photo: z.number().int().describe("Which product photo fits, counting from 0"), motion: z.string().describe("For a video model that starts from that photo: what moves, one sentence, nothing new appears") })).describe("4 to 6 scenes. The first one says the hook. The last one says what to do next"),
  headline: z.string().describe("For a paid ad, under 40 characters"), cta: z.string().describe("Button words, under 14 characters"),
  words: z.object({ tiktok: social, instagram: social, facebook: social, youtube: social }),
})) });

export type PlanOut = z.infer<typeof planSchema>;
export type PageOut = z.infer<typeof pageSchema>;
export type VideoOut = z.infer<typeof videoSchema>;
export type SocialOut = z.infer<typeof socialSchema>;
export type CampaignOut = z.infer<typeof campaignSchema>;
export type InsightOut = z.infer<typeof insightSchema>;
export type SellingOut = z.infer<typeof sellingSchema>;
export type AdsOut = z.infer<typeof adsSchema>;
