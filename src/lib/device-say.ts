import { restVoice, sayIt, voiceDied, voiceOn, warmVoice } from "./device-voice";
import type { Kit } from "./marketing/phone";
import type { Word } from "./marketing/timing";
import type { Spoken } from "./phone-video";
export const packVoiceDied = voiceDied;
/** The spoken lines, from ElevenLabs when its key is set, or else from the free voice on this device. If one line fails, the whole ad goes without a voice: one silent line would sound broken. */
export async function sayWith(kit: Kit, get: (p: string) => Promise<Response>, at: (x: number, what: string) => void): Promise<{ lines: (Spoken | null)[]; by: string | null }> {
  const none = { lines: kit.scenes.map(() => null), by: null }, N = kit.scenes.length, lines: Spoken[] = [];
  if (kit.voice === "eleven") { let ok = true; for (let n = 0; n < N; n++) { at(n / N, "Recording the voice"); const a = (await (await get(`voice-${n}`)).json()) as { pcm: string; seconds: number; words: Word[] } | null; if (!a) { ok = false; break; } const raw = Uint8Array.from(atob(a.pcm), (c) => c.charCodeAt(0)), x = new Int16Array(raw.buffer, 0, raw.length >> 1), sound = new AudioBuffer({ length: Math.max(1, x.length), sampleRate: 44100, numberOfChannels: 1 }), ch = sound.getChannelData(0); for (let k = 0; k < x.length; k++) ch[k] = x[k] / 32768; lines.push({ sound, seconds: a.seconds, words: a.words }); } if (ok) return { lines, by: "ElevenLabs" }; lines.length = 0; } // it didn't work: the free one takes over
  if (!kit.free || !voiceOn() || voiceDied()) return none;
  try { at(0, "Getting the voice ready"); await warmVoice((x) => at(x * 0.5, "Getting the voice, one time only")); for (let n = 0; n < N; n++) { at(0.5 + (0.5 * n) / N, "Recording the voice"); lines.push(await sayIt(kit.scenes[n].say, (await (await get(`say-${n}`)).json()) as number[])); } return { lines, by: "the free voice" }; } catch (e) { console.warn("voice", e); return none; } finally { restVoice(); }
}
