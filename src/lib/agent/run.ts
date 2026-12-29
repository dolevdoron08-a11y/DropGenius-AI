import "server-only";
import { settings } from "../autopilot/engine";
import { log, reserve, type Ctx } from "../context";
import { aiConfigured, claudeConfigured } from "../env";
import { AppError } from "../errors";
import { period, PLANS } from "../plans";
import type { ChatCard, ChatMessage, ChatStep } from "../types";
import { basicBrain } from "./basic";
import { claudeBrain } from "./claude";
import { geminiBrain } from "./gemini";
import { context, RULES } from "./prompt";
import { dayIn } from "./sales";
import { runTool, TOOLS, type Turn } from "./tools";

export type ChatEvent = { t: "chat"; id: string; title: string } | { t: "text"; d: string } | { t: "step"; step: ChatStep } | { t: "card"; card: ChatCard } | { t: "done"; message: ChatMessage } | { t: "error"; message: string; code: string };
export interface BrainInput {
  ctx: Ctx; rules: string; context: string; messages: { role: "user" | "assistant"; text: string }[]; signal: AbortSignal; voice: boolean;
  onText(d: string): void; onStep(s: ChatStep): void; onSource(s: { url: string; title: string }): void; onCost(usd: number): Promise<void>; checkBudget(): Promise<void>;
  tool(name: string, input: unknown): Promise<{ ok: boolean; text: string; result: unknown }>; turn: Turn;
}
export type Brain = (a: BrainInput) => Promise<{ engine: "claude" | "gemini" | "basic"; model: string | null }>;
const UNITS = 10_000, NO_LIMIT = 2_000_000_000; // usage is counted in hundredths of a cent
export async function spentThisMonth(ctx: Ctx) { const [c] = await ctx.root.list("usage_counters", { eq: { metric: "chat_cost", period: period() }, limit: 1 }); return (c?.used ?? 0) / UNITS; }

/** What the model is told about earlier turns: the words, plus what the tools found, clearly marked as data. */
export function recall(rows: ChatMessage[]) {
  const out: { role: "user" | "assistant"; text: string }[] = []; let carry = "";
  for (const m of rows.slice(-24)) {
    if (m.role === "user") { out.push({ role: "user", text: (carry ? `<earlier_tool_results>\n${carry}\n</earlier_tool_results>\n\n` : "") + m.text }); carry = ""; continue; }
    if (m.text.trim()) out.push({ role: "assistant", text: m.text });
    const pressed = m.cards.flatMap((c) => c.type === "confirm" && c.done ? [`${c.ask} The owner pressed ${c.done === "no" ? "no. Nothing was done." : c.done === "yes" ? "yes. It worked." : `yes, but it failed: ${c.say ?? ""}`}`] : c.type === "approval" && c.approval && c.approval.status !== "pending" ? [`${c.approval.title}: the owner's answer led to "${c.approval.status}". ${c.approval.result?.message ?? c.approval.error ?? ""}`] : []);
    carry = [m.notes, ...pressed].filter(Boolean).join("\n").slice(-9000);
  }
  // Keep the newest words when a conversation gets long. It has to start with the person speaking.
  let size = 0, i = out.length; while (i > 0 && (size += out[i - 1].text.length) < 60_000) i--; while (i < out.length && out[i].role !== "user") i++;
  return out.slice(i);
}
const strip = (c: ChatCard): ChatCard => (c.type === "approval" ? { type: "approval", id: c.id } : c);
/** Puts today's state back on approval cards, so an old chat never shows a stale question. */
export async function fill(ctx: Ctx, rows: ChatMessage[]) {
  const ids = [...new Set(rows.flatMap((m) => m.cards.flatMap((c) => (c.type === "approval" ? [c.id] : []))))]; if (!ids.length) return rows;
  const found = await ctx.db.list("approvals", { in: { id: ids }, limit: 200 }); return rows.map((m) => ({ ...m, cards: m.cards.flatMap((c): ChatCard[] => { if (c.type !== "approval") return [c]; const approval = found.find((a) => a.id === c.id); return approval ? [{ ...c, approval }] : []; }) }));
}
export const openChat = async (ctx: Ctx, id: string) => { const c = await ctx.db.get("chats", id); if (!c || c.user_id !== ctx.user.id) throw new AppError("That chat isn't here any more.", 404, "not_found"); return c; };
export const messagesOf = async (ctx: Ctx, id: string) => fill(ctx, (await ctx.db.list("chat_messages", { eq: { chat_id: id }, limit: 200 })).reverse());

