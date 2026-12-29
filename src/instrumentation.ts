/** The app's own clock, for hosts that keep it running. It calls the same address an outside clock would, so there is one way in and one password. */
export async function register() {
  const key = process.env.CRON_SECRET?.trim(); if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.CLOCK?.trim() !== "on" || !key || process.env.NEXT_PHASE === "phase-production-build") return;
  const url = `http://127.0.0.1:${process.env.PORT ?? 3000}/api/cron/autopilot`, every = Math.max(1, Number(process.env.CLOCK_SECONDS) || 120) * 1000; let busy = false;
  const go = async () => { if (busy) return; busy = true; try { const r = await fetch(url, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(320_000) }); if (!r.ok) console.error("clock: the app answered", r.status); } catch (e) { console.error("clock:", (e as Error).message); } finally { busy = false; } };
  setTimeout(go, Math.min(10_000, every)).unref(); setInterval(go, every).unref();
}
