// Wakes the app every 5 minutes from this computer. Use it if you don't use supabase/setup/clock.sql. Usage: npm run clock
import { existsSync, readFileSync } from "node:fs";
if (existsSync(".env.local")) for (const l of readFileSync(".env.local", "utf8").split("\n")) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
const url = `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/api/cron/autopilot`, key = process.env.CRON_SECRET;
if (!key) { console.log("Set CRON_SECRET in .env.local first. Make one with: openssl rand -hex 32"); process.exit(1); }
const run = async () => { try { const r = await fetch(url, { headers: { authorization: `Bearer ${key}` } }); console.log(new Date().toLocaleTimeString(), r.ok ? await r.text() : `The app answered ${r.status}`); } catch { console.log(new Date().toLocaleTimeString(), "The app isn't running at", url); } };
await run(); setInterval(run, 5 * 60_000);
