"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { economics, opportunityScore } from "@/lib/economics";
import type { Product, Quote, Supplier } from "@/lib/types";
import { PriceBar, PriceLegend } from "./charts";
import { money, plural } from "./format";
import { Btn, ConfirmBtn, DataTable, Empty, formData, Icon, Input, Modal, PageHead, Panel, SourceTag, Tabs, Tag, useAction, type Col } from "./ui";

const HOW = { cj: "Searches CJdropshipping by keyword. Unit costs come from the supplier; shipping still needs a quote.", web: "The AI searches the web and links its sources. Prices and costs are estimates to confirm with a supplier.", sample: "Searches a small invented catalogue so you can try the tools. Connect Claude or CJdropshipping in Settings for real research." };
export function Hunter({ products, quotes, suppliers, source, market, currency }: { products: Product[]; quotes: Quote[]; suppliers: Supplier[]; source: keyof typeof HOW; market: string; currency: string }) {
  const { run, busy } = useAction(), router = useRouter(), [tab, setTab] = useState<"products" | "calc" | "suppliers">("products"), [adding, setAdding] = useState(false), [niche, setNiche] = useState("all"), [note, setNote] = useState("");
  const rows = useMemo(() => products.map((p) => ({ ...p, e: economics(p), score: opportunityScore({ ...p, quotes: quotes.filter((q) => q.product_id === p.id).length }).total })), [products, quotes]);
  const niches = [...new Set(products.map((p) => p.niche).filter(Boolean))] as string[];
  type R = (typeof rows)[number];
  const cols: Col<R>[] = [
    { key: "title", label: "Product", sort: (r) => r.title.toLowerCase(), cell: (r) => <><Link href={`/app/advanced/products/${r.id}`} className="font-semibold hover:underline">{r.title}</Link><div className="flex flex-wrap gap-1.5 mt-1"><SourceTag source={r.source} />{r.niche && <span className="text-soft text-sm">{r.niche}</span>}</div></> },
    { key: "bar", label: "Where the price goes", cell: (r) => <div className="w-36 sm:w-44"><PriceBar c={r} currency={currency} /></div> },
    { key: "price", label: "Price", right: true, sort: (r) => Number(r.price), cell: (r) => (Number(r.price) ? money(r.price, currency) : "Not set") },
    { key: "profit", label: "Profit per order", right: true, sort: (r) => r.e.profit, cell: (r) => (Number(r.price) && Number(r.unit_cost) ? <span className={r.e.profit < 0 ? "text-bad" : ""}>{money(r.e.profit, currency)}</span> : "Needs costs") },
    { key: "margin", label: "Margin", right: true, sort: (r) => r.e.margin, cell: (r) => (Number(r.price) && Number(r.unit_cost) ? `${r.e.margin.toFixed(0)}%` : "–") },
    { key: "score", label: "Score", right: true, sort: (r) => r.score, cell: (r) => <span className="font-semibold">{r.score}<span className="text-soft font-normal">/100</span></span> },
  ];
  return <>
    <PageHead title="Product Hunter" actions={<Btn onClick={() => setAdding(true)}><Icon name="plus" />Add a product</Btn>}>Find products, compare what suppliers charge and see what you'd keep from each sale.</PageHead>
    <Tabs label="Section" value={tab} onChange={setTab} items={[["products", "Products"], ["calc", "Profit calculator"], ["suppliers", `Suppliers (${suppliers.length})`]]} />
    {tab === "products" && <>
      <Panel className="mb-5"><form onSubmit={async (e) => { const f = formData(e); setNote(""); const r = await run<{ products: Product[]; note: string }>("research.run", f, { done: (x) => `${plural(x.products.length, "product")} ready to review` }); if (r) setNote(r.note); }} className="grid sm:grid-cols-[1.4fr_1fr_90px_auto] gap-3 items-end">
        <Input label="Niche or keyword" name="niche" placeholder="pets" maxLength={60} /><Input label="Selling to" name="market" defaultValue={market} required maxLength={60} /><Input label="How many" name="count" type="number" min={1} max={20} defaultValue={5} required /><Btn kind="main" type="submit" busy={busy === "research.run"}>{busy === "research.run" ? "Searching" : "Find products"}</Btn>
      </form><p className="text-soft text-sm mt-3">{busy === "research.run" && source === "web" ? "Reading the web. This can take a couple of minutes." : HOW[source]}</p>{note && <p className="mt-2" role="status">{note}</p>}</Panel>
      <Panel flush><DataTable caption="Products" rows={rows.filter((r) => niche === "all" ? r.status !== "archived" : niche === "archived" ? r.status === "archived" : r.niche === niche && r.status !== "archived")} cols={cols} initialSort={["score", -1]} search={(r) => `${r.title} ${r.niche}`} filters={<select aria-label="Filter by niche" className="field !w-auto" value={niche} onChange={(e) => setNiche(e.target.value)}><option value="all">All niches</option>{niches.map((n) => <option key={n}>{n}</option>)}<option value="archived">Archived</option></select>} empty={<Empty title="No products yet" action={<Btn kind="main" onClick={() => setAdding(true)}>Add a product</Btn>}>Search above, or add one you already have in mind.</Empty>} /></Panel>
      <div className="mt-4"><PriceLegend /><p className="text-soft text-sm mt-2">The score rates margin, profit, delivery, price position and supplier choice from the numbers on file. It doesn't measure demand, because nothing here can verify that.</p></div></>}
    {tab === "calc" && <Calculator currency={currency} />}
    {tab === "suppliers" && <Suppliers rows={suppliers} quotes={quotes} />}
    <Modal open={adding} onClose={() => setAdding(false)} title="Add a product"><form className="grid gap-4" onSubmit={async (e) => { const p = await run<Product>("product.create", formData(e), { done: "Product added" }); if (p) router.push(`/app/advanced/products/${p.id}`); }}>
      <Input label="Name" name="title" required maxLength={140} /><div className="grid grid-cols-2 gap-3"><Input label="Niche" name="niche" maxLength={60} /><Input label="Selling price" name="price" type="number" step="0.01" min={0} defaultValue={0} required /><Input label="Unit cost" name="unit_cost" type="number" step="0.01" min={0} defaultValue={0} required /><Input label="Shipping cost" name="shipping_cost" type="number" step="0.01" min={0} defaultValue={0} required /></div>
      <Btn kind="main" type="submit" busy={busy === "product.create"}>Add product</Btn></form></Modal>
  </>;
}

export function Calculator({ currency = "USD", bare }: { currency?: string; bare?: boolean }) {
  const [c, set] = useState({ price: 34.99, unit_cost: 7.4, shipping_cost: 4.1, ad_cost: 8, fee_percent: 2.9, fee_fixed: 0.3 }), e = economics(c);
  const f = (k: keyof typeof c, label: string, step = "0.01") => <Input key={k} label={label} type="number" inputMode="decimal" min={0} step={step} value={Number.isNaN(c[k]) ? "" : c[k]} onChange={(x) => set({ ...c, [k]: Math.max(0, x.target.valueAsNumber) })} />;
  const ok = Object.values(c).every((n) => !Number.isNaN(n));
  const body = <><div className="mb-5"><p className="text-soft">You keep, per order</p><p className={`font-head text-5xl font-semibold num my-1 ${ok && e.profit < 0 ? "text-bad" : ""}`} aria-live="polite">{ok ? money(e.profit, currency) : "–"}</p><p className="text-soft num">{ok ? <>{e.margin.toFixed(0)}% margin. {e.breakEvenRoas ? `Ads must bring in ${money(e.breakEvenRoas, currency)} per ${money(1, currency)} spent to break even.` : "It loses money even before ads."}</> : "Fill in every box."}</p></div>
    {ok && <PriceBar c={c} currency={currency} tall />}<div className="my-4"><PriceLegend /></div>
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">{f("price", "Selling price")}{f("unit_cost", "Product cost")}{f("shipping_cost", "Shipping")}{f("ad_cost", "Ads per order")}{f("fee_percent", "Payment fee %", "0.1")}{f("fee_fixed", "Fixed fee")}</div></>;
  return bare ? body : <Panel className="max-w-2xl">{body}</Panel>;
}

function Suppliers({ rows, quotes }: { rows: Supplier[]; quotes: Quote[] }) {
  const { run, busy } = useAction(), [edit, setEdit] = useState<Partial<Supplier> | null>(null);
  return <><Panel flush title="Suppliers" actions={<Btn onClick={() => setEdit({})}><Icon name="plus" />Add a supplier</Btn>}><DataTable caption="Suppliers" rows={rows} search={(r) => `${r.name} ${r.country}`} cols={[
    { key: "name", label: "Supplier", sort: (r) => r.name, cell: (r) => <><span className="font-semibold">{r.name}</span>{r.url && <> <a href={r.url} target="_blank" rel="noopener noreferrer" className="link text-sm">Website</a></>}</> }, { key: "country", label: "Ships from", sort: (r) => r.country ?? "", cell: (r) => r.country ?? "Not known" }, { key: "q", label: "Quotes", right: true, sort: (r) => quotes.filter((q) => q.supplier_id === r.id).length, cell: (r) => quotes.filter((q) => q.supplier_id === r.id).length }, { key: "src", label: "Type", cell: (r) => (r.is_demo ? <Tag tone="warn">Sample</Tag> : r.platform === "cj" ? "Connected" : "Added by you") },
    { key: "a", label: "", right: true, cell: (r) => <><Btn kind="text" onClick={() => setEdit(r)}>Edit</Btn><ConfirmBtn title={`Delete ${r.name}?`} body="Their quotes are deleted too. Products and orders keep their costs but lose the link." confirm="Delete supplier" onConfirm={() => run("supplier.delete", { id: r.id }, { done: "Supplier deleted" })}>Delete</ConfirmBtn></> }]} empty={<Empty title="No suppliers yet">Add the companies you buy from, then record their quotes on each product.</Empty>} /></Panel>
    <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit supplier" : "Add a supplier"}><form className="grid gap-4" onSubmit={async (e) => { if (await run("supplier.save", { ...formData(e), ...(edit?.id ? { id: edit.id } : {}) }, { done: "Supplier saved" })) setEdit(null); }}><Input label="Name" name="name" required defaultValue={edit?.name} maxLength={100} /><Input label="Website" name="url" type="url" placeholder="https://" defaultValue={edit?.url ?? ""} /><div className="grid grid-cols-2 gap-3"><Input label="Ships from" name="country" defaultValue={edit?.country ?? ""} /><Input label="Email" name="contact_email" type="email" defaultValue={edit?.contact_email ?? ""} /></div><Input label="Notes" name="notes" defaultValue={edit?.notes ?? ""} /><Btn kind="main" type="submit" busy={!!busy}>Save supplier</Btn></form></Modal></>;
}
