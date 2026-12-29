"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { AccountInfo } from "@/lib/account";
import { callAction, formData, Icon, Input, Modal, Password } from "../ui";
import { Helper, Oops, Push, PushLink, useDo } from "./parts";

function Part({ icon, title, now, open, children }: { icon: string; title: string; now: ReactNode; open?: boolean; children: ReactNode }) {
  return <details className="card rounded-[22px] group" open={open}><summary className="flex items-center gap-4 p-5 cursor-pointer list-none [&::-webkit-details-marker]:hidden"><span className="grid place-items-center w-11 h-11 rounded-[13px] bg-raise text-lilac flex-none"><Icon name={icon} /></span><span className="flex-1 min-w-0"><strong className="block text-[1.08rem]">{title}</strong><span className="block text-soft break-words">{now}</span></span><Icon name="right" className="text-soft transition-transform group-open:rotate-90" /></summary><div className="px-5 pb-6">{children}</div></details>;
}
export function Account({ info, plan, stores }: { info: AccountInfo | null; plan: string; stores: string[] }) {
  if (!info) return <div className="max-w-xl mx-auto"><h1 className="text-[2rem] sm:text-[2.5rem] mb-5">My account</h1><Helper>This is the practice version, so nobody has to sign in. In the real app, you change your name, email and password here.</Helper><div className="mt-7"><PushLink href="/app">Keep practising</PushLink></div></div>;
  return <div className="max-w-xl mx-auto"><h1 className="text-[2rem] sm:text-[2.5rem] mb-5">My account</h1><div className="grid gap-3.5">
    <Name info={info} /><Email info={info} /><Pass info={info} /><Devices />
    <Link href="/app/advanced/settings?tab=plan" className="card rounded-[22px] p-5 flex items-center gap-4"><span className="grid place-items-center w-11 h-11 rounded-[13px] bg-raise text-lilac"><Icon name="coin" /></span><span className="flex-1"><strong className="block text-[1.08rem]">My plan</strong><span className="text-soft">{plan}</span></span><Icon name="right" className="text-soft" /></Link>
    <Copy /><form action="/auth/signout" method="post"><button className="push plain w-full mt-2"><Icon name="out" />Sign out</button></form><Remove info={info} stores={stores} /></div></div>;
}
const Done = ({ text }: { text: string }) => text ? <p role="status" className="mt-4 text-good">{text}</p> : null;
function Name({ info }: { info: AccountInfo }) {
  const { go, busy, error } = useDo(), [ok, setOk] = useState("");
  return <Part icon="user" title="My name" now={info.name}><form className="grid gap-4" onSubmit={(e) => { const f = formData(e); setOk(""); go(() => callAction("account.name", { name: f.name })).then((r) => r && setOk("Saved.")); }}><Input label="Name" name="name" defaultValue={info.name} required maxLength={60} autoComplete="name" /><Push type="submit" busy={busy}>Save</Push></form><Done text={ok} /><Oops text={error} /></Part>;
}
const NoPass = () => <><p>You sign in with Google, so there&rsquo;s no password here. You can add one: we send a link to your email.</p><div className="mt-4"><PushLink kind="plain" href="/reset">Add a password</PushLink></div></>;
function Email({ info }: { info: AccountInfo }) {
  const { go, busy, error } = useDo(), [ok, setOk] = useState("");
  return <Part icon="send" title="My email" now={info.newEmail ? `${info.email}, changing to ${info.newEmail}` : info.email} open={!!info.newEmail}>{info.newEmail && <p className="attn rounded-[16px] px-4 py-3 mb-4">Open the link we sent to {info.newEmail}. We may also ask on your old address. Until then you sign in with {info.email}.</p>}
    {info.password ? <form className="grid gap-4" onSubmit={(e) => { const f = formData(e); setOk(""); go(() => callAction<{ waiting: boolean }>("account.email", { email: f.email, password: f.password })).then((r) => r && setOk(r.waiting ? "Check your inbox. Your email changes after you open the link." : "Your email is changed.")); }}><Input label="New email" name="email" type="email" required autoComplete="email" /><Password label="Your password" name="password" autoComplete="current-password" /><Push type="submit" busy={busy}>Change my email</Push></form> : <NoPass />}<Done text={ok} /><Oops text={error} /></Part>;
}
function Pass({ info }: { info: AccountInfo }) {
  const { go, busy, error } = useDo(), [ok, setOk] = useState("");
  return <Part icon="shield" title="My password" now={info.password ? "Hidden" : "Not set"}>{info.password ? <form className="grid gap-4" onSubmit={(e) => { const form = e.currentTarget, f = formData(e); setOk(""); go(() => callAction<{ others: boolean }>("account.password", { now: f.now, next: f.next })).then((r) => { if (r) { form.reset(); setOk(r.others ? "Your password is changed. All other devices are signed out." : "Your password is changed. I couldn't sign out your other devices, so press that button below."); } }); }}><Password label="Password now" name="now" autoComplete="current-password" /><Password label="New password" name="next" autoComplete="new-password" minLength={10} hint="At least 10 characters" /><Push type="submit" busy={busy}>Change my password</Push></form> : <NoPass />}<Done text={ok} /><Oops text={error} /></Part>;
}
function Devices() {
  const { go, busy, error } = useDo(), [ok, setOk] = useState("");
  return <Part icon="out" title="Other devices" now="Lost a phone, or used someone's computer?"><p>I sign out every phone and computer except this one.</p><div className="mt-4"><Push kind="plain" busy={busy} onClick={() => go(() => callAction("account.signout_others")).then((r) => r && setOk("Done. Other devices stop working within an hour."))}>Sign out other devices</Push></div><Done text={ok} /><Oops text={error} /></Part>;
}
function Copy() {
  const { go, busy, error } = useDo(), [ok, setOk] = useState("");
  const get = () => go(async () => { const r = await fetch("/api/account/export", { method: "POST" }); if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? "That didn't work. Try again."); const u = URL.createObjectURL(await r.blob()), a = document.createElement("a"); a.href = u; a.download = "dropgenius-my-data.json"; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10_000); return true; }).then((r) => r && setOk("Your copy is downloaded."));
  return <Part icon="box" title="A copy of my data" now="Products, orders and everything else"><p>You get one file with everything I keep for you. Passwords and keys aren&rsquo;t in it. It has your customers&rsquo; details, so keep it safe.</p><div className="mt-4"><Push kind="plain" busy={busy} onClick={get}>Download my copy</Push></div><Done text={ok} /><Oops text={error} /></Part>;
}
function Remove({ info, stores }: { info: AccountInfo; stores: string[] }) {
  const { go, busy, error } = useDo(), [ask, setAsk] = useState(false);
  return <div className="text-center"><button className="quiet" onClick={() => setAsk(true)}>Delete my account</button><Modal open={ask} onClose={() => setAsk(false)} title="Delete your account?"><div className="text-left"><p>This deletes your account and everything in it{stores.length ? `: ${stores.join(", ")}` : ""}. <strong>You can&rsquo;t undo it.</strong></p><ul className="list-disc pl-5 mt-3 grid gap-1.5 text-soft"><li>I turn off the paid ads I started.</li><li>Your Shopify store stays, and you still pay Shopify for it.</li><li>Orders already bought from your seller still arrive, but I won&rsquo;t send the tracking number any more.</li></ul>
    <form className="grid gap-4 mt-5" onSubmit={(e) => { const f = formData(e); go(() => callAction("account.delete", { email: f.email, password: f.password })).then((r) => { if (r) location.href = "/?bye=1"; }); }}><Input label="Type your email" name="email" type="email" required autoComplete="off" placeholder={info.email} />{info.password && <Password label="Your password" name="password" autoComplete="current-password" />}<Push kind="stop" type="submit" busy={busy}>Delete it for good</Push><Push kind="plain" onClick={() => setAsk(false)}>No, keep my account</Push></form><Oops text={error} /></div></Modal></div>;
}
