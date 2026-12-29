"use client";
import type { Asset, InsightContent } from "@/lib/types";
import { dateTime } from "./format";
import { Btn, ByTag, ConfirmBtn, Panel, useAction } from "./ui";
export function SampleActions({ has }: { has: boolean }) {
  const { run, busy } = useAction();
  return has ? <ConfirmBtn kind="line" busy={!!busy} title="Remove all sample data?" body="This deletes every product, order, supplier, campaign and task marked as sample. Your own data stays." confirm="Remove sample data" onConfirm={() => run("sample.clear", {}, { done: "Sample data removed" })}>Remove sample data</ConfirmBtn> : null;
}
export function ReviewPanel({ review }: { review: Asset | null }) {
  const { run, busy } = useAction(), items = (review?.content as InsightContent | undefined)?.items ?? [];
  return <Panel title="Business review" note={review ? <span className="inline-flex gap-2 items-center flex-wrap mt-1">{dateTime(review.created_at)} <ByTag provider={review.provider} /></span> : "Suggestions based on your own numbers"} actions={<Btn busy={!!busy} onClick={() => run("ai.review", {}, { done: "Review ready" })}>{review ? "Review again" : "Review my business"}</Btn>}>
    {items.length ? <ol className="grid gap-4">{items.map((i) => <li key={i.title}><h3 className="text-base">{i.title}</h3><p>{i.detail}</p><p className="text-soft text-sm mt-0.5">Based on: {i.based_on}</p></li>)}</ol> : <p className="text-soft">Get a short list of what to fix first, with the figures behind each suggestion.</p>}
  </Panel>;
}
