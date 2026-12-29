import { NextResponse } from "next/server";
import { isConfigured } from "@/lib/env";
export const dynamic = "force-dynamic";
/** "The app is switched on." For the web host. For an uptime monitor, use /api/health/full: that one also looks at the database and the clock. */
export const GET = () => NextResponse.json({ ok: true, app: "dropgenius", mode: isConfigured() ? "live" : "setup" });
