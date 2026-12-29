import type { StepId } from "@/lib/guide";
import { Orb, type Mood } from "./orb";
/** The helper. It used to be a drop with a face; now it is a light whose colour and speed show how it's doing. */
export const Drop = ({ mood = "hi", size = 96 }: { mood?: Mood; size?: number }) => <Orb mood={mood} size={size} />;
type Art = StepId | "ok" | "pets" | "home" | "kitchen" | "fitness" | "beauty" | "any";
/** One family of 3D drawings, rendered by scripts/make/art.html. The one-file phone demo brings its own copies along. */
const src = (k: Art) => (globalThis as { dgArt?: Record<string, string> }).dgArt?.[k] ?? `/art/${k}.webp`;
export const StepArt = ({ id, size = 60 }: { id: Art; size?: number }) => <img src={src(id)} alt="" width={size} height={size} className="flex-none select-none" draggable={false} />;
const KINDS = ["pets", "home", "kitchen", "fitness", "beauty"];
/** A drawing for the kind of thing. Used until the person adds a real photo, so it never pretends to be the product. */
export const KindArt = ({ k, className = "" }: { k: string | null | undefined; className?: string }) => <span className={`relative grid place-items-center overflow-hidden bg-[radial-gradient(circle_at_50%_35%,#26326f,#121a40_75%)] ${className}`}><img src={src(KINDS.includes(k ?? "") ? (k as Art) : "any")} alt="" className="absolute inset-[13%] w-[74%] h-[74%] object-contain select-none" draggable={false} /></span>;