export async function runChat(ctx: Ctx, i: { chat_id?: string | null; text: string; voice?: boolean; from?: string }, emit: (e: ChatEvent) => void, signal: AbortSignal, brain: Brain = claudeConfigured() ? claudeBrain : aiConfigured() ? geminiBrain : basicBrain): Promise<void> {
  const cap = PLANS[ctx.plan].chatUsd, budget = async () => { if ((await spentThisMonth(ctx)) >= cap) throw new AppError(`I've used all of this month's thinking time on the ${PLANS[ctx.plan].name} plan. It starts again on the 1st.`, 429, "budget"); };
  await budget(); const refund = await reserve(ctx, "chat");
  const chat = i.chat_id ? await openChat(ctx, i.chat_id) : await ctx.sys.insert("chats", { user_id: ctx.user.id, title: i.text.replace(/\s+/g, " ").slice(0, 60), is_demo: ctx.demo }); emit({ t: "chat", id: chat.id, title: chat.title });
  const before = i.chat_id ? await messagesOf(ctx, chat.id) : []; await ctx.sys.insert("chat_messages", { chat_id: chat.id, user_id: ctx.user.id, role: "user", text: i.text, is_demo: ctx.demo });
  let text = "", cost = 0, notes = "", failed: AppError | null = null, by: Awaited<ReturnType<Brain>> = { engine: brain === basicBrain ? "basic" : brain === geminiBrain ? "gemini" : "claude", model: null }; const steps: ChatStep[] = [], cards: ChatCard[] = [], sources = new Map<string, string>();
  const step = (s: ChatStep) => { const k = steps.findIndex((x) => x.id === s.id); if (k < 0) steps.push(s); else steps[k] = s; emit({ t: "step", step: s }); };
  const turn: Turn = { author: brain === basicBrain ? "demo" : brain === geminiBrain ? "gemini" : "claude", card(c) { cards.push(c); emit({ t: "card", card: c }); } }, s = await settings(ctx);
  try {
    by = await brain({
      ctx, rules: RULES, context: context(ctx, { voice: i.voice, from: i.from, today: `${new Date().toLocaleDateString("en-US", { weekday: "long", timeZone: s.time_zone })}, ${dayIn(s.time_zone, new Date())}` }), messages: recall([...before, { role: "user", text: i.text, cards: [], steps: [], notes: "" } as unknown as ChatMessage]), signal, voice: !!i.voice, turn, checkBudget: budget,
      onText(d) { if (!text && !d.trim()) return; text += d; emit({ t: "text", d }); }, onStep: step, onSource: (x) => { if (/^https?:\/\//.test(x.url)) sources.set(x.url, x.title); },
      async onCost(usd) { cost += usd; await ctx.root.consumeUsage("chat_cost", Math.max(1, Math.ceil(usd * UNITS)), NO_LIMIT); },
      async tool(name, input) {
        const t = TOOLS.find((x) => x.name === name), id = `s${steps.length + 1}`, label = t?.label ?? name; step({ id, label, state: "working" });
        const r = await runTool(ctx, name, input, turn), json = JSON.stringify(r.result) ?? "null", err = !r.ok ? String((r.result as { error?: string })?.error ?? "") : ""; step({ id, label, state: r.ok ? "done" : "failed", ...(err ? { detail: err.slice(0, 200) } : {}) });
        notes += `${name}(${JSON.stringify(input ?? {}).slice(0, 300)}) -> ${json.slice(0, 1800)}\n`;
        return { ok: r.ok, result: r.result, text: json.length > 24_000 ? json.slice(0, 24_000) + " …cut short: ask for less" : json };
      },
    });
  } catch (e) { if (!(e instanceof AppError)) console.error("assistant run", e); failed = e instanceof AppError ? e : new AppError("I got stuck. Try again.", 500, "failed"); }
  if (sources.size) turn.card({ type: "sources", items: [...sources].slice(0, 6).map(([url, title]) => ({ url, title: title.slice(0, 140) })) });
  text = text.replace(/\n{3,}/g, "\n\n").trim(); if (failed && failed.code !== "stopped" && !steps.length && !text) await refund();
  // What was really done stays on record even if the words stopped halfway.
  if (text || steps.length || !failed) {
    if (!text) text = failed ? (failed.code === "stopped" ? "I stopped. What's ticked above is done." : "I couldn't finish. What's ticked above is done.") : steps.some((x) => x.state === "done") ? "Done." : "I'm not sure what to say to that. Try asking another way.";
    const m = await ctx.sys.insert("chat_messages", { chat_id: chat.id, user_id: ctx.user.id, role: "assistant", text, steps, cards: cards.map(strip), notes: notes.slice(0, 12_000), engine: by.engine, model: by.model, cost_usd: Math.round(cost * 1e6) / 1e6, is_demo: ctx.demo }); await ctx.sys.update("chats", chat.id, { title: chat.title });
    if (steps.some((x) => x.state === "done")) await log(ctx, "assistant.turn", `Asked your helper: “${i.text.slice(0, 120)}”`, { actor_type: "assistant", is_demo: ctx.demo, metadata: { chat_id: chat.id, steps: steps.map((x) => `${x.label}: ${x.state}`), cost_usd: m.cost_usd } });
    emit({ t: "done", message: { ...m, cards } });
  }
  if (failed && failed.code !== "stopped") emit({ t: "error", message: failed.message, code: failed.code });
}
