"use client";
/** Listening and speaking. Uses the best thing available: natural voice from the server, or what the phone or browser has built in. */
export interface Ears { /** Can it start listening again without another tap? */ handsFree: boolean; listen(onPartial: (t: string) => void, signal: AbortSignal, /** "I'm done talking": use what was heard so far. */ enough: AbortSignal): Promise<string>; close(): void }
export interface Mouth { unlock(): void; say(t: string): Promise<void>; stop(): void }
export class VoiceError extends Error {}
type Claude = { use(n: string): Promise<any> };
const claude = () => (window as unknown as { claude?: Claude }).claude;
const QUIET = 1300, NOBODY = 8000;
const DENIED = "I'm not allowed to use the microphone here. Allow it in your browser's settings, or type instead.";

function browserEars(): Ears | null {
  const R = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition; if (!R) return null;
  return { handsFree: true, close() {}, listen: (onPartial, signal, enough) => new Promise((ok, no) => {
    const r = new R(); r.lang = navigator.language || "en-US"; r.interimResults = true; r.continuous = true; let text = "", timer: ReturnType<typeof setTimeout> | undefined, over = false;
    const finish = (f: () => void) => { if (over) return; over = true; clearTimeout(timer); try { r.stop(); } catch { /* not running */ } f(); }, wait = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => finish(() => ok(text.trim())), ms); };
    r.onresult = (e: any) => { text = [...e.results].map((x: any) => x[0].transcript).join(" ").replace(/\s+/g, " "); onPartial(text.trim()); wait(QUIET); };
    r.onerror = (e: any) => finish(() => (["not-allowed", "service-not-allowed", "audio-capture"].includes(e.error) ? no(new VoiceError(DENIED)) : ok(text.trim()))); r.onend = () => finish(() => ok(text.trim())); signal.addEventListener("abort", () => finish(() => ok(""))); enough.addEventListener("abort", () => finish(() => ok(text.trim())));
    wait(NOBODY); try { r.start(); } catch { finish(() => no(new VoiceError("I couldn't start listening. Tap to try again."))); }
  }) };
}
/** Records until the person stops talking, then asks the server for the words. */
function serverEars(): Ears | null {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return null; let stream: MediaStream | null = null, audio: AudioContext | null = null;
  return { handsFree: true, close() { stream?.getTracks().forEach((t) => t.stop()); audio?.close().catch(() => {}); stream = audio = null; }, async listen(onPartial, signal, enough) {
    if (!stream) { try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch { throw new VoiceError(DENIED); } audio = new AudioContext(); } if (signal.aborted) return ""; await audio!.resume();
    const src = audio!.createMediaStreamSource(stream), an = audio!.createAnalyser(); an.fftSize = 1024; src.connect(an); const buf = new Float32Array(an.fftSize), type = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((t) => MediaRecorder.isTypeSupported(t)), rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32_000 }), parts: Blob[] = []; rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    const spoke = await new Promise<boolean>((done) => { let floor = 0.01, heard = 0, last = 0, over = false; const start = performance.now(), end = (v: boolean) => { if (over) return; over = true; clearInterval(tick); rec.onstop = () => done(v); try { rec.stop(); } catch { done(v); } };
      const tick = setInterval(() => { an.getFloatTimeDomainData(buf); const level = Math.sqrt(buf.reduce((a, x) => a + x * x, 0) / buf.length), now = performance.now(); if (now - start < 300) { floor = Math.min(0.03, Math.max(floor * 0.7, level)); return; } if (level > Math.max(0.012, floor * 2.2)) { heard += 60; last = now; if (heard > 180) onPartial("…"); } if (heard > 180 && now - last > QUIET) end(true); else if (heard <= 180 && now - start > NOBODY) end(false); else if (now - start > 60_000) end(heard > 180); }, 60); signal.addEventListener("abort", () => end(false)); enough.addEventListener("abort", () => end(heard > 0)); rec.start(); });
    src.disconnect(); if (!spoke || signal.aborted) return "";
    const r = await fetch("/api/voice/hear", { method: "POST", headers: { "Content-Type": (rec.mimeType || "audio/webm").split(";")[0] }, body: new Blob(parts), signal }).catch(() => null), j = await r?.json().catch(() => null); if (signal.aborted) return ""; if (!r?.ok) throw new VoiceError(j?.error?.message ?? "I couldn't hear that. Try again."); return String(j.data.text);
  } };
}
/** Inside Claude, where this demo can be opened, the app does the listening. It needs a tap each time. */
async function claudeEars(): Promise<Ears | null> {
  const d = await claude()?.use("dictation").catch(() => null); if (!d) return null;
  return { handsFree: false, close() { d.stop?.().catch(() => {}); }, listen: (onPartial, signal, enough) => new Promise((ok, no) => {
    let text = "", timer: ReturnType<typeof setTimeout> | undefined, over = false; const off: (() => void)[] = [], finish = async (e?: Error) => { if (over) return; over = true; clearTimeout(timer); if (!e) await d.stop().catch(() => {}); off.forEach((f) => f()); if (e) no(e); else ok(signal.aborted ? "" : text.trim()); }, wait = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => finish(), ms); };
    d.start().then(() => wait(NOBODY), (e: { code: string }) => finish(new VoiceError(e.code === "not_granted" ? DENIED : "I couldn't start listening. Tap to try again.")));
    off.push(d.onPartial((e: { text: string }) => { if (e.text) { onPartial((text + " " + e.text).trim()); wait(QUIET); } }), d.onFinal((e: { text: string }) => { text += e.text; onPartial(text.trim()); wait(QUIET); }), d.onState((e: { state: string; reason?: string }) => { if (e.state === "idle" && e.reason && e.reason !== "stopped") finish(); })); signal.addEventListener("abort", () => finish()); enough.addEventListener("abort", () => finish());
  }) };
}
function browserMouth(): Mouth | null {
  const s = window.speechSynthesis; if (!s) return null; let done: (() => void) | null = null;
  const voice = () => { const l = (navigator.language || "en").slice(0, 2), all = s.getVoices().filter((v) => v.lang.startsWith(l)); return ["natural", "premium", "enhanced", "siri", "google", "samantha"].map((n) => all.find((v) => v.name.toLowerCase().includes(n))).find(Boolean) ?? all.find((v) => v.default) ?? all[0]; };
  return { unlock() { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; s.speak(u); s.getVoices(); }, stop() { s.cancel(); done?.(); }, say: (t) => new Promise((ok) => { const u = new SpeechSynthesisUtterance(t), v = voice(), guard = setTimeout(() => end(), 4000 + t.length * 120), end = () => { clearTimeout(guard); done = null; ok(); }; if (v) { u.voice = v; u.lang = v.lang; } u.onend = u.onerror = end; done = end; s.speak(u); }) };
}
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
function serverMouth(back: Mouth | null): Mouth {
  const a = new Audio(); let done: (() => void) | null = null, turn = 0; const ready = new Map<string, Promise<string | null>>();
  const load = (t: string) => { let p = ready.get(t); if (!p) { p = fetch("/api/voice/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: t }) }).then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : null), () => null); ready.set(t, p); } return p; };
  return { unlock() { a.src = SILENT; a.play().catch(() => {}); back?.unlock(); }, stop() { turn++; a.pause(); done?.(); back?.stop(); ready.clear(); }, async say(t) { const mine = turn, url = await load(t); ready.delete(t); if (mine !== turn) return; if (!url) return back?.say(t); await new Promise<void>((ok) => { done = () => { done = null; URL.revokeObjectURL(url); ok(); }; a.onended = a.onerror = done; a.src = url; a.play().catch(() => done?.()); }); } , ...({ prepare: load } as object) } as Mouth;
}
async function claudeMouth(): Promise<Mouth | null> { const t = await claude()?.use("tts").catch(() => null); if (!t) return null; return { unlock() {}, stop() { t.stop().catch(() => {}); }, say: (x) => t.speak(x).then(() => {}, () => {}) }; }

export async function getVoice(server: boolean): Promise<{ ears: Ears | null; mouth: Mouth | null }> {
  if (claude()) { const [e, m] = await Promise.all([claudeEars(), claudeMouth()]); return { ears: e ?? browserEars(), mouth: m ?? browserMouth() }; }
  const own = browserMouth(); return server ? { ears: serverEars() ?? browserEars(), mouth: serverMouth(own) } : { ears: browserEars(), mouth: own };
}
/** Reads text aloud as it arrives, one sentence at a time. */
export function reader(m: Mouth) {
  let left = "", stopped = false, chain: Promise<void> = Promise.resolve(); const prepare = (m as Mouth & { prepare?: (t: string) => unknown }).prepare;
  const clean = (t: string) => t.replace(/\*\*|__|`|^#+\s+/gm, "").replace(/^\s*(?:[-*]|\d+\.)\s+/gm, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "the link").replace(/\s+/g, " ").trim();
  const put = (t: string) => { const c = clean(t).slice(0, 780); if (!/[\p{L}\p{N}]/u.test(c)) return; prepare?.(c); chain = chain.then(() => (stopped ? undefined : m.say(c))); };
  return { add(d: string) { left += d; for (;;) { const k = left.search(/[.!?…](?=\s)|\n/); if (k < 0 || (k < 25 && !left.slice(k).includes("\n") && left.length < 60)) break; put(left.slice(0, k + 1)); left = left.slice(k + 1); } }, async finish() { put(left); left = ""; await chain; }, stop() { stopped = true; left = ""; m.stop(); } };
}
