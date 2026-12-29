import "server-only";
import { open, seal } from "./crypto";
import { adminClient } from "./db/supabase";
import { env, isConfigured, onServer, savedKeys } from "./env";
import { AppError } from "./errors";
import { KEY_NAMES } from "./keys";

const FRESH = 60_000;
/** Reads the keys that were saved in the app into this server's memory. Asked again every minute, so a second server hears about a change too. */
export async function loadKeys(force = false) {
  const s = savedKeys(); if (!isConfigured() || !env.encryptionKey || (!force && Date.now() - s.at < FRESH)) return;
  s.at = Date.now(); const { data, error } = await adminClient().from("app_keys").select("name, secret_encrypted"); if (error) { console.error("saved keys", error.message); return; }
  const next: Record<string, string> = {}; for (const r of data) if (KEY_NAMES.has(r.name)) try { next[r.name] = open<string>(r.secret_encrypted, `app:${r.name}`); } catch { console.error(`The saved ${r.name} can't be opened. Was ENCRYPTION_KEY changed?`); } s.values = next;
}
export async function saveKeys(values: Record<string, string>) {
  if (!env.encryptionKey) throw new AppError("The server needs ENCRYPTION_KEY before it can keep keys safe.", 409, "config");
  const rows = Object.entries(values).map(([name, v]) => { if (!KEY_NAMES.has(name)) throw new AppError("That key isn't one I know.", 422); if (onServer(name)) throw new AppError(`${name} is set on the server itself. Change it there.`, 409, "on_server"); return { name, secret_encrypted: seal(v, `app:${name}`), updated_at: new Date().toISOString() }; });
  const { error } = await adminClient().from("app_keys").upsert(rows); if (error) { console.error(error.message); throw new AppError("The key couldn't be saved. Run supabase/setup/update.sql in Supabase, then try again.", 502, "database"); } await loadKeys(true);
}
export async function forgetKeys(names: string[]) { const { error } = await adminClient().from("app_keys").delete().in("name", names); if (error) throw new AppError("The keys couldn't be removed.", 502, "database"); await loadKeys(true); }
