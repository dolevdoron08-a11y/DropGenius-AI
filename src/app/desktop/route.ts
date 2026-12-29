import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { APP_COOKIE, WEB_COOKIE } from "@/lib/desktop";
export const dynamic = "force-dynamic";
/** The computer app starts here, so the website knows it's inside the app. `?web=1`: someone chose the browser for now. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, web = q.get("web") === "1", o = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production" && !/^(localhost|127\.)/.test(req.headers.get("host") ?? ""), path: "/" };
  (await cookies()).set(web ? WEB_COOKIE : APP_COOKIE, "1", web ? o : { ...o, maxAge: 60 * 60 * 24 * 365 }); redirect(q.get("to") === "setup" ? "/app/connect?do=setup" : "/app");
}
