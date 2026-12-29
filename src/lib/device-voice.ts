import { spread, type Word } from "./marketing/timing";
/** The free voice on this device: Adam, raised 5.8 semitones, 1.1 times normal speed, a little clearer. The same recipe as the server's own voice. */
const UP = 2 ** (5.8 / 12), SPEED = 1.1 / UP, RATE = 44100;
const mem = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private window */ } } };
const small = () => /Mobi|Android|iPhone|iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
/** On unless switched off. A phone starts with it off, because it's a 120 MB download and a small phone may not have room for it. */
export const voiceOn = () => (mem.get("dg_voice") ?? (small() ? "off" : "on")) === "on";
export const setVoice = (on: boolean) => { mem.set("dg_voice", on ? "on" : "off"); if (on) mem.set("dg_voice_trying", null); };
/** If the page died while the voice was starting, this device is too small for it. It isn't tried again until someone switches it on again. */
export const voiceDied = () => mem.get("dg_voice_trying") === "1";

let worker: Worker | null = null, next = 1; const waiting = new Map<number, { ok: (x: Float32Array | null) => void; no: (e: Error) => void }>(); let load: ((x: number) => void) | null = null;
function ask(tokens: number[] | null): Promise<Float32Array | null> {
  if (!worker) { worker = new Worker("/voice/worker.js", { type: "module" }); worker.onmessage = ({ data: d }) => { if (d.load !== undefined) return load?.(d.load); const w = waiting.get(d.id); waiting.delete(d.id); if (d.error) w?.no(new Error(d.error)); else w?.ok(d.pcm ?? null); }; worker.onerror = (e) => { e.preventDefault(); for (const w of waiting.values()) w.no(new Error("voice")); waiting.clear(); worker?.terminate(); worker = null; }; }
  const id = next++; return new Promise((ok, no) => { waiting.set(id, { ok, no }); worker!.postMessage({ id, tokens, speed: SPEED }); });
}
/** Frees its memory again. */
export const restVoice = () => { worker?.terminate(); worker = null; waiting.clear(); };
export async function warmVoice(at: (x: number) => void) { load = at; mem.set("dg_voice_trying", "1"); try { await ask(null); } finally { load = null; mem.set("dg_voice_trying", null); } }
export async function sayIt(text: string, tokens: number[]): Promise<{ sound: AudioBuffer; seconds: number; words: Word[] }> {
  mem.set("dg_voice_trying", "1"); let x: Float32Array; try { x = (await ask(tokens))!; } finally { mem.set("dg_voice_trying", null); }
  let a = 0, b = x.length - 1; while (a < b && Math.abs(x[a]) < 0.012) a++; while (b > a && Math.abs(x[b]) < 0.012) b--; if (b - a < 2400) throw new Error("silent"); x = x.slice(Math.max(0, a - 200), Math.min(x.length, b + 1800));
  const from = new AudioBuffer({ length: x.length, sampleRate: Math.round(24000 * UP), numberOfChannels: 1 }); from.copyToChannel(x as Float32Array<ArrayBuffer>, 0); const o = new OfflineAudioContext(1, Math.ceil(from.duration * RATE), RATE), s = o.createBufferSource(); s.buffer = from;
  const hp = o.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 75; const bass = o.createBiquadFilter(); bass.type = "lowshelf"; bass.frequency.value = 140; bass.gain.value = -0.6; const clear = o.createBiquadFilter(); clear.type = "peaking"; clear.frequency.value = 3400; clear.Q.value = 0.9; clear.gain.value = 1.8; const c = o.createDynamicsCompressor(); c.threshold.value = -18; c.ratio.value = 2.2; c.attack.value = 0.006; c.release.value = 0.09; s.connect(hp).connect(bass).connect(clear).connect(c).connect(o.destination); s.start();
  const sound = await o.startRendering(); return { sound, seconds: sound.duration, words: spread(text, 0.01, sound.duration - 0.06) };
}
