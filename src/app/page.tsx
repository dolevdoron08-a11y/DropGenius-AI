import Link from "next/link";
import { StepArt } from "@/components/easy/art";
import { Orb } from "@/components/easy/orb";
import { PushLink } from "@/components/easy/parts";
import { Logo } from "@/components/frame";
import { isDemoMode } from "@/lib/env";
import { STEPS } from "@/lib/guide";
export const dynamic = "force-dynamic";
const Said = ({ me, children }: { me?: boolean; children: React.ReactNode }) => <p className={me ? "w-fit ml-auto bg-raise border border-[#2b3769] rounded-[20px] rounded-br-[8px] px-4 py-2.5" : "flex gap-3 text-[#d5dbf7]"}>{!me && <Orb size={30} />}<span>{children}</span></p>;
export default async function Home({ searchParams }: { searchParams?: Promise<{ bye?: string }> }) {
  const bye = (await searchParams)?.bye === "1";
  const demo = isDemoMode();
  return <div className="easy min-h-dvh overflow-x-clip"><header className="max-w-[1120px] mx-auto px-5 sm:px-8 pt-[calc(1.2rem+env(safe-area-inset-top))] flex items-center justify-between min-h-16"><Logo />{!demo && <Link href="/login" className="quiet inline-flex items-center">Sign in</Link>}</header>
    {bye && !demo && <p role="status" className="max-w-[1120px] mx-auto px-5 sm:px-8 pt-4 text-good">Your account and everything in it is deleted.</p>}<main className="max-w-[1120px] mx-auto px-5 sm:px-8 pb-20">
      <section className="grid lg:grid-cols-[1.15fr_1fr] items-center gap-x-10 pt-4 lg:pt-14"><div className="order-2 lg:order-1 text-center lg:text-left"><h1 className="text-[2.7rem] sm:text-[4rem] lg:text-[4.4rem] !leading-[1.02] !tracking-[-.04em]">Your own online store. I do the hard work.</h1><p className="mt-5 text-[1.15rem] text-[#c3cbef] max-w-md mx-auto lg:mx-0">Tell me what you want. I find things to sell, build the store, make the ads and send the orders.</p><div className="mt-8 max-w-[300px] mx-auto lg:mx-0"><PushLink href={demo ? "/app" : "/signup"}>Start</PushLink></div><p className="mt-4 text-soft">{demo ? "This is practice. You can't break anything." : <Link href="/login" className="underline underline-offset-4">I've been here before</Link>}</p></div><div className="order-1 lg:order-2 grid place-items-center"><span className="hidden lg:block"><Orb size={440} /></span><span className="lg:hidden"><Orb size={250} /></span></div></section>
      <section className="grid lg:grid-cols-2 items-center gap-x-16 gap-y-8 mt-20 lg:mt-28"><div><h2 className="text-[1.9rem] sm:text-[2.5rem] !tracking-[-.03em]">Just say it</h2><p className="mt-3 text-[1.1rem] text-[#c3cbef] max-w-md">Type or talk, like you would to a person. I do the work, and I ask you before I spend money or change something important.</p></div><div className="card rounded-[26px] p-6 grid gap-5" aria-label="An example of a chat"><Said me>Find me a product to sell</Said><Said>I looked at a few. This paw cleaner cup leaves you the most from each sale. Want to sell it?</Said><Said me>Yes. Make an ad for it</Said><Said>Your video is ready to watch. I won't post it until you say so.</Said></div></section>
      <section className="mt-20 lg:mt-28"><h2 className="text-[1.9rem] sm:text-[2.5rem] !tracking-[-.03em]">Six steps, and I help with every one</h2><ol className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 mt-7">{STEPS.map((s, i) => <li key={s.id} className="card rounded-[24px] p-5 sm:p-6"><StepArt id={s.id} size={84} /><h3 className="mt-4 text-[1.08rem]">{i + 1}. {s.name}</h3><p className="mt-1 text-soft text-[.96rem]">{s.line}</p></li>)}</ol></section>
      <p className="mt-16 text-center text-soft">No one can promise sales. I'll always show you the real numbers.</p></main></div>;
}
