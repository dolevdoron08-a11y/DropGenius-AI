import Link from "next/link";
import { Orb } from "@/components/easy/orb";
export default function NotFound() { return <main className="easy min-h-dvh grid place-content-center text-center p-6"><div className="grid place-items-center mb-4"><Orb mood="oops" size={130} /></div><h1 className="text-3xl">That page isn't here</h1><p className="text-soft mt-2 mb-6">It may have been deleted, or the link is wrong.</p><Link href="/app" className="btn btn-main">Go home</Link></main>; }
