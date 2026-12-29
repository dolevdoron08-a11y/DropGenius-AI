import { randomUUID } from "node:crypto";
import { economics } from "../economics";
import type { Order, Product } from "../types";

export const DEMO_WS = "00000000-0000-4000-8000-000000000001";
export const DEMO_USER = "00000000-0000-4000-8000-000000000002";

/** Invented sample catalogue. Every number here is made up and is labelled "Sample" wherever it appears. */
type Cat = [title: string, niche: string, price: number, cost: number, ship: number, ads: number, dmin: number, dmax: number, comp: [number, number]];
export const CATALOG: Cat[] = [
  ["Self-cleaning slicker brush", "pets", 24.99, 4.1, 3.2, 6.5, 7, 12, [26.99, 22.5]],
  ["No-pull reflective dog harness", "pets", 34.99, 7.4, 4.1, 8, 8, 14, [36, 32.95]],
  ["Slow feeder puzzle bowl", "pets", 22.99, 3.6, 4.4, 6, 9, 15, [24, 19.99]],
  ["Orthopedic calming pet bed", "pets", 59.99, 14.5, 11.2, 14, 10, 18, [64.99, 54.95]],
  ["Automatic cat water fountain", "pets", 39.99, 9.8, 5.9, 10, 8, 13, [42.99, 35]],
  ["Collapsible travel water bottle for dogs", "pets", 19.99, 3.2, 2.8, 5.5, 7, 12, [18.99, 21.5]],
  ["Interactive laser cat toy", "pets", 29.99, 6.1, 3, 8.5, 7, 11, [27.99, 33]],
  ["Waterproof car seat cover for dogs", "pets", 44.99, 11.2, 7.6, 11, 9, 16, [49.99, 39.99]],
  ["Silicone paw cleaner cup", "pets", 17.99, 2.4, 2.6, 5, 7, 12, [16.99, 19.99]],
  ["Clip-on LED safety collar light", "pets", 14.99, 1.7, 1.9, 4.5, 6, 11, [15.99, 12.99]],
  ["Magnetic under-cabinet light bar", "home", 32.99, 7.2, 3.9, 8.5, 8, 14, [35.99, 29.99]],
  ["Rotating makeup organizer", "home", 27.99, 6.3, 5.8, 7, 9, 16, [29.99, 24.99]],
  ["Foldable laundry hamper on wheels", "home", 38.99, 9.6, 9.1, 9, 11, 19, [41, 36.5]],
  ["Cordless motion night light, 3-pack", "home", 21.99, 4.2, 2.7, 6, 7, 12, [23.99, 19.95]],
  ["Resistance band set with door anchor", "fitness", 29.99, 5.1, 3.4, 8, 7, 12, [31.99, 26.99]],
  ["Foldable push-up board", "fitness", 34.99, 7.9, 6.3, 9.5, 9, 15, [39.99, 32]],
  ["Weighted smart jump rope", "fitness", 26.99, 5.6, 2.9, 7.5, 7, 12, [28.5, 24.99]],
  ["Textured cork yoga mat", "fitness", 54.99, 13.8, 9.7, 13, 10, 18, [59, 52]],
  ["Rosemary scalp massager set", "beauty", 23.99, 3.9, 2.6, 7, 7, 12, [25.99, 21]],
  ["Heatless curling rod kit", "beauty", 18.99, 2.5, 2.2, 5.5, 6, 11, [19.99, 16.99]],
  ["Ice roller and gua sha set", "beauty", 21.99, 3.3, 2.9, 6.5, 7, 12, [24, 19.5]],
  ["LED travel vanity mirror", "beauty", 36.99, 9.1, 4.6, 9, 8, 14, [39.99, 34]],
  ["Stackable glass meal prep set", "kitchen", 42.99, 12.4, 10.3, 9.5, 11, 19, [44.99, 39]],
  ["Electric garlic chopper", "kitchen", 24.99, 5.2, 3.1, 6.5, 7, 12, [26.5, 22.99]],
  ["Magnetic knife strip in acacia", "kitchen", 39.99, 9.9, 5.4, 9, 9, 15, [42, 37.5]],
  ["Oil sprayer with measured dose", "kitchen", 17.99, 2.8, 2.4, 5, 7, 12, [16.99, 19]],
];
const SUPPLIERS = [["Northwind Sourcing (sample)", "China", 1, 1, 0], ["Harbor Goods (sample)", "Vietnam", 1.08, 0.9, 1], ["Midwest Fulfil (sample)", "United States", 1.45, 0.7, -5]] as const;

