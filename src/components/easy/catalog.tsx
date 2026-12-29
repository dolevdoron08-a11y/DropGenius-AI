"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { usd } from "@/lib/autopilot/rules";
import type { Product } from "@/lib/types";
import { callAction, Icon, Spinner } from "../ui";
import { KindArt } from "./art";
import { SellerForm } from "./auto";
import { Helper, Oops, Push, PushLink, useDo } from "./parts";

/** Before there's a seller: what it is, why it's needed, and the box for the key, all in one place. */
export function ConnectProducts({ canSay, web }: { canSay: boolean; web: boolean }) {
  const { router } = useDo();
  return <div className="max-w-xl mx-auto"><h1 className="text-[2rem] sm:text-[2.5rem] !leading-[1.12] mt-3 mb-5">Connect dropshipping products</h1><Helper>Connect CJdropshipping, and you can pick from their real products here. They keep them and send them to your customers.</Helper><SellerForm canSay={canSay} onDone={() => router.refresh()} />{web && <p className="mt-8 text-center"><Link href="/app/find?web=1" className="quiet inline-flex items-center">Look for ideas on the web instead</Link></p>}</div>;
}

interface Item { external_ref: string; title: string; unit_cost: number; image: string | null; url: string; listed: number | null; mine: boolean }
type Show = "trending" | "new" | "best";
const KINDS = [["Pets", "pet"], ["Home", "home decor"], ["Kitchen", "kitchen"], ["Sport", "fitness"], ["Beauty", "beauty"], ["Phone", "phone accessories"], ["Toys", "toys"], ["Garden", "garden"]] as const;
const isLink = (t: string) => /cjdropshipping\.com/i.test(t);

