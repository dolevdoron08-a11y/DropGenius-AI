import type { AdVideo, SocialId, SocialPost } from "../types";
import type { Look } from "./looks";
/** The kinds of ad the studio can make. Each has its own way of telling the story, look, cuts and music. */
export interface Style { id: string; name: string; /** For the person choosing. */ line: string; how: string; music: "upbeat" | "bounce" | "warm" | "calm"; font: string; bg: [string, string]; blob: string; hot: string; cuts: string[];
  /** How the maker on the device draws it. */ back: "blobs" | "rays" | "spot" | "clean"; words: "pop" | "box" | "clean"; move: "punch" | "hand" | "slow"; looks: Look[]; /** Never chosen by itself: it doesn't suit every product. */ ask?: boolean }
export const STYLES: Style[] = [
  { id: "fix", name: "Problem and solution", line: "Shows an everyday annoyance, then your product fixing it.", how: "Open on an everyday annoyance the product solves. Show the fix by the second scene, then how it works.", music: "upbeat", font: "DG Sora", bg: ["#2b1a78", "#5a3de0"], blob: "#8f75ff", hot: "#ffd23f", cuts: ["slideup", "smoothleft"], back: "blobs", words: "pop", move: "punch", looks: ["burst", "float", "close", "points"] },
  { id: "show", name: "Product demonstration", line: "Shows what it does, step by step.", how: "One continuous demonstration in short steps. Say what is happening, not how great it is.", music: "bounce", font: "DG Fredoka", bg: ["#0b5d4a", "#12a07a"], blob: "#45d6a8", hot: "#fff27a", cuts: ["smoothup", "circleopen"], back: "blobs", words: "pop", move: "punch", looks: ["float", "close", "photo", "points"] },
  { id: "ugc", name: "Like someone filmed it", line: "Casual and close, like a phone video.", how: "Casual and direct, like someone showing a thing they found to a friend. Short spoken sentences. The narrator describes what can be seen and never claims to have bought, used or tested it, because that would be a fake review.", music: "bounce", font: "DG Figtree", bg: ["#2a2f3a", "#5b6474"], blob: "#8c97ab", hot: "#ffe14d", cuts: ["fade", "slideleft"], back: "blobs", words: "box", move: "hand", looks: ["photo", "close", "float", "photo"] },
  { id: "viral", name: "Fast TikTok style", line: "Quick cuts, big words, lots of energy.", how: "Very fast. Sentences of 3 to 8 words. Start in the middle of the action, and give every scene one new surprise that is true.", music: "upbeat", font: "DG Sora", bg: ["#e0126b", "#ff7a1a"], blob: "#ffd23f", hot: "#fff34d", cuts: ["slideleft", "circleopen"], back: "rays", words: "pop", move: "punch", looks: ["burst", "float", "burst", "close"] },
  { id: "before", name: "Before and after", line: "The old way next to the new way.", how: "Compare the old way of doing the job with using this product. Compare the task, never a person's body, skin, weight or health. Put the split scene second. Its first point is the old way and its second point is the new way.", music: "upbeat", font: "DG Sora", bg: ["#0d4b8f", "#19a5d6"], blob: "#7fd8ff", hot: "#ffe45c", cuts: ["wiperight", "slideup"], back: "blobs", words: "pop", move: "punch", looks: ["photo", "split", "float", "points"], ask: true },
  { id: "cinema", name: "Like a movie", line: "Dark, slow and dramatic.", how: "Like a film trailer. Very few words, long pauses, one strong image per scene. Treat a small everyday thing with calm respect.", music: "warm", font: "DG Figtree", bg: ["#07080d", "#1d2233"], blob: "#c9a45c", hot: "#f0cf8a", cuts: ["fade", "dissolve"], back: "spot", words: "clean", move: "slow", looks: ["close", "float", "close", "float"] },
  { id: "story", name: "A little story", line: "A small everyday story with your product in it.", how: "Tell one tiny everyday story in order: a moment, what goes wrong, what changes, how it ends. Speak about “you”, not about an invented named person or customer.", music: "warm", font: "DG Fredoka", bg: ["#7a3b1d", "#d98a4a"], blob: "#ffd2a3", hot: "#fff0b3", cuts: ["smoothleft", "fade"], back: "blobs", words: "pop", move: "slow", looks: ["photo", "close", "float", "photo"] },
  { id: "brand", name: "Big brand commercial", line: "Clean, bright and polished.", how: "Like a large brand's TV ad: confident, clean and short. One idea, repeated in three sharp ways. No jokes and no hurry.", music: "calm", font: "DG Sora", bg: ["#f4f6fb", "#d5dcec"], blob: "#ffffff", hot: "#5b3df0", cuts: ["smoothleft", "fade"], back: "clean", words: "clean", move: "slow", looks: ["float", "close", "points", "float"] },
  { id: "three", name: "Three reasons", line: "Counts down three real reasons.", how: "Count down three concrete reasons, one per scene, the most surprising one last.", music: "upbeat", font: "DG Sora", bg: ["#c23a1e", "#ff7a45"], blob: "#ffb08a", hot: "#fff1a8", cuts: ["slideleft", "slideleft"], back: "rays", words: "pop", move: "punch", looks: ["burst", "float", "close", "float"] },
  { id: "doubt", name: "Answer the doubt", line: "Says what buyers worry about, and answers it.", how: "Say out loud the most common doubt a buyer would have, then answer it honestly with what is known about the product.", music: "bounce", font: "DG Figtree", bg: ["#12224f", "#2f62d9"], blob: "#7fb0ff", hot: "#ffe45c", cuts: ["wiperight", "smoothleft"], back: "blobs", words: "pop", move: "punch", looks: ["photo", "float", "points", "close"] },
  { id: "gift", name: "A good gift", line: "For someone looking for a present.", how: "Speak to someone choosing a gift. Who is it for, and what will they do with it on the first day?", music: "warm", font: "DG Fredoka", bg: ["#9a1f55", "#e8588f"], blob: "#ffb3cf", hot: "#ffe9a8", cuts: ["fade", "circleopen"], back: "blobs", words: "pop", move: "punch", looks: ["burst", "float", "close", "float"] },
  { id: "calm", name: "Slow and simple", line: "Quiet, with few words.", how: "Quiet and unhurried. Few words. Let the details of the product carry it.", music: "calm", font: "DG Figtree", bg: ["#e9e2d6", "#cdbfa8"], blob: "#fbf7ef", hot: "#7a5230", cuts: ["fade", "dissolve"], back: "clean", words: "clean", move: "slow", looks: ["float", "close", "photo", "float"] },
];
export const styleOf = (id: string) => STYLES.find((s) => s.id === id) ?? STYLES[0];
export const HOOKS = ["a question", "a surprising plain fact about the product", "something the viewer just did wrong", "straight to the action, mid-movement", "a direct promise of what they will see"] as const;

