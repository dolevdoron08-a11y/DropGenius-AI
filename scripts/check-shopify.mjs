// Checks every Shopify query in the app against Shopify's own published schema.
// Usage: npm i --prefix /tmp/schema @shopify/dev-mcp graphql && SCHEMA_DIR=/tmp/schema node scripts/check-shopify.mjs
import { readFileSync } from "node:fs"; import { createRequire } from "node:module"; import { gunzipSync } from "node:zlib"; import path from "node:path";
const dir = process.env.SCHEMA_DIR ?? "/tmp/schema", { buildClientSchema, parse, validate, specifiedRules } = createRequire(path.join(dir, "x.js"))("graphql");
const src = (f) => readFileSync(new URL(`../src/lib/integrations/${f}`, import.meta.url), "utf8"), version = src("shopify.ts").match(/API_VERSION = "([^"]+)"/)[1];
const raw = JSON.parse(gunzipSync(readFileSync(path.join(dir, `node_modules/@shopify/dev-mcp/dist/data/admin_${version}.json.gz`)))), schema = buildClientSchema(raw.data ?? raw, { assumeValid: true });
let bad = 0, n = 0;
for (const f of ["shopify.ts", "shopify-orders.ts", "shopify-sync.ts"]) for (const [, q] of src(f).matchAll(/`((?:query|mutation) [\s\S]*?)`/g)) {
  const text = q.replace(/\$\{JSON\.stringify\(key\)\}/g, '"key"').replaceAll("${PRODUCT}", src("shopify.ts").match(/PRODUCT = `([^`]*)`/)[1]), name = text.match(/(?:query|mutation) (\w+)/)[1]; n++;
  const errors = validate(schema, parse(text), specifiedRules); if (errors.length) { bad++; console.log("FAIL ", name, errors.map((e) => e.message).join(" | ")); } else console.log("PASS ", name);
}
// The input objects the code builds, checked field by field
const has = (type, fields) => { const t = schema.getType(type)?.getFields(); const miss = fields.filter((x) => !t?.[x]), need = Object.values(t ?? {}).filter((x) => String(x.type).endsWith("!") && x.defaultValue === undefined && !fields.includes(x.name)).map((x) => x.name); n++; if (miss.length || need.length) { bad++; console.log("FAIL ", type, "unknown:", miss, "missing:", need); } else console.log("PASS ", type); };
has("FulfillmentInput", ["lineItemsByFulfillmentOrder", "trackingInfo", "notifyCustomer"]); has("FulfillmentTrackingInput", ["number", "company", "url"]); has("FulfillmentOrderLineItemsInput", ["fulfillmentOrderId"]); has("FulfillmentEventInput", ["fulfillmentId", "status"]);
has("ProductUpdateInput", ["id", "title", "descriptionHtml", "status", "tags", "seo"]); has("ProductSetInput", ["title", "handle", "descriptionHtml", "status", "tags", "seo", "productOptions", "variants", "files"]); has("FileSetInput", ["originalSource", "contentType", "alt"]); has("PublicationInput", ["publicationId"]); has("SEOInput", ["title", "description"]);
has("InventorySetQuantitiesInput", ["name", "reason", "quantities"]); has("InventoryQuantityInput", ["inventoryItemId", "locationId", "quantity", "changeFromQuantity"]); has("InventoryItemInput", ["tracked"]); has("ProductVariantsBulkInput", ["id", "price"]); has("WebhookSubscriptionInput", ["uri", "format"]);
const e = (t, v) => { n++; const ok = schema.getType(t).getValues().some((x) => x.name === v); if (!ok) bad++; console.log(ok ? "PASS " : "FAIL ", t, v); };
for (const t of ["ORDERS_CREATE", "ORDERS_UPDATED", "ORDERS_PAID", "ORDERS_CANCELLED", "PRODUCTS_CREATE", "PRODUCTS_UPDATE", "PRODUCTS_DELETE", "INVENTORY_LEVELS_UPDATE", "SHOP_UPDATE", "APP_SCOPES_UPDATE", "APP_UNINSTALLED"]) e("WebhookSubscriptionTopic", t);
e("FulfillmentEventStatus", "DELIVERED"); for (const v of ["ACTIVE", "DRAFT", "ARCHIVED"]) e("ProductStatus", v); e("CatalogType", "APP"); for (const v of ["PAID", "PENDING", "AUTHORIZED", "PARTIALLY_PAID", "PARTIALLY_REFUNDED", "REFUNDED", "VOIDED", "EXPIRED"]) e("OrderDisplayFinancialStatus", v); for (const v of ["ACCEPT", "CANCEL", "INVESTIGATE", "NONE"]) e("OrderRiskRecommendationResult", v); e("FulfillmentOrderAction", "CREATE_FULFILLMENT"); e("FulfillmentStatus", "CANCELLED");
console.log(bad ? `${bad} of ${n} failed` : `All ${n} checks passed against Shopify ${version}`); process.exit(bad ? 1 : 0);
