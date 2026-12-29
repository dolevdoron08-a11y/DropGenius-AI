"use client";
import { Helper, Push } from "@/components/easy/parts";
export default function Failed({ reset }: { error: Error; reset: () => void }) { return <div className="max-w-xl mx-auto py-8"><Helper mood="oops">Something went wrong. Your things are safe.</Helper><div className="mt-7"><Push onClick={reset}>Try again</Push></div></div>; }
