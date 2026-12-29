// Really contacts every service with your keys and says what works. The app has to be running. Usage: npm run check
import { existsSync, readFileSync } from "node:fs";
if (existsSync(".env.local")) for (const l of readFileSync(".env.local", "utf8").split("\n")) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/); if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2]; }
const url = (process.argv[2] ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, ""), key = process.env.CRON_SECRET;
if (!key) { console.log("CRON_SECRET is missing. Run npm run setup first."); process.exit(1); }
const r = await fetch(`${url}/api/health/full`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(90_000) }).catch(() => null), h = r && (await r.json().catch(() => null));
if (!h) { console.log(`The app doesn't answer at ${url}. Start it first: npm run dev`); process.exit(1); }
if (h.mode === "setup") { console.log("The app has no database yet. Run npm run setup."); process.exit(1); }
if (!h.checks) { console.log("The app didn't accept CRON_SECRET. It must be the same here and on the server."); process.exit(1); }
const mark = { works: "WORKS   ", part: "ALMOST  ", problem: "PROBLEM ", off: "NOT SET " }; let bad = 0;
for (const c of h.checks) { if (c.must && ["problem", "off"].includes(c.state)) bad++; console.log(`${mark[c.state]} ${c.name}${c.must ? " (needed)" : ""}\n          ${c.say}${c.fix ? ` ${c.fix}` : ""}`); }
if (h.stuck_orders) console.log(`\n${h.stuck_orders} order(s) haven't moved for 2 hours. Look at Orders in the app.`);
console.log(bad ? `\n${bad} needed ${bad === 1 ? "thing isn't" : "things aren't"} ready yet.` : "\nEverything that's needed works."); process.exit(bad ? 1 : 0);
