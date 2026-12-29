import "server-only";
import { z } from "zod";
import { env } from "../env";
import { AppError } from "../errors";
/** Google's Gemini, as a second brain. It has a free level, so the app can write without paying anyone. Quick ones first: a person is waiting. The next one is tried when one is slow, busy, used up or gone. */
export const GEMINI = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen"];
const KEEP = new Set(["type", "title", "description", "properties", "required", "items", "prefixItems", "enum", "format", "minimum", "maximum", "minItems", "maxItems", "anyOf"]);
/** The parts of a JSON schema that Gemini reads. */
export function plainSchema(s: any): any {
  if (Array.isArray(s)) return s.map(plainSchema); if (!s || typeof s !== "object") return s;
  if (s.anyOf?.length === 2 && s.anyOf.some((x: any) => x.type === "null")) { const o = plainSchema(s.anyOf.find((x: any) => x.type !== "null")); return { ...o, ...(s.description ? { description: s.description } : {}), type: [o.type, "null"] }; }
  return Object.fromEntries(Object.entries(s).filter(([k]) => KEEP.has(k)).map(([k, v]) => [k, k === "properties" ? Object.fromEntries(Object.entries(v as object).map(([n, x]) => [n, plainSchema(x)])) : ["items", "anyOf", "prefixItems"].includes(k) ? plainSchema(v) : v]).filter(([k, v]) => !(["minimum", "maximum"].includes(k as string) && Math.abs(Number(v)) > 1e9)));
}
/** Four ways to ask for a fixed shape. Google wants the first, the second is for a model that can't think less, and the third is the older way. The next one is only tried when Google refuses the way of asking. */
const SHAPES: ((schema: any) => Record<string, unknown>)[] = [(schema) => ({ responseFormat: { text: { mimeType: "APPLICATION_JSON", schema } }, thinkingConfig: { thinkingLevel: "low" } }), (schema) => ({ responseFormat: { text: { mimeType: "APPLICATION_JSON", schema } } }), (schema) => ({ responseMimeType: "application/json", responseJsonSchema: schema }), () => ({ responseMimeType: "application/json" })];
async function pictures(urls: string[]) { const { fetchMedia } = await import("../marketing/files"), sharp = (await import("sharp")).default; return (await Promise.all(urls.filter((u) => u.startsWith("https://")).slice(0, 4).map(async (u) => { try { return { inlineData: { mimeType: "image/jpeg", data: (await sharp(await fetchMedia(u, 20)).resize(768, 768, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 80 }).toBuffer()).toString("base64") } }; } catch { return null; } }))).filter((x) => x !== null); }
export async function geminiJson<S extends z.ZodType>(o: { schema: S; system: string; text: string; images?: string[]; maxTokens: number }): Promise<{ data: z.infer<S>; model: string }> {
  const { $schema: _s, ...js } = z.toJSONSchema(o.schema) as Record<string, unknown>, parts = [...(await pictures(o.images ?? [])), { text: o.text }]; let last: AppError | null = null;
  const schema = plainSchema(js), ask = (model: string, shape: number) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: "POST", headers: { "x-goog-api-key": env.geminiKey!, "Content-Type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: o.system }] }, contents: [{ role: "user", parts: shape === SHAPES.length - 1 ? [...parts, { text: `Answer with JSON only, in exactly this shape: ${JSON.stringify(schema)}` }] : parts }], generationConfig: { maxOutputTokens: o.maxTokens * 2, ...SHAPES[shape](schema) } }), signal: AbortSignal.timeout(60_000) });
  for (const model of env.geminiModel ? [env.geminiModel] : GEMINI) for (let shape = 0; shape < SHAPES.length; shape++) {
    let r: Response, b: any; // slow, or the line dropped, also halfway through the answer: the next one may well answer
    try { r = await ask(model, shape); b = await r.json().catch((e) => { if (e instanceof SyntaxError) return null; throw e; }); } catch (e) { console.error("gemini", model, "no answer", (e as Error).name, String((e as any).cause?.code ?? "")); last = new AppError("Google's AI is too slow right now. Your work is safe. Try again in a minute.", 503, "ai_unreachable"); break; }
    const why = String(b?.error?.message ?? "");
    if (r.status === 429) { last = new AppError("The free AI is used up for now. Try again in a minute, or tomorrow if it keeps happening.", 503, "ai_busy"); break; } if (r.status === 404 || r.status >= 500) { last = new AppError("The AI isn't answering right now. Try again.", 503, "ai_busy"); break; }
    if (r.status === 401 || r.status === 403 || /api key/i.test(why)) throw new AppError("The AI didn't accept its key. The person who runs this app has to paste it again.", 502, "ai_auth"); if (!r.ok) { console.error("gemini", model, r.status, why.slice(0, 300)); if (r.status === 400 && /generation_?config|response_?(format|mime|json|schema)|schema|thinking/i.test(why) && shape < SHAPES.length - 1) continue; throw new AppError(`The AI couldn't do this (${r.status}). Try again.`, 502, "ai_failed"); }
    const c = b?.candidates?.[0]; if (b?.promptFeedback?.blockReason || ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST"].includes(c?.finishReason)) throw new AppError("The AI didn't want to write about this. Say it differently, or pick another product.", 422, "ai_refused"); if (c?.finishReason === "MAX_TOKENS") throw new AppError("The answer was cut off. Ask for fewer at once.", 502, "ai_truncated");
    try { return { data: o.schema.parse(JSON.parse((c?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("").replace(/^\s*```(?:json)?|```\s*$/g, ""))) as z.infer<S>, model }; } catch { last = new AppError("The AI's answer didn't have the right shape. Try again.", 502, "ai_shape"); break; }
  }
  throw last ?? new AppError("The AI isn't answering right now. Try again.", 503, "ai_busy");
}
