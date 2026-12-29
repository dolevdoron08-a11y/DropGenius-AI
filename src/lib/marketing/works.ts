import "server-only";
import type { Ctx } from "../context";
import { aiConfigured, clipsConfigured, env, metaConfigured, tiktokConfigured, youtubeConfigured } from "../env";
import type { marketingReady } from "./ready";
import { voiceKind } from "./speak";
/** What really works right now, and what each part still needs. Read from the server's own settings, never assumed. */
export function works(ctx: Ctx, r: Awaited<ReturnType<typeof marketingReady>>) {
  const link = (id: string) => r.accounts.find((a) => a.id === id)!, voice = typeof window === "undefined" ? voiceKind() : null, practice = ctx.demo ? "This is practice, so nothing real is linked. " : "";
  const acc = (id: string, name: string, keys: boolean, need: string) => ({ name, on: !ctx.demo && link(id).linked, now: practice || (link(id).linked ? `Linked: ${link(id).name}.` : keys ? "Ready to link." : "The app's keys aren't set."), need: keys && !ctx.demo ? "Link it under Accounts." : need });
  return [
    { name: "Writing ads", on: aiConfigured(), now: aiConfigured() ? "I study your product and write new ads." : "I use example words, and never post them.", need: "Needs a Google AI key, which has a free level, or a Claude key." },
    { name: "Putting videos together", on: typeof window === "undefined", now: "Photos, clips, words, cuts and music. This is built in and free.", need: "Works in the real app, not in this phone demo." },
    { name: "Voice", on: !!voice, now: voice === "eleven" ? "ElevenLabs." : voice === "local" ? "The free built-in voice." : "Videos have music and words, but no voice.", need: "Run “npm run voice” once for a free voice, or add ELEVENLABS_API_KEY for a more natural one (paid)." },
    { name: "Photos that move (AI video)", on: clipsConfigured(), now: clipsConfigured() ? `Made by ${env.clipModel} at Replicate.` : "Photos are zoomed and moved, not brought to life.", need: "Needs REPLICATE_API_TOKEN and REPLICATE_CLIP_MODEL. Paid for each clip." },
    acc("tiktok", "TikTok", tiktokConfigured(), "Needs a TikTok developer app, and TikTok has to approve it. Free."), acc("instagram", "Instagram", metaConfigured(), "Needs a Meta app switched to Live. For other people's accounts, Meta has to approve it first. Free."), acc("facebook", "Facebook page", metaConfigured(), "Uses the same Meta app as Instagram."), acc("youtube", "YouTube", youtubeConfigured(), "Needs a Google app. Until Google checks it, every video stays private. Free."),
    { name: "Paid ads on Facebook and Instagram", on: !ctx.demo && r.s.paid_enabled && link("facebook").linked, now: r.s.paid_enabled ? `Allowed, up to ${r.s.ad_month} ${ctx.workspace.currency} a month.` : "Off. No ad money can be spent.", need: "Link Facebook, have an ad account with a payment card, then turn it on under Paid ads. You pay Meta." },
    { name: "The clock", on: r.clock && !ctx.demo, now: r.clock && !ctx.demo ? "It wakes me up, so I work while this page is closed." : "I only work while a page is open.", need: "Set CRON_SECRET and CLOCK=on. On Vercel, use supabase/setup/clock.sql instead." },
  ];
}