export const PLATFORMS: Record<SocialId, { name: string; /** "drafts" = the platform wants the person to press post themselves. */ finish: "posts" | "drafts"; text: number; title: number; tags: number; how: string }> = {
  tiktok: { name: "TikTok", finish: "drafts", text: 2200, title: 0, tags: 5, how: "Casual, like a person talking to a friend. No sales words, prices or links. 3 to 5 hashtags." },
  instagram: { name: "Instagram", finish: "posts", text: 2200, title: 0, tags: 5, how: "First line has to work on its own. Short lines. Links don't work here, so say the link is in the profile. 3 to 5 hashtags." },
  facebook: { name: "Facebook", finish: "posts", text: 1500, title: 80, tags: 2, how: "A full sentence or two, a little more explaining. A link is added after your text. 0 to 2 hashtags." },
  youtube: { name: "YouTube", finish: "posts", text: 1500, title: 90, tags: 3, how: "The title is what people search for: name the thing and what it does, under 90 characters. The text can hold more detail." },
};
export const SOCIALS = Object.keys(PLATFORMS) as SocialId[];

/** How well one ad did, from 0 up. Sales count most, then clicks, then people reacting. Null until enough people saw it to say anything. */
export const ENOUGH = 200;
export function scoreAd(posts: Pick<SocialPost, "views" | "likes" | "comments" | "shares" | "code">[], clicks: Record<string, number>, sales: Record<string, number>): number | null {
  const views = posts.reduce((a, p) => a + (p.views ?? 0), 0), sold = posts.reduce((a, p) => a + (sales[p.code] ?? 0), 0); if (views < ENOUGH && !sold) return null;
  const act = posts.reduce((a, p) => a + (p.likes ?? 0) + 3 * (p.comments ?? 0) + 5 * (p.shares ?? 0) + 8 * (clicks[p.code] ?? 0) + 60 * (sales[p.code] ?? 0), 0);
  // Pulled toward an ordinary 4% so one lucky ad with few views doesn't win.
  return ((act + 0.04 * 500) / (views + 500)) * 100;
}
export interface Tried { style: string; hook_kind: string; score: number | null }
/** Which styles to make next: mostly what worked, but always keep trying something else. Steady for the same history, so it can be tested. */
export function chooseStyles(tried: Tried[], n: number): { style: Style; hook: string; why: string }[] {
  const times = (id: string) => tried.filter((t) => t.style === id).length, avg = (f: (t: Tried) => boolean) => { const s = tried.filter((t) => f(t) && t.score !== null).map((t) => t.score!); return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null; };
  const ranked = STYLES.filter((s) => !s.ask).map((s, i) => ({ s, i, n: times(s.id), avg: avg((t) => t.style === s.id) })), best = ranked.filter((r) => r.avg !== null).sort((a, b) => b.avg! - a.avg! || a.i - b.i), fresh = ranked.filter((r) => r.avg === null).sort((a, b) => a.n - b.n || a.i - b.i);
  const hooks = HOOKS.map((h, i) => ({ h, i, avg: avg((t) => t.hook_kind === h), n: tried.filter((t) => t.hook_kind === h).length })).sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || a.n - b.n || a.i - b.i), out: { style: Style; hook: string; why: string }[] = [];
  for (let k = 0; k < n; k++) { const test = !best.length || (k + tried.length) % 3 === 2, pick = (test ? fresh.shift() ?? best[k % Math.max(1, best.length)] : best[Math.min(Math.floor(k / 2), best.length - 1)])!; out.push({ style: pick.s, hook: test || hooks[0].avg === null ? [...hooks].sort((a, b) => a.n - b.n || a.i - b.i)[k % HOOKS.length].h : hooks[k % 2].h, why: test ? "to test something new" : "because this kind did best so far" }); }
  return out;
}
export function lessons(tried: Tried[]): string[] {
  const by = (key: "style" | "hook_kind") => { const m = new Map<string, number[]>(); for (const t of tried) if (t.score !== null) m.set(t[key], [...(m.get(t[key]) ?? []), t.score]); return [...m].map(([k, v]) => ({ k, avg: v.reduce((a, b) => a + b, 0) / v.length, n: v.length })).sort((a, b) => b.avg - a.avg); };
  const s = by("style"), h = by("hook_kind"), out: string[] = [];
  if (s.length > 1 && s[0].avg > s.at(-1)!.avg * 1.25) out.push(`“${styleOf(s[0].k).name}” ads do better than “${styleOf(s.at(-1)!.k).name}” ads`);
  if (h.length > 1 && h[0].avg > h.at(-1)!.avg * 1.25) out.push(`Starting with ${h[0].k} works better than starting with ${h.at(-1)!.k}`);
  return out;
}
export const summary = (v: AdVideo) => ({ style: styleOf(v.style).name, hook: v.hook, starts_with: v.plan.hook_kind });
