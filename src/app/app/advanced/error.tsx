"use client";
import { Btn, Empty } from "@/components/ui";
export default function Failed({ reset }: { error: Error; reset: () => void }) { return <Empty title="This page couldn't load" action={<Btn kind="main" onClick={reset}>Try again</Btn>}>Your data is safe. If it keeps happening, check that the database is reachable and its migrations were applied.</Empty>; }
