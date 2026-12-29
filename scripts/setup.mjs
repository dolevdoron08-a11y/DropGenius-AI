// Asks for the Supabase keys, checks them, and writes .env.local. Usage: npm run setup
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const FILE = ".env.local", text = existsSync(FILE) ? readFileSync(FILE, "utf8") : readFileSync(".env.example", "utf8"); let out = text;
const get = (k) => out.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1].trim() ?? "", set = (k, v) => { const l = `${k}=${v}`, re = new RegExp(`^${k}=.*$`, "m"); out = re.test(out) ? out.replace(re, () => l) : `${out.trimEnd()}\n${l}\n`; };
const rl = createInterface({ input: process.stdin }), lines = rl[Symbol.asyncIterator]();
const ask = async (q, ok, why) => { for (;;) { process.stdout.write(`\n${q}\n> `); const { value, done } = await lines.next(); if (done) { console.log("\nStopped. Nothing was saved."); process.exit(1); } const v = value.trim(); if (ok(v)) return v; console.log(`That doesn't look right. ${why}`); } };
console.log("Let's link DropGenius AI to your Supabase project. Paste what I ask for and press Enter.");
const mine = existsSync("supabase/project.json") ? JSON.parse(readFileSync("supabase/project.json", "utf8")) : null;
if (mine) console.log(`Your project: ${mine.url}\nFind the secret key at https://supabase.com/dashboard/project/${new URL(mine.url).host.split(".")[0]}/settings/api-keys`);
const url = mine?.url ?? (await ask("1 of 3. Your Project URL", (v) => /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(v), "It looks like https://abcdefgh.supabase.co")).replace(/\/$/, "");
const pub = mine?.publishable ?? await ask("2 of 3. Your publishable key", (v) => /^sb_publishable_\S{10,}$/.test(v), "It starts with sb_publishable_"), key = await ask((mine ? "" : "3 of 3. ") + "Your secret key (don't show it to anyone)", (v) => /^sb_secret_\S{10,}$/.test(v), "It starts with sb_secret_"); rl.close();
console.log("\nChecking...");
const look = async (t, col = "id") => { try { return await fetch(`${process.env.SETUP_TEST_URL ?? url}/rest/v1/${t}?select=${col}&limit=1`, { headers: { apikey: key }, signal: AbortSignal.timeout(15000) }); } catch { return null; } }, r = await look("workspaces");
const stop = (t) => { console.log(`${t} Nothing was saved.`); process.exit(1); };
if (!r) stop("I couldn't reach that project. Check the Project URL and your internet.");
if (r.status === 401 || r.status === 403) stop("Supabase didn't accept the secret key. Copy it again.");
if (!r.ok) stop("The keys work, but the database isn't set up yet. In Supabase, open SQL Editor, paste in supabase/setup/new-project.sql and press Run. Then run this again.");
for (const [t, col] of [["chats"], ["marketing_settings"], ["stores", "sync"], ["workspaces", "billing_workspace_id"], ["supplier_quotes", "label"], ["system_health"], ["app_keys", "name"], ["manager_items"], ["ad_videos", "format"]]) if (!(await look(t, col))?.ok) stop("Your database is missing the newest part. In Supabase, open SQL Editor, paste in supabase/setup/update.sql and press Run. Then run this again.");
const p = await fetch(`${process.env.SETUP_TEST_URL ?? url}/auth/v1/settings`, { headers: { apikey: pub }, signal: AbortSignal.timeout(15000) }).catch(() => null); if (p && [401, 403].includes(p.status)) stop("Supabase didn't accept the publishable key. Copy it again.");
set("NEXT_PUBLIC_SUPABASE_URL", url); set("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", pub); set("SUPABASE_SECRET_KEY", key);
// Kept if they exist: changing the first one would lock every saved store connection.
if (!get("ENCRYPTION_KEY")) set("ENCRYPTION_KEY", randomBytes(32).toString("base64")); if (!get("CRON_SECRET")) set("CRON_SECRET", randomBytes(32).toString("hex"));
if (!get("CLOCK")) set("CLOCK", "on");
writeFileSync(FILE, out, { mode: 0o600 }); console.log("\nAll linked! Now run:  npm run dev\nThen open http://localhost:3000 and create your account.");
