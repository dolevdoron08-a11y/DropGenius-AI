"use client";
import { useState } from "react";
import type { Approval } from "@/lib/types";
import { dateTime, money } from "./format";
import { Btn, Empty, Input, PageHead, Panel, Tabs, Tag, useAction, useToast } from "./ui";

const KIND = { publish_product: "Publish to store", launch_campaign: "Ad spend", place_supplier_order: "Supplier order", issue_refund: "Refund", send_customer_message: "Customer email" };
const STATE: Record<Approval["status"], [string, "plain" | "good" | "warn" | "bad" | "info"]> = { pending: ["Waiting", "warn"], approved: ["Approved", "info"], executing: ["Running", "info"], executed: ["Done", "good"], failed: ["Didn't complete", "bad"], unknown: ["Needs checking", "bad"], rejected: ["Rejected", "plain"], cancelled: ["Withdrawn", "plain"], expired: ["Expired", "plain"] };
export function Approvals({ rows, admin, userId, stopped, currency }: { rows: Approval[]; admin: boolean; userId: string; stopped: boolean; currency: string }) {
  const [tab, setTab] = useState<"open" | "history">("open"), attention = ["pending", "approved", "executing", "failed", "unknown"];
  const open = rows.filter((r) => attention.includes(r.status)), past = rows.filter((r) => !attention.includes(r.status)), list = tab === "open" ? open : past;
  return <><PageHead title="Approval Center">Publishing, ad spend, supplier orders, refunds and customer emails only happen after someone approves them here. What you see is exactly what runs.</PageHead>
    <Tabs label="Show" value={tab} onChange={setTab} items={[["open", `Needs a decision (${open.length})`], ["history", "History"]]} />
    {list.length ? <div className="grid gap-4">{list.map((a) => <Card key={a.id} a={a} admin={admin} mine={a.requested_by === userId} stopped={stopped} currency={currency} />)}</div> : <Panel><Empty title={tab === "open" ? "Nothing is waiting" : "No past requests"}>{tab === "open" ? "Requests from you, your team or the assistant show up here before anything leaves the app." : "Decisions you make are kept here."}</Empty></Panel>}</>;
}
function Card({ a, admin, mine, stopped, currency }: { a: Approval; admin: boolean; mine: boolean; stopped: boolean; currency: string }) {
  const { run, busy } = useAction(), toast = useToast(), [note, setNote] = useState(""), [l, t] = STATE[a.status], x = a.payload;
  const decide = async (decision: "approve" | "reject") => { const r = await run<Approval>("approval.decide", { id: a.id, decision, note }, { key: decision }); if (r) toast(decision === "reject" ? "Rejected. Nothing was done." : (r.result?.message ?? r.error ?? "Approved"), r.status === "failed" || r.status === "unknown"); };
  const retry = async () => { const r = await run<Approval>("approval.retry", { id: a.id }, { key: "retry" }); if (r) toast(r.result?.message ?? r.error ?? "Done", r.status !== "executed"); };
  return <section className="panel p-4 sm:p-5" aria-label={a.title}><div className="flex flex-wrap justify-between gap-3"><div className="flex flex-wrap gap-2"><Tag tone="violet">{KIND[a.action_type]}</Tag><Tag tone={t}>{a.result?.simulated ? "Simulated" : l}</Tag>{a.requested_via === "assistant" && <Tag>Asked by the assistant</Tag>}</div>{a.amount !== null && <p className="font-head text-xl font-semibold num">{money(a.amount, a.currency ?? currency)}</p>}</div>
    <h2 className="text-lg mt-3">{a.title}</h2><p className="mt-1 max-w-3xl">{a.summary}</p>
    <details className="mt-3"><summary className="text-sky w-fit">See exactly what will be sent</summary><div className="mt-3 p-4 rounded-lg bg-navy border border-line text-[.95rem] max-h-80 overflow-y-auto">
      {a.action_type === "publish_product" ? <><p className="font-semibold">{x.product.title}</p><p className="num">{money(x.product.price, currency)}</p><p className="whitespace-pre-line mt-2">{x.product.description}</p>{x.product.page?.benefits?.length > 0 && <ul className="list-disc pl-5 mt-2">{x.product.page.benefits.map((b: string) => <li key={b}>{b}</li>)}</ul>}{x.product.page?.faq?.map((f: any) => <p key={f.q} className="mt-2"><strong>{f.q}</strong><br />{f.a}</p>)}<p className="mt-2 text-soft">Search title: {x.product.seo_title ?? x.product.title}. Tags: {x.product.tags.join(", ") || "none"}.</p></>
        : a.action_type === "send_customer_message" ? <><p>To: {x.to}</p><p>Subject: {x.subject}</p><p className="whitespace-pre-line mt-2">{x.body}</p></>
        : a.action_type === "launch_campaign" ? <><p>{x.campaign.name}</p><p>{money(x.campaign.daily_budget, x.currency)} a day, planned for {x.campaign.days} days</p><p>Goal: sales. Created paused.</p></>
        : a.action_type === "issue_refund" ? <><p>Order {x.order.order_number}</p><p>{money(x.amount, a.currency ?? currency)}</p><p>Reason: {x.reason || "none given"}</p></>
        : <><p>Order {x.order.order_number} from {x.supplier.name}</p>{x.order.line_items.map((i: any, k: number) => <p key={k}>{i.quantity} × {i.title}</p>)}<p>Expected cost {money(x.order.cost_total, x.order.currency)}</p></>}</div></details>
    {a.error && <p className="mt-3 text-bad">{a.error}</p>}{a.result && <p className="mt-3">{a.result.message}. {a.result.url && <a href={a.result.url} target="_blank" rel="noopener noreferrer" className="link">Open it</a>}</p>}{a.decision_note && <p className="mt-2 text-soft">Note: {a.decision_note}</p>}
    <p className="text-soft text-sm mt-3">Requested {dateTime(a.created_at)}{a.decided_at ? `, decided ${dateTime(a.decided_at)}` : a.status === "pending" ? `, expires ${dateTime(a.expires_at)}` : ""}</p>
    {a.status === "pending" && admin && <div className="mt-4 pt-4 border-t border-line flex flex-wrap items-end gap-3"><div className="flex-1 min-w-52"><Input label="Note (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></div><Btn onClick={() => decide("reject")} busy={busy === "reject"} disabled={!!busy}>Reject</Btn><Btn kind="main" onClick={() => decide("approve")} busy={busy === "approve"} disabled={!!busy || stopped}>{stopped ? "Paused by emergency stop" : "Approve"}</Btn></div>}
    {a.status === "pending" && !admin && <p className="mt-3">Waiting for an owner or admin.</p>}
    <div className="mt-3 flex gap-2">{["failed", "approved"].includes(a.status) && admin && <Btn kind="main" onClick={retry} busy={busy === "retry"} disabled={stopped}>Try again</Btn>}{["failed", "unknown", "approved"].includes(a.status) && (admin || mine) && <Btn onClick={() => run("approval.cancel", { id: a.id }, { done: "Request closed" })}>Close request</Btn>}{a.status === "pending" && mine && !admin && <Btn onClick={() => run("approval.cancel", { id: a.id }, { done: "Request withdrawn" })}>Withdraw</Btn>}</div>
  </section>;
}
