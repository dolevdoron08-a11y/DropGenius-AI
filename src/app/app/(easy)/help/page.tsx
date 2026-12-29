import { redirect } from "next/navigation";
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) { const { q } = await searchParams; redirect(`/app/chat${q ? `?q=${encodeURIComponent(q.slice(0, 500))}` : ""}`); }
