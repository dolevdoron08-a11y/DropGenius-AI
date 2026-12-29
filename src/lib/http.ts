import "server-only";
import { ExternalError } from "./errors";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * fetch with a timeout and retries. Only calls marked `safeToRepeat` are retried after a
 * timeout or 5xx: anything else might have gone through, and is reported as "unknown".
 */
export async function callExternal(name: string, url: string, init: RequestInit & { safeToRepeat: boolean; tries?: number; timeoutMs?: number; /** Hand JSON error bodies back, for services that put the reason in a code. */ readErrors?: boolean }): Promise<any> {
  const { safeToRepeat, tries = 3, timeoutMs = 20_000, readErrors, ...req } = init;
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...req, signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
    } catch {
      if (safeToRepeat && attempt < tries) { await sleep(300 * 2 ** attempt); continue; }
      throw new ExternalError(`${name} didn't answer in time.`, !safeToRepeat);
    }
    const text = await res.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (res.ok || (readErrors && body && res.status < 500 && res.status !== 429)) return body;
    const retryable = res.status === 429 || (res.status >= 500 && safeToRepeat);
    if (retryable && attempt < tries) {
      await sleep(Math.min(Number(res.headers.get("retry-after")) * 1000 || 300 * 2 ** attempt, 5000));
      continue;
    }
    const detail = body?.error?.message ?? body?.error_description ?? body?.message ?? body?.detail ?? (typeof body?.error === "string" ? body.error : null);
    throw new ExternalError(`${name} refused the request (${res.status})${detail ? `: ${String(detail).slice(0, 300)}` : ""}.`, res.status >= 500 && !safeToRepeat, res.status);
  }
}
