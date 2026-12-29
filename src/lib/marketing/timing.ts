/** When everything in an ad happens. Shared by the two video makers (the server's and the phone's), so an ad looks the same from both. */
export const W = 1080, H = 1920, FPS = 30, CUT = 0.27;
export interface Word { at: number; end: number; text: string }
export function sceneTimes(l: { say: string; seconds: number | null }[]) { const len = l.map((s, n) => Math.max(1.5, (s.seconds ?? s.say.split(/\s+/).length / 2.7) + 0.32) + (n === l.length - 1 ? 1.5 : 0)), at = len.map((_, n) => len.slice(0, n).reduce((a, b) => a + b, 0)); return { len, at, total: len.reduce((a, b) => a + b, 0) }; }
/** When the first word of scene n is heard. */
export const speaks = (at: number[], n: number) => at[n] + (n ? CUT / 2 : 0.05) + 0.06;
/** Shares out the time of a sentence between its words, longer words getting more. Used when a voice doesn't report word times. */
export function spread(text: string, from: number, to: number): Word[] {
  const w = text.split(/\s+/).filter(Boolean), size = w.map((x) => 1.6 + x.length + (/[,;:]$/.test(x) ? 2.5 : /[.!?]$/.test(x) ? 4 : 0)), all = size.reduce((a, b) => a + b, 0) || 1; let t = from;
  return w.map((text, i) => { const at = t; t += (size[i] / all) * (to - from); return { at, end: t, text }; });
}
/** Up to three words at a time, never across a full stop. */
export function phrases(words: Word[]): Word[][] { const out: Word[][] = []; let cur: Word[] = []; for (const w of words) { if (cur.length && (cur.length >= 3 || cur.map((x) => x.text).join(" ").length + w.text.length > 14)) { out.push(cur); cur = []; } cur.push(w); if (/[.!?]$/.test(w.text)) { out.push(cur); cur = []; } } if (cur.length) out.push(cur); return out; }
