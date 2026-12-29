import "server-only";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
/** Turns words into the sounds the free voice knows, with its own dictionary of 178,000 English words. No outside service and no guesswork by an AI. */
export const packDir = () => process.env.VOICE_PACK_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), ".data", "voice", "kokoro-int8-multi-lang-v1_0");
export const packReady = () => ["model.int8.onnx", "voices.bin", "tokens.txt", "lexicon-us-en.txt"].every((f) => existsSync(path.join(packDir(), f)));
let book: { ids: Map<string, number>; text: string } | null = null;
const open = () => (book ??= { ids: new Map(readFileSync(path.join(packDir(), "tokens.txt"), "utf8").split("\n").filter(Boolean).map((l) => { const i = l.lastIndexOf(" "); return [l.slice(0, i), Number(l.slice(i + 1))]; })), text: "\n" + readFileSync(path.join(packDir(), "lexicon-us-en.txt"), "utf8") });
const find = (w: string) => { const { text } = open(), i = text.indexOf(`\n${w} `); return i < 0 ? null : text.slice(i + w.length + 2, text.indexOf("\n", i + 1)).split(" "); };
const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" "), TENS = "x x twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
export const number = (n: number): string => n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "") : n < 1000 ? `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${number(n % 100)}` : ""}` : n < 1e6 ? `${number(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${number(n % 1000)}` : ""}` : String(n).split("").map((d) => ONES[Number(d)]).join(" ");
const LETTER: Record<string, string> = { a: "æ", b: "b", c: "k", d: "d", e: "ɛ", f: "f", g: "ɡ", h: "h", i: "ɪ", j: "ʤ", k: "k", l: "l", m: "m", n: "n", o: "ɑ", p: "p", q: "k", r: "ɹ", s: "s", t: "t", u: "ʌ", v: "v", w: "w", x: "k s", y: "i", z: "z" };
function word(w: string): string[] {
  const hit = find(w) ?? find(w.replace(/'/g, "")); if (hit) return hit;
  if (w.endsWith("'s") || (w.endsWith("s") && find(w.slice(0, -1)))) { const b = word(w.replace(/'?s$/, "")); return [...b, /[ptkfθ]$/.test(b.at(-1)!) ? "s" : "z"]; } if (w.endsWith("ing") && w.length > 5) for (const b of [w.slice(0, -3), w.slice(0, -3) + "e"]) { const x = find(b); if (x) return [...x, "ɪ", "ŋ"]; } if (w.endsWith("ed") && w.length > 4) for (const b of [w.slice(0, -2), w.slice(0, -1)]) { const x = find(b); if (x) return [...x, "d"]; }
  for (let i = w.length - 3; i >= 3; i--) { const a = find(w.slice(0, i)), b = a && find(w.slice(i)); if (a && b) return [...a, ...b]; } // two words written as one, like a brand name
  if (/[^aeiouy]{4}|^[^aeiouy]+$/.test(w) && w.length < 6) return w.split("").flatMap((c, i) => [...(i ? [" "] : []), ...(find(c) ?? [])]); return w.replace(/(.)\1/g, "$1").replace(/e$/, "").split("").flatMap((c, i) => [...(i === 0 ? ["ˈ"] : []), ...(LETTER[c] ?? "").split(" ")]).filter(Boolean);
}
export function tokensFor(text: string): number[] {
  const { ids } = open(), clean = text.normalize("NFKD").replace(/[’‘`]/g, "'").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ").replace(/%/g, " percent ").replace(/\+/g, " plus ").replace(/(\d),(?=\d{3})/g, "$1").replace(/(\d+)\.(\d+)/g, (_, a, b) => `${number(Number(a))} point ${b.split("").map((d: string) => ONES[Number(d)]).join(" ")}`).replace(/\d+/g, (n) => ` ${number(Number(n))} `).toLowerCase(), out: number[] = [];
  for (const m of clean.matchAll(/[a-z]+(?:'[a-z]+)*|[.,!?;:]|[—–]| - /g)) { const x = m[0].trim(); if (/^[a-z]/.test(x)) { if (out.length) out.push(ids.get(" ")!); for (const s of word(x)) { const id = ids.get(s) ?? (s === "ᵻ" ? ids.get("ɪ") : undefined); if (id !== undefined) out.push(id); } } else if (out.length) out.push(ids.get(/[—–-]/.test(x) ? "—" : x)!); } return out.filter((x) => x !== undefined).slice(0, 500);
}
export const styleSheet = (sid = 11) => { const b = readFileSync(path.join(packDir(), "voices.bin")), n = 510 * 256 * 4; return b.subarray(sid * n, (sid + 1) * n); };
