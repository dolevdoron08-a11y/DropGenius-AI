import type { Metadata } from "next";
import { VideoStudio } from "@/components/video";
import { requireCtx } from "@/lib/context";
import { connections } from "@/lib/status";
export const metadata: Metadata = { title: "Video Studio" };
export const maxDuration = 120;
export default async function Page() { const ctx = await requireCtx(), [products, videos, conn] = await Promise.all([ctx.db.list("products"), ctx.db.list("generated_assets", { eq: { kind: "video" }, limit: 60 }), connections(ctx)]); return <VideoStudio products={products.filter((p) => p.status !== "archived")} videos={videos} canRender={conn.video} stopped={ctx.workspace.emergency_stop} />; }
