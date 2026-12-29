import "server-only";
/** Tries Supabase's three values before they're saved. The same questions as `npm run setup`. */
export async function trySupabase(url: string, pub: string, key: string): Promise<{ ok: boolean; sql?: boolean; say: string }> {
  const ask = (path: string, k: string) => fetch(url + path, { headers: { apikey: k }, signal: AbortSignal.timeout(15_000) }).catch(() => null), look = (t: string, col = "id") => ask(`/rest/v1/${t}?select=${col}&limit=1`, key), r = await look("workspaces");
  if (!r) return { ok: false, say: "I can't reach that project. Check the Project URL and your internet." }; if ([401, 403].includes(r.status)) return { ok: false, say: "Supabase didn't accept the secret key. Copy it again." };
  const p = await ask("/auth/v1/settings", pub); if (p && [401, 403].includes(p.status)) return { ok: false, say: "Supabase didn't accept the publishable key. Copy it again." };
  if (!r.ok) return { ok: false, sql: true, say: "The keys are right. Now the database needs its tables: copy the text below, run it in Supabase, and press the button again." };
  if (!(await look("app_keys", "name"))?.ok) return { ok: false, say: "The keys are right, but the database is missing its newest part. Run supabase/setup/update.sql in Supabase, then press the button again." }; return { ok: true, say: "All linked." };
}
