import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError } from "./errors";

/** Blocks cross-site form posts. The browser sets Origin itself, so a page elsewhere can't fake it. */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin"), host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) throw new AppError("That request came from another site.", 403, "bad_origin");
}
export function errorResponse(e: unknown) {
  if (e instanceof z.ZodError) { const i = e.issues[0]; return NextResponse.json({ error: { code: "invalid", message: i.message.startsWith("Invalid") || i.message.startsWith("Too") ? `Check “${i.path.join(".").replace(/_/g, " ") || "the form"}”: ${i.message.charAt(0).toLowerCase() + i.message.slice(1)}.` : i.message } }, { status: 422 }); }
  if (e instanceof AppError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.status });
  console.error(e);
  return NextResponse.json({ error: { code: "server", message: "Something went wrong on our side. Try again." } }, { status: 500 });
}

/** Two tabs can show two stores. A button must only ever work on the store it was drawn for. */
export function assertSameStore(req: Request, workspaceId: string) { const seen = req.headers.get("x-store"); if (seen && seen !== workspaceId) throw new AppError("You switched to another store in a different tab. Open this page again.", 409, "store_switched"); }
