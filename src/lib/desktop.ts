/** On a computer the website is only the page to download the app from. Phones keep using it in the browser. */
export const APP_COOKIE = "dg_app", WEB_COOKIE = "dg_web";
export const isComputer = (ua: string) => /Windows NT|Macintosh|X11|CrOS/.test(ua) && !/Mobile|Android|iPhone|iPad/.test(ua);
/** Where a computer's browser is sent instead, or null to carry on. Sign-in links from emails, resets, shoppers' help and the Shopify answers always work. */
export function toDownload(path: string, q: URLSearchParams, ua: string, has: (cookie: string) => boolean): string | null {
  if (!(path === "/" || path === "/login" || path === "/signup" || path === "/app" || path.startsWith("/app/")) || !isComputer(ua) || has(APP_COOKIE) || has(WEB_COOKIE)) return null;
  if (path === "/app/connect" && q.get("do") === "setup") return "/desktop?web=1&to=setup"; // the one-time Shopify setup needs Shopify's own page next to it, so it opens in a browser too
  return q.get("problem") === "link" ? "/download?from=email" : "/download";
}
