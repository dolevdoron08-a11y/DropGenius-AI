import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./env";
import { AppError } from "./errors";

function key() {
  const k = Buffer.from(env.encryptionKey ?? "", "base64");
  if (k.length !== 32) throw new AppError("ENCRYPTION_KEY must be 32 bytes in base64. Run: openssl rand -base64 32", 500, "config");
  return k;
}
/** AES-256-GCM. `aad` ties the ciphertext to its workspace, so a copied row can't be decrypted elsewhere. */
export function seal(value: unknown, aad: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}
export function open<T>(sealed: string, aad: string): T {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1") throw new Error("Unknown credential format");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url")).setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8"));
}
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
export const hmac = (secret: string, data: string | Buffer, enc: "hex" | "base64" = "hex") => createHmac("sha256", secret).update(data).digest(enc);
export const randomToken = () => randomBytes(24).toString("base64url");

const canonical = (v: any): any => Array.isArray(v) ? v.map(canonical)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v;
export const hashPayload = (v: unknown) => createHash("sha256").update(JSON.stringify(canonical(v))).digest("hex");

/** Signed, short-lived OAuth state. Bound to the user and workspace that started the flow. */
export function signState(data: Record<string, string>) {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + 600_000 })).toString("base64url");
  return `${body}.${hmac(key().toString("base64"), body)}`;
}
export function readState(state: string): Record<string, string> | null {
  const [body, sig] = state.split(".");
  if (!body || !sig || !safeEqual(sig, hmac(key().toString("base64"), body))) return null;
  const data = JSON.parse(Buffer.from(body, "base64url").toString());
  return data.exp > Date.now() ? data : null;
}
