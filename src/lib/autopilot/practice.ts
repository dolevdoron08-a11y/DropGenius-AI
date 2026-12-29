import "server-only";
import type { Order, Purchase } from "../types";
import type { StorePort, SupplierPort } from "./ports";
/** Pretend store and seller for the demo. Never used on a real account. Parcels move when the person presses "Skip ahead". */
const DAY = 864e5, old = (t: string | null, days: number) => !!t && Date.now() - Date.parse(t) >= days * DAY;
const store: StorePort = {
  async read(ctx, id) {
    const [o] = await ctx.sys.list("orders", { eq: { external_id: id }, limit: 1 }); if (!o) return null;
    return { id, name: o.order_number, placed_at: o.placed_at, cancelled: o.status === "cancelled", test: true, money: "PAID", risk: "ACCEPT", currency: o.currency, total: Number(o.total), refunded: Number(o.refunded_total), email: o.customer_email, incomplete: false,
      address: { name: o.customer_name ?? "", company: "", address1: "1 Practice Street", address2: "", city: "Sampletown", province: "", zip: "10001", country: o.shipping_country ?? "US", country_code: o.shipping_country ?? "US", phone: "" },
      lines: await Promise.all(o.line_items.map(async (l, i) => ({ id: `${o.id}-${i}`, title: l.title, quantity: l.quantity, ships: true, product: (l.product_id && (await ctx.sys.get("products", l.product_id))?.external_id) || null, variant: null, variant_title: null }))) };
  },
  ship: async () => "practice", delivered: async () => {}, setStock: async () => 0, setPrice: async () => {},
};
const product = async (ctx: Parameters<SupplierPort["item"]>[0], vid: string) => ctx.sys.get("products", vid.replace("P-", ""));
const supplier: SupplierPort = {
  id: "practice", name: "the pretend seller",
  variants: async (ctx, pid) => { const p = await ctx.sys.get("products", pid); return p ? [{ vid: `P-${pid}`, label: "Standard", price: Number(p.unit_cost) }] : []; },
  item: async (ctx, vid) => { const p = await product(ctx, vid); return p ? { price: Number(p.unit_cost), stock: { CN: p.inventory_qty ?? 240 } } : null; },
  freight: async (ctx, _f, _t, items) => { const p = await product(ctx, items[0].vid); return [{ name: "Practice Post", price: Number(p?.shipping_cost ?? 3) * items.reduce((a, i) => a + i.quantity, 0), days: p?.ship_days_max ?? 12 }]; },
  create: async (_c, p) => ({ external_id: `PRACTICE-${p.request_key.slice(-8)}` }),
  prepare: async (_c, p) => ({ paid: false, shipment_id: `S-${p.id}`, pay_id: `P-${p.id}`, amount: Number(p.quoted) }),
  pay: async () => {}, balance: async () => 9999, discard: async () => {},
  async status(ctx, p: Purchase) {
    const o = (await ctx.sys.get("orders", p.order_id)) as Order, number = `PRACTICE${p.id.slice(0, 6).toUpperCase()}`, base = { number, carrier: "Practice Post", url: null };
    if (p.status === "shipped") return { state: old(o.shipped_at, 5) ? "delivered" : "shipped", ...base };
    return old(p.paid_at, 1) ? { state: "shipped", ...base } : { state: "paid", number: null, carrier: null, url: null };
  },
};
export const practice = { store, supplier };
