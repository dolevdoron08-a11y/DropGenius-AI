import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { toDownload } from "@/lib/desktop";
import { env, isConfigured, isDemoMode } from "@/lib/env";

/** Refreshes the sign-in cookie, guards /app, and gives each demo visitor a private workspace. */
export async function proxy(request: NextRequest) {
  if (isDemoMode()) {
    if (request.cookies.has("dg_demo")) return NextResponse.next();
    const id = crypto.randomUUID();
    request.cookies.set("dg_demo", id);
    const res = NextResponse.next({ request });
    res.cookies.set("dg_demo", id, { httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/", maxAge: 60 * 60 * 24 * 30 });
    return res;
  }
  const path = request.nextUrl.pathname;
  if (!isConfigured()) {
    if (path === "/setup" || path === "/api/setup" || path.startsWith("/api/health")) return NextResponse.next();
    return path.startsWith("/api/") ? NextResponse.json({ error: { code: "not_configured", message: "This app isn't set up yet." } }, { status: 503 }) : NextResponse.redirect(new URL("/setup", request.url));
  }
  if (path === "/setup") return NextResponse.redirect(new URL("/app", request.url));
  // If the link in an email falls back to the front page (its address isn't on Supabase's list yet), finish the sign-in anyway.
  if (request.nextUrl.pathname === "/" && request.nextUrl.searchParams.has("code")) return NextResponse.redirect(new URL(`/auth/callback?code=${encodeURIComponent(request.nextUrl.searchParams.get("code")!)}`, request.url));
  const get = toDownload(path, request.nextUrl.searchParams, request.headers.get("user-agent") ?? "", (c) => request.cookies.has(c));
  if (get) return NextResponse.redirect(new URL(get, request.url));
  let response = NextResponse.next({ request });
  const supabase = createServerClient(env.supabaseUrl!, env.supabaseKey!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (all, headers) => {
        all.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        all.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v as string));
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims && request.nextUrl.pathname.startsWith("/app")) {
    const to = new URL("/login", request.url);
    to.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
    const redirect = NextResponse.redirect(to);
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }
  return response;
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest|api/webhooks|get/|voice/|.*\\.(?:png|jpg|svg|webp|woff2)$).*)"] };
