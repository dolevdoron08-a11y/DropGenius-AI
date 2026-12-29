import "server-only";
import { GEMINI, plainSchema } from "../ai/gemini";
import { env } from "../env";
import { AppError } from "../errors";
import { basicBrain } from "./basic";
import type { Brain } from "./run";
import { schemaOf, TOOLS } from "./tools";

const ROUNDS = 10, busy = () => new AppError("The free AI is used up for now. Try again in a minute, or tomorrow if it keeps happening.", 503, "ai_busy");
const NO = `\n\nYou can't look things up on the web in this version. If they ask for something from the web, say so and answer from what you know, saying it may be out of date.`;
/** Google's free AI with the same tools and the same limits as Claude: whatever spends, publishes or refunds still only puts a button in front of the owner. */
export const geminiBrain: Brain = async (a) => {
  const contents: any[] = a.messages.map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.text }] }));
  const tools = [{ functionDeclarations: TOOLS.map((t) => { const s = plainSchema(schemaOf(t)); return { name: t.name, description: t.description, ...(Object.keys(s.properties ?? {}).length ? { parametersJsonSchema: s } : {}) }; }) }];
  const ask = (model: string, last: boolean) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: "POST", headers: { "x-goog-api-key": env.geminiKey!, "Content-Type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: `${a.rules}${NO}\n\n${a.context}` }] }, contents, tools, toolConfig: { functionCallingConfig: { mode: last ? "NONE" : "AUTO" } }, generationConfig: { maxOutputTokens: 8000 } }), signal: AbortSignal.any([a.signal, AbortSignal.timeout(60_000)]) });
  // One model for the whole answer: each one signs its own thoughts and can't read another's. A busy one is only swapped before anything was done.
  let models = env.geminiModel ? [env.geminiModel] : [...GEMINI], used = models[0], started = false;
  for (let round = 0; round < ROUNDS; round++) {
    let b: any = null, again = 0;
    while (!b) {
      if (!models.length) throw busy(); used = models[0]; let r: Response, x: any;
      try { r = await ask(used, round === ROUNDS - 1); x = await r.json().catch((e) => { if (e instanceof SyntaxError) return null; throw e; }); } catch (e) {
        if (a.signal.aborted) throw new AppError("Stopped.", 499, "stopped"); console.error("gemini chat", used, "no answer", (e as Error).name, String((e as any).cause?.code ?? ""));
        if (!started && models.length > 1) { models = models.slice(1); continue; } if (started && !again++) continue; // asking again repeats a question, never something I did
        throw new AppError("Google's AI is too slow right now. Try again in a minute.", 503, "ai_unreachable");
      }
      const why = String(x?.error?.message ?? ""); if (r.ok) { b = x; break; }
      if (r.status === 401 || r.status === 403 || /api key/i.test(why)) throw new AppError("My key for Google's AI doesn't work. The person who set up this app has to check it.", 502, "ai_auth");
      console.error("gemini chat", used, r.status, why.slice(0, 300));
      if (started) throw r.status === 429 || r.status >= 500 ? busy() : new AppError("I got stuck. Try again.", 502, "ai_failed");
      if (r.status === 400) return basicBrain(a); // it doesn't take this question: the simple helper still can
      models = models.slice(1);
    }
    models = [used]; started = true;
    const c = b.candidates?.[0]; if (b.promptFeedback?.blockReason || ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST"].includes(c?.finishReason)) throw new AppError("I can't help with that one. Ask me something else.", 422, "ai_refused");
    const parts: any[] = c?.content?.parts ?? [], calls = parts.filter((p) => p.functionCall), words = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join(""); if (words) a.onText(words);
    if (c?.finishReason === "MAX_TOKENS") { a.onText(calls.length ? "\n\nThat was too much in one go, so I didn't finish it. Ask me for a smaller piece." : "…"); break; }
    if (!calls.length) break;
    contents.push(c.content); const back: any[] = []; // exactly as it came, with its signatures
    for (const { functionCall: f } of calls) { if (a.signal.aborted) throw new AppError("Stopped.", 499, "stopped"); const x = await a.tool(f.name, f.args ?? {}); back.push({ functionResponse: { ...(f.id ? { id: f.id } : {}), name: f.name, response: x.ok ? { result: x.text } : { error: x.text } } }); }
    contents.push({ role: "user", parts: back }); a.onText("\n\n");
  }
  return { engine: "gemini", model: used };
};
