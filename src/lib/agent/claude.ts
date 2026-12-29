import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { env } from "../env";
import { AppError } from "../errors";
import type { Brain } from "./run";
import { schemaOf, TOOLS } from "./tools";

/** US dollars per million tokens. An unknown model is counted at the highest price, so a limit is never missed. */
const PRICE: [RegExp, number, number][] = [[/haiku-5-5/, 0.5, 2.5], [/haiku/, 1, 5], [/sonnet-(5|6)/, 2, 10], [/sonnet/, 3, 15], [/opus-5-[56]/, 4, 20], [/opus/, 5, 25]];
export function costOf(model: string, u: { input_tokens?: number | null; output_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null; server_tool_use?: { web_search_requests?: number } | null }) {
  const [, i, o] = PRICE.find(([r]) => r.test(model)) ?? [null, 10, 50];
  return ((u.input_tokens ?? 0) * i + (u.cache_creation_input_tokens ?? 0) * i * 1.25 + (u.cache_read_input_tokens ?? 0) * i * 0.1 + (u.output_tokens ?? 0) * o) / 1e6 + (u.server_tool_use?.web_search_requests ?? 0) * 0.01;
}
export const explain = (e: unknown): AppError => {
  if (e instanceof AppError) return e;
  if (e instanceof Anthropic.AuthenticationError) return new AppError("My key for Claude doesn't work. The person who set up this app has to check it.", 502, "ai_auth");
  if (e instanceof Anthropic.RateLimitError) return new AppError("I'm very busy right now. Try again in a minute.", 503, "ai_busy");
  if (e instanceof Anthropic.APIUserAbortError) return new AppError("Stopped.", 499, "stopped");
  if (e instanceof Anthropic.APIConnectionError) return new AppError("I can't reach my brain right now. Try again in a moment.", 503, "ai_unreachable");
  console.error("assistant", e); return new AppError("I got stuck. Try again.", 502, "ai_failed");
};
const ROUNDS = 12;
/** Claude with the tools: it thinks, uses tools, reads the results, and carries on until the job is done. */
export const claudeBrain: Brain = async (a) => {
  const client = new Anthropic({ apiKey: env.anthropicKey, maxRetries: 2, timeout: 120_000 }), model = env.assistantModel, messages: Anthropic.MessageParam[] = a.messages.map((m) => ({ role: m.role, content: m.text }));
  const tools: Anthropic.ToolUnion[] = [{ type: "web_search_20250305", name: "web_search", max_uses: 4 }, ...TOOLS.map((t, i) => ({ name: t.name, description: t.description, input_schema: schemaOf(t), ...(i === TOOLS.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}) }))];
  let used = model;
  for (let round = 0; round < ROUNDS; round++) {
    await a.checkBudget(); const last = round === ROUNDS - 1; let r: Anthropic.Message, searching = "";
    try {
      const s = client.messages.stream({ model, max_tokens: 4000, system: [{ type: "text", text: a.rules, cache_control: { type: "ephemeral" } }, { type: "text", text: a.context }], messages, tools, ...(last ? { tool_choice: { type: "none" as const } } : {}) }, { signal: a.signal });
      s.on("text", (d) => a.onText(d)); s.on("streamEvent", (e) => { if (e.type === "content_block_start" && e.content_block.type === "server_tool_use") { searching = e.content_block.id; a.onStep({ id: searching, label: "Searching the web", state: "working" }); } if (e.type === "content_block_start" && e.content_block.type === "web_search_tool_result") a.onStep({ id: e.content_block.tool_use_id, label: "Searching the web", state: Array.isArray(e.content_block.content) ? "done" : "failed" }); });
      r = await s.finalMessage();
    } catch (e) { throw explain(e); }
    used = r.model; await a.onCost(costOf(r.model, r.usage));
    for (const b of r.content) if (b.type === "text") for (const c of b.citations ?? []) if (c.type === "web_search_result_location") a.onSource({ url: c.url, title: c.title ?? c.url });
    if (r.stop_reason === "refusal") throw new AppError("I can't help with that one. Ask me something else.", 422, "ai_refused");
    const calls = r.content.filter((b) => b.type === "tool_use");
    if (r.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: r.content as Anthropic.ContentBlockParam[] }); continue; }
    // A reply cut off in the middle of a tool call has unusable input. Don't run half an instruction.
    if (r.stop_reason === "max_tokens") { a.onText(calls.length ? "\n\nThat was too much in one go, so I didn't finish it. Ask me for a smaller piece." : "…"); break; }
    if (r.stop_reason !== "tool_use" || !calls.length) break;
    messages.push({ role: "assistant", content: r.content as Anthropic.ContentBlockParam[] }); const results: Anthropic.ToolResultBlockParam[] = [];
    for (const c of calls) { if (a.signal.aborted) throw new AppError("Stopped.", 499, "stopped"); const x = await a.tool(c.name, c.input); results.push({ type: "tool_result", tool_use_id: c.id, content: x.text, ...(x.ok ? {} : { is_error: true }) }); }
    messages.push({ role: "user", content: results }); a.onText("\n\n");
  }
  return { engine: "claude", model: used };
};
