import "server-only";
import { env } from "../env";
import { AppError, ExternalError } from "../errors";
import { callExternal } from "../http";
/** ElevenLabs. The key stays on the server: the browser only ever sends and receives sound. */
const H = () => ({ "xi-api-key": env.elevenKey! });
export async function hear(audio: Blob) {
  const f = new FormData(); f.set("model_id", "scribe_v2"); f.set("tag_audio_events", "false"); f.set("file", audio, audio.type.includes("mp4") ? "voice.mp4" : "voice.webm");
  const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: H(), body: f, signal: AbortSignal.timeout(30_000) }).catch(() => null); if (!r?.ok) { console.error("hear", r?.status); throw new ExternalError("I couldn't hear that. Try again, or type it."); }
  const j = await r.json(); return String(j.text ?? "").trim();
}
export async function speak(text: string) {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(env.elevenVoice)}/stream?output_format=mp3_44100_64`, { method: "POST", headers: { ...H(), "Content-Type": "application/json" }, body: JSON.stringify({ text, model_id: "eleven_flash_v2_5" }), signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!r?.ok || !r.body) { console.error("speak", r?.status); throw new ExternalError("My voice isn't working right now."); } return r.body;
}
export const need = (on: boolean) => { if (!on) throw new AppError("Natural voice isn't set up on this server.", 409, "voice_not_configured"); };

/** Reads an ad out loud and says when each word starts, so the words on screen can follow the voice. */
export async function readWithTimes(text: string): Promise<{ sound: Buffer; words: { at: number; end: number; text: string }[] }> {
  const j = await callExternal("ElevenLabs", `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(env.adVoice)}/with-timestamps?output_format=mp3_44100_128`, { method: "POST", safeToRepeat: false, timeoutMs: 60_000, headers: { ...H(), "Content-Type": "application/json" }, body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }) });
  const a = j?.alignment, words: { at: number; end: number; text: string }[] = []; if (!j?.audio_base64 || !a?.characters?.length) throw new ExternalError("The voice came back empty.");
  let cur = "", at = 0; a.characters.forEach((c: string, i: number) => { if (/\s/.test(c)) { if (cur) words.push({ at, end: a.character_end_times_seconds[i - 1], text: cur }); cur = ""; } else { if (!cur) at = a.character_start_times_seconds[i]; cur += c; } }); if (cur) words.push({ at, end: a.character_end_times_seconds.at(-1), text: cur });
  return { sound: Buffer.from(j.audio_base64, "base64"), words };
}
