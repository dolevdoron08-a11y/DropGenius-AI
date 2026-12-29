import { existsSync, statSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { StepArt } from "@/components/easy/art";
import { Orb } from "@/components/easy/orb";
import { Logo } from "@/components/frame";
export const metadata: Metadata = { title: "Download" };
export const dynamic = "force-dynamic";
const FILES = { win: { file: "DropGenius-AI-Setup.exe", name: "Windows", needs: "Windows 10 or 11", steps: ["Open the file you downloaded.", "If Windows shows a blue box, press More info, then Run anyway. It says this because the app is new and isn't signed.", "Sign in with the same email as on your phone."] }, mac: { file: "DropGenius-AI.dmg", name: "Mac", needs: "macOS 13.3 or newer", steps: ["Open the file and drag DropGenius AI into Applications.", "Open the app once. Your Mac will say it can't check it. Press Done.", "Open System Settings, then Privacy & Security. Scroll down and press Open Anyway.", "Sign in with the same email as on your phone."] } } as const;
const size = (f: string) => { const p = path.join(/* turbopackIgnore: true */ process.cwd(), "public", "get", f); return existsSync(p) ? `${Math.max(1, Math.round(statSync(p).size / 1e6))} MB` : null; };
export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const ua = (await headers()).get("user-agent") ?? "", mail = (await searchParams).from === "email", mac = /Macintosh/.test(ua), order = (mac ? ["mac", "win"] : ["win", "mac"]) as ("win" | "mac")[], [a, b] = order.map((k) => ({ k, ...FILES[k], size: size(FILES[k].file) }));
  const Steps = ({ of }: { of: typeof a }) => <ol className="grid gap-3 mt-4">{of.steps.map((s, i) => <li key={s} className="flex gap-4"><span className="flex-none w-8 h-8 rounded-full bg-raise grid place-items-center font-semibold num">{i + 1}</span><span className="pt-0.5">{s}</span></li>)}</ol>;
  return <div className="easy min-h-dvh overflow-x-clip"><header className="max-w-[1000px] mx-auto px-5 sm:px-8 pt-[calc(1.2rem+env(safe-area-inset-top))] min-h-16 flex items-center"><Logo /></header><main className="max-w-[1000px] mx-auto px-5 sm:px-8 pb-20">
    {mail && <p role="status" className="attn rounded-[20px] p-4 mt-6 font-semibold">Your email should be confirmed now. Go back to the DropGenius app and sign in.</p>}
    <section className="grid md:grid-cols-[1.25fr_1fr] items-center gap-10 pt-8 md:pt-16"><div><h1 className="text-[2.6rem] sm:text-[3.8rem] !leading-[1.04] !tracking-[-.04em]">DropGenius on your computer</h1><p className="mt-5 text-[1.15rem] text-[#c3cbef] max-w-md">Your store, your orders and free video ads, in an app of their own.</p>
      {a.size ? <div className="mt-8"><a href={`/get/${a.file}`} download className="push !w-auto !inline-flex px-10">Download for {a.name}</a><p className="mt-3 text-soft">{a.needs}, {a.size}, free</p></div> : <p className="mt-8 font-semibold">The {a.name} app isn't ready yet.</p>}
      {b.size && <p className="mt-4"><a href={`/get/${b.file}`} download className="link">Download for {b.name}</a> <span className="text-soft">({b.needs}, {b.size})</span></p>}</div><div className="hidden md:grid place-items-center"><Orb size={260} /></div></section>
    {a.size && <section className="card rounded-[26px] p-6 sm:p-8 mt-14 max-w-2xl"><h2 className="text-[1.4rem]">How to put it on your {a.k === "mac" ? "Mac" : "computer"}</h2><Steps of={a} /></section>}
    {b.size && <details className="mt-5 max-w-2xl"><summary className="fold">How to do it on {b.k === "mac" ? "a Mac" : "Windows"}</summary><Steps of={b} /></details>}
    <section className="mt-10 max-w-2xl flex items-center gap-5"><StepArt id="shop" size={72} /><p><strong className="block">On a phone, you don't download anything.</strong><span className="text-soft">Open this same address in your phone's browser.</span></p></section>
    <p className="mt-10 text-soft">Can't install apps on this computer? <a className="link" href="/desktop?web=1">Use it in the browser</a></p></main></div>;
}