export function catalogProduct([title, niche, price, unit_cost, shipping_cost, ad_cost, dmin, dmax, comp]: Cat, market = "United States") {
  return {
    title, niche, market, price, unit_cost, shipping_cost, ad_cost, ship_days_min: dmin, ship_days_max: dmax, source: "demo" as const,
    competitors: comp.map((p, i) => ({ name: `Sample shop ${"AB"[i]}`, url: "", price: p, source: "manual" as const })),
    evidence: { note: "Invented sample product. Not market data." },
  };
}
export const quoteRows = (c: { unit_cost: number; shipping_cost: number; ship_days_min: number | null; ship_days_max: number | null }) =>
  SUPPLIERS.map(([, , m, s, d]) => ({
    unit_cost: +(c.unit_cost * m).toFixed(2), shipping_cost: +(c.shipping_cost * s).toFixed(2),
    days_min: Math.max(2, (c.ship_days_min ?? 8) + d), days_max: Math.max(5, (c.ship_days_max ?? 14) + d), moq: 1, source: "demo", shipping_known: true,
  }));
export const supplierRows = () => SUPPLIERS.map(([name, country]) => ({ name, country, platform: "demo", url: null, contact_email: null, notes: "Invented supplier for the demo." }));

/** Three pretend orders, so a beginner can practise sending something. */
export function practiceOrders(p: Product, currency: string, first: number): Partial<Order>[] {
  return [["Maya Chen", "US", 1], ["Tom Becker", "GB", 1], ["Aisha Khan", "CA", 2]].map(([name, country, qty], i) => ({
    order_number: `#${first + i}`, customer_name: name as string, customer_email: `${String(name).split(" ")[0].toLowerCase()}@example.com`, shipping_country: country as string, product_id: p.id, supplier_id: p.supplier_id,
    line_items: [{ title: p.title, quantity: qty as number, unit_price: Number(p.price), product_id: p.id }], quantity: qty as number, total: +(Number(p.price) * (qty as number)).toFixed(2), cost_total: +(economics(p).landed * (qty as number)).toFixed(2), currency, source: "demo", is_demo: true,
  }));
}