/** The seller's real catalogue. Prices here are what one costs you, in dollars. Sending cost and stock are checked when you add it. */
export function Catalog({ first, picked }: { first: string; picked: { id: string; title: string } | null | undefined }) {
  const { go, error, setError, router } = useDo(), [q, setQ] = useState(first), [show, setShow] = useState<Show>(first ? "best" : "trending"), [page, setPage] = useState(1), [items, setItems] = useState<Item[] | null>(null), [more, setMore] = useState(false), [loading, setLoading] = useState(false), [adding, setAdding] = useState(""), [done, setDone] = useState<Product | null>(null), [typed, setTyped] = useState(first), turn = useRef(0);
  const load = useCallback(async (n: { q: string; show: Show; page: number }) => {
    const me = ++turn.current; setLoading(true); if (n.page === 1) setItems(null);
    const r = await go(() => callAction<{ items: Item[]; more: boolean }>("catalog.browse", n)); if (me !== turn.current) return; // a newer search has started
    setLoading(false); if (r) { setItems((o) => (n.page === 1 ? r.items : [...(o ?? []), ...r.items.filter((x) => !(o ?? []).some((y) => y.external_ref === x.external_ref))])); setMore(r.more); setPage(n.page); }
  }, [go]);
  const started = useRef(false); useEffect(() => { if (!started.current) { started.current = true; load({ q: first, show: first ? "best" : "trending", page: 1 }); } }, [first, load]);
  const look = (t: string, s: Show) => { setQ(t); setShow(s); setTyped(t); load({ q: t, show: s, page: 1 }); };
  const add = async (item: string) => { setAdding(item); const r = await go(() => callAction<{ product: Product; already: boolean }>("catalog.add", { item })); setAdding(""); if (r) { setItems((o) => o && o.map((x) => (x.external_ref === item ? { ...x, mine: true } : x))); setDone(r.product); scrollTo(0, 0); } };
  const sell = async (id: string) => { if (await go(() => callAction("guide.pick", { product_id: id }))) router.push("/app/money"); };
  const pill = (on: boolean) => `inline-flex items-center min-h-11 rounded-full px-4 border text-[.98rem] whitespace-nowrap ${on ? "bg-violet/25 border-violet-hi" : "border-line text-soft"}`;
  if (done) return <div className="max-w-xl mx-auto"><h1 className="text-[2rem] sm:text-[2.5rem] mt-3 mb-5">Added!</h1><Helper mood="yay">It&rsquo;s in your products now. It isn&rsquo;t in your store until you say so.</Helper><div className="card rounded-[24px] overflow-hidden mt-6"><div className="flex">{done.image_urls[0] ? <img src={done.image_urls[0]} alt="" referrerPolicy="no-referrer" className="w-32 object-cover bg-raise" /> : <KindArt k={done.niche} className="w-32" />}<h2 className="p-5 text-[1.25rem]">{done.title}</h2></div><ul className="p-5 pt-4 grid gap-2 border-t border-line">{(done.evidence.points ?? []).map((t) => <li key={t} className="flex gap-2.5"><Icon name="check" className="text-good mt-1 flex-none" /><span>{t}</span></li>)}{(done.evidence.risks ?? []).map((t) => <li key={t} className="flex gap-2.5"><Icon name="alert" className="text-warn mt-1 flex-none" /><span>{t}</span></li>)}</ul></div><div className="grid gap-5 mt-7"><Push onClick={() => sell(done.id)}>Sell this</Push><Push kind="plain" onClick={() => setDone(null)}>Keep looking</Push></div><Oops text={error} /></div>;
  return <div><h1 className="text-[2rem] sm:text-[2.5rem] mt-3">Products</h1><p className="mt-1 text-soft">Real items from CJdropshipping. The price is what one costs you.</p>
    {picked && <Link href="/app/money" className="card rounded-[20px] p-4 mt-5 flex items-center gap-3"><span className="flex-1 min-w-0 truncate">You&rsquo;re selling <strong>{picked.title}</strong></span><Icon name="right" className="text-lilac" /></Link>}
    <form className="askbar mt-5" onSubmit={(e) => { e.preventDefault(); const t = typed.trim(); setError(""); if (isLink(t)) add(t); else look(t, t ? "best" : "trending"); }}><label className="flex flex-1 min-w-0"><span className="sr-only">Search, or paste a link from CJdropshipping</span><input enterKeyHint="search" maxLength={500} placeholder="Search, or paste a CJ link" value={typed} onChange={(e) => setTyped(e.target.value)} /></label><button className="round" aria-label="Search" disabled={!!adding}><Icon name="search" /></button></form>
    <div className="flex gap-2 mt-4 overflow-x-auto pb-1 -mx-1 px-1">{([["trending", "Trending"], ["new", "New"]] as const).map(([s, t]) => <button key={s} type="button" aria-pressed={!q && show === s} className={pill(!q && show === s)} onClick={() => look("", s)}>{t}</button>)}{KINDS.map(([t, k]) => <button key={k} type="button" aria-pressed={q === k} className={pill(q === k)} onClick={() => look(k, "best")}>{t}</button>)}</div>
    <Oops text={error} />{error.includes("one dollar is") && <div className="mt-4 max-w-sm"><PushLink href="/app/auto?do=rules">Fill in the dollar rate</PushLink></div>}{adding && isLink(adding) && <p role="status" className="mt-4 flex items-center gap-2"><Spinner />Checking the price, stock and sending cost</p>}
    {!items ? loading && <p role="status" className="mt-10 flex items-center justify-center gap-3 text-soft"><Spinner />Asking the seller</p> : !items.length ? <p className="mt-10 text-center">Nothing found. Try another word, in English.</p>
      : <ul className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4 mt-5">{items.map((x) => <li key={x.external_ref} className="card rounded-[20px] overflow-hidden flex flex-col"><a href={x.url} target="_blank" rel="noopener noreferrer" aria-label={`See ${x.title} at the seller`}>{x.image ? <img src={x.image} alt="" loading="lazy" referrerPolicy="no-referrer" className="w-full aspect-square object-cover bg-raise" /> : <KindArt k={null} className="w-full aspect-square" />}</a><div className="p-3.5 flex flex-col flex-1"><h2 className="text-[.98rem] !leading-snug !font-medium line-clamp-2">{x.title}</h2><p className="mt-1.5 num font-head font-semibold text-[1.25rem]">{usd(x.unit_cost)}</p>{x.listed !== null && <p className="text-soft text-[.86rem]">{x.listed.toLocaleString("en-US")} shops list it</p>}<div className="mt-auto pt-3">{x.mine ? <span className="flex items-center justify-center gap-2 min-h-11 text-good font-semibold"><Icon name="check" />Added</span> : <button type="button" className="btn btn-main w-full !min-h-11" disabled={!!adding} aria-label={`Add ${x.title}`} onClick={() => add(x.external_ref)}>{adding === x.external_ref ? <><Spinner />Checking</> : "Add"}</button>}</div></div></li>)}</ul>}
    {items && more && <div className="mt-7 max-w-sm mx-auto"><Push kind="plain" busy={loading} onClick={() => load({ q, show, page: page + 1 })}>Show me more</Push></div>}
    <p className="mt-8 text-center"><Link href="/app/advanced/hunter" className="quiet inline-flex items-center">See the products I added</Link></p></div>;
}
