import "server-only";
import { existsSync } from "node:fs";
import path from "node:path";
import { env, voiceConfigured } from "../env";
import { readWithTimes } from "../integrations/voice";
import { packDir } from "./sounds";
import { run, spread, toPcm, type Voice } from "./render";

/**
 * The voice in the ads. ElevenLabs when a key is set. Otherwise a free voice that runs on this machine (Kokoro, Apache 2.0),
 * once "npm run voice" has downloaded it. With neither, the ad has music and words on screen, and says so.
 */
const model = (): string => (existsSync(path.join(dir(), "model.onnx")) ? "model.onnx" : "model.int8.onnx");
const dir = (): string => { if (process.env.VOICE_DIR) return process.env.VOICE_DIR; const big = path.join(/* turbopackIgnore: true */ process.cwd(), ".data", "voice", "kokoro-multi-lang-v1_0"); return existsSync(big) ? big : packDir(); };
export const voiceKind = (): "eleven" | "local" | null => (voiceConfigured() ? "eleven" : existsSync(path.join(dir(), model())) && existsSync(path.join(dir(), "voices.bin")) ? "local" : null);
export const voiceName = () => ({ eleven: "ElevenLabs", local: "the free built-in voice", none: "no voice" })[voiceKind() ?? "none"];
// Adam, raised 5.8 semitones, 1.1 times normal speed, a little more clarity.
const LOCAL = { sid: 11, speed: 1.1, raise: 5.8, polish: "highpass=f=75,bass=g=-0.6:f=140,equalizer=f=3400:t=q:w=0.9:g=1.8,acompressor=threshold=0.12:ratio=2.2:attack=6:release=90:makeup=1.3" };
let engine: any = null;
async function local(text: string): Promise<Voice> {
  const d = dir(), f = (n: string) => path.join(d, n);
  if (!engine) { const s = (await import("sherpa-onnx-node")).default as any; engine = new s.OfflineTts({ model: { kokoro: { model: f(model()), voices: f("voices.bin"), tokens: f("tokens.txt"), dataDir: f("espeak-ng-data"), dictDir: f("dict"), lexicon: f("lexicon-us-en.txt") }, numThreads: 2, provider: "cpu" }, maxNumSentences: 1 }); }
  const k = 2 ** (LOCAL.raise / 12), g = await (engine.generateAsync ? engine.generateAsync({ text, sid: LOCAL.sid, speed: LOCAL.speed / k, enableExternalBuffer: false }) : engine.generate({ text, sid: LOCAL.sid, speed: LOCAL.speed / k, enableExternalBuffer: false })), x = g.samples as Float32Array;
  let a = 0, b = x.length - 1; while (a < b && Math.abs(x[a]) < 0.012) a++; while (b > a && Math.abs(x[b]) < 0.012) b--; const cut = x.slice(Math.max(0, a - 200), Math.min(x.length, b + 1800));
  const pcm = await run(["-f", "f32le", "-ar", String(Math.round(g.sampleRate * k)), "-ac", "1", "-i", "-", "-af", `aresample=44100,${LOCAL.polish}`, "-f", "s16le", "-ar", "44100", "-ac", "1", "-"], { input: Buffer.from(cut.buffer, cut.byteOffset, cut.byteLength), timeoutMs: 60_000 }), seconds = pcm.length / 2 / 44100;
  return { pcm, seconds, words: spread(text, 0.01, seconds - 0.06) };
}
export async function narrate(text: string): Promise<Voice | null> {
  const kind = voiceKind(); if (!kind || !text.trim()) return null; if (kind === "local") return local(text);
  const r = await readWithTimes(text), pcm = await toPcm(r.sound); return { pcm, seconds: Math.max(pcm.length / 2 / 44100, r.words.at(-1)?.end ?? 0), words: r.words };
}
export const voiceId = () => (voiceKind() === "eleven" ? env.adVoice : voiceKind() ? "built-in" : null);