/** A small shop with a month of history. Deterministic numbers, fresh ids and dates. */
export function sampleData(workspace_id = DEMO_WS): Record<string, any[]> {
  const day = (n: number, h = 12) => { const d = new Date(Date.now() - n * 864e5); d.setUTCHours(h, 0, 0, 0); return (d.getTime() > Date.now() ? new Date() : d).toISOString(); };
  const base = (created: string) => ({ id: randomUUID(), workspace_id, is_demo: true, created_at: created, updated_at: created });
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const suppliers = supplierRows().map((s) => ({ ...base(day(40)), ...s }));
  const products = [0, 1, 4, 10, 14, 18].map((ci, i) => ({
    ...base(day(38 - i)), ...catalogProduct(CATALOG[ci]), description: null, page: null, seo_title: null, seo_description: null, tags: [], image_urls: [], video_urls: [],
    fee_percent: 2.9, fee_fixed: 0.3, supplier_id: suppliers[0].id, status: i < 4 ? "simulated" : "draft", external_id: null, external_url: null, published_at: null,
    inventory_qty: [142, 8, 61, 0, 35, null][i], reorder_point: 10,
  }));
  const supplier_quotes = products.flatMap((p) => quoteRows(p).map((q, i) => ({ ...base(day(30)), product_id: p.id, supplier_id: suppliers[i].id, external_ref: null, ...q })));
  const names = ["Maya Chen", "Luis Ortega", "Priya Nair", "Tom Becker", "Aisha Khan", "Noah Martin", "Sofia Rossi", "Jonas Lind"];
  const orders: any[] = [];
  for (let d = 29, n = 1001; d >= 0; d--) {
    const count = 1 + Math.floor(rnd() * 3 + (29 - d) / 12);
    for (let k = 0; k < count; k++, n++) {
      const p = products[Math.floor(rnd() ** 1.5 * 4)], qty = rnd() > 0.85 ? 2 : 1, who = names[Math.floor(rnd() * 8)];
      const status = d > 12 ? "delivered" : d > 5 ? "shipped" : d > 2 ? "supplier_ordered" : "new";
      const issue = n === 1058 ? "Address couldn't be validated by the carrier" : n === 1043 ? "Tracking hasn't moved for 6 days" : null;
      orders.push({
        ...base(day(d, 8 + k * 3)), placed_at: day(d, 8 + k * 3), store_id: null, external_id: null, order_number: `#${n}`, customer_name: who, customer_email: `${who.split(" ")[0].toLowerCase()}@example.com`,
        shipping_country: ["US", "US", "US", "CA", "GB"][Math.floor(rnd() * 5)], product_id: p.id, supplier_id: suppliers[0].id, line_items: [{ title: p.title, quantity: qty, unit_price: p.price, product_id: p.id }],
        quantity: qty, total: +(p.price * qty).toFixed(2), refunded_total: 0, cost_total: +((economics({ ...p }).landed) * qty).toFixed(2), currency: "USD", status,
        tracking_number: ["shipped", "delivered"].includes(status) ? `SAMPLE${n}` : null, carrier: ["shipped", "delivered"].includes(status) ? "Sample Post" : null,
        supplier_order_ref: status === "new" ? null : `NW-${n}`, exception: issue, source: "demo",
      });
    }
  }
  const campaigns = [
    { ...base(day(21)), product_id: products[0].id, name: "Brush: before and after", platform: "meta", objective: "OUTCOME_SALES", daily_budget: 20, days: 14, audience: "Dog owners, 25 to 54, United States", copy: { headline: "The brush that cleans itself", primary_text: "One click and the fur is gone.", provider: "demo" }, status: "simulated", external_id: null, spend: 214.4, impressions: 28120, clicks: 611, conversions: 24, revenue: 599.76, metrics_synced_at: null },
    { ...base(day(9)), product_id: products[2].id, name: "Fountain: hydration angle", platform: "meta", objective: "OUTCOME_SALES", daily_budget: 15, days: 7, audience: "Cat owners, 22 to 50, United States", copy: { headline: "Cats drink more when water moves", primary_text: "Fresh, filtered, always flowing.", provider: "demo" }, status: "simulated", external_id: null, spend: 98.1, impressions: 11940, clicks: 201, conversions: 5, revenue: 199.95, metrics_synced_at: null },
  ];
  const activity_logs = [
    { ...base(day(9)), actor_id: null, actor_type: "system", action: "campaign.simulated", summary: "Simulated launch of “Fountain: hydration angle”", entity_table: "campaigns", entity_id: campaigns[1].id, metadata: {} },
    { ...base(day(40)), actor_id: null, actor_type: "system", action: "workspace.created", summary: "Demo workspace created with sample data", entity_table: null, entity_id: null, metadata: {} },
  ];
  return { stores: [], suppliers, products, supplier_quotes, orders, campaigns, ai_tasks: [], generated_assets: [], approvals: [], activity_logs };
}
