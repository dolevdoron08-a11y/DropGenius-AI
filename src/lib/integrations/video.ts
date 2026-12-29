import "server-only";
import { env } from "../env";
import { AppError } from "../errors";
import { callExternal } from "../http";

export interface VideoJob { id: string; status: "processing" | "succeeded" | "failed"; url: string | null; error?: string }
/** Swap providers by implementing this interface. */
export interface VideoProvider { name: string; start(prompt: string): Promise<VideoJob>; check(id: string): Promise<VideoJob> }

const headers = () => ({ Authorization: `Bearer ${env.replicateToken}`, "Content-Type": "application/json" });
const toJob = (r: any): VideoJob => {
  const out = Array.isArray(r.output) ? r.output[0] : r.output;
  const url = typeof out === "string" && out.startsWith("https://") ? out : null;
  return { id: r.id, status: r.status === "succeeded" ? (url ? "succeeded" : "failed") : ["failed", "canceled", "aborted"].includes(r.status) ? "failed" : "processing", url, error: r.error ? String(r.error).slice(0, 200) : undefined };
};
export const replicate: VideoProvider = {
  name: "Replicate",
  async start(prompt) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(env.replicateModel ?? "")) throw new AppError("REPLICATE_VIDEO_MODEL must look like owner/model.", 500, "config");
    return toJob(await callExternal("Replicate", `https://api.replicate.com/v1/models/${env.replicateModel}/predictions`, { method: "POST", safeToRepeat: false, headers: headers(), body: JSON.stringify({ input: { prompt } }) }));
  },
  async check(id) { return toJob(await callExternal("Replicate", `https://api.replicate.com/v1/predictions/${encodeURIComponent(id)}`, { safeToRepeat: true, headers: headers() })); },
};

/**
 * Turns one product photo into a few seconds of movement. Models name their inputs differently, so the model's own published input list decides
 * which field gets the photo. A photo the model can't take would mean an invented product, so that is refused.
 */
const schemas = new Map<string, Record<string, any>>();
export async function clipInputs(model: string): Promise<Record<string, any>> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(model)) throw new AppError("REPLICATE_CLIP_MODEL must look like owner/model.", 500, "config");
  const old = schemas.get(model); if (old) return old; const m = await callExternal("Replicate", `https://api.replicate.com/v1/models/${model}`, { safeToRepeat: true, headers: headers() }), all = m?.latest_version?.openapi_schema?.components?.schemas, props = all?.Input?.properties;
  if (!props?.prompt) throw new AppError("That Replicate model doesn't make videos from words.", 500, "config"); for (const v of Object.values(props) as any[]) { const ref = v.allOf?.[0]?.$ref?.split("/").pop(); if (ref) v.enum = all[ref]?.enum; } schemas.set(model, props); return props;
}
export function clipInput(props: Record<string, any>, prompt: string, image: string, shape = "9:16"): Record<string, unknown> {
  const pic = ["start_image", "image", "first_frame_image", "first_frame", "input_image", "start_frame", "image_url"].find((k) => props[k]?.type === "string"); if (!pic) throw new AppError("This Replicate model can't start from a photo. Choose an image-to-video model.", 500, "config");
  const near = (k: string, want: number) => { const e = (props[k]?.enum as (string | number)[] | undefined)?.filter((x) => Number(x) > 0); return e?.length ? [...e].sort((a, b) => Math.abs(Number(a) - want) - Math.abs(Number(b) - want))[0] : Math.min(props[k]?.maximum ?? want, Math.max(props[k]?.minimum ?? want, want)); };
  return { prompt, [pic]: image, ...(props.duration ? { duration: near("duration", 5) } : {}), ...(props.aspect_ratio && (!props.aspect_ratio.enum || props.aspect_ratio.enum.includes(shape)) ? { aspect_ratio: shape } : {}), ...((props.resolution?.enum as unknown[] | undefined)?.includes("720p") ? { resolution: "720p" } : {}), ...(props.generate_audio ? { generate_audio: false } : {}), ...(props.audio?.type === "boolean" ? { audio: false } : {}), ...(props.negative_prompt ? { negative_prompt: "text, letters, logos, extra objects, changed product, distorted hands" } : {}) };
}
/** Which model to use when the person didn't choose one: from Replicate's own list of models that turn a picture into a video, one that is good and not expensive. */
const GOOD = [/^wan-video\/wan-3/, /^wan-video\/wan-2\.\d+-i2v-fast/, /\/seedance[\w.-]*(fast|lite|mini)/, /^kwaivgi\/kling-v?4[\w.-]*flash/, /^minimax\/hailuo/, /^wan-video\/.*i2v/];
let chosen: { at: number; model: string } | null = null;
export async function clipModel(): Promise<string> {
  if (env.clipModel) return env.clipModel; if (chosen && Date.now() - chosen.at < 6 * 3600_000) return chosen.model;
  const c = await callExternal("Replicate", "https://api.replicate.com/v1/collections/image-to-video", { safeToRepeat: true, headers: headers() }), names = ((c?.models ?? []) as any[]).map((m) => `${m.owner}/${m.name}`).filter((n) => /^[\w.-]+\/[\w.-]+$/.test(n));
  for (const n of [...GOOD.flatMap((g) => names.filter((x) => g.test(x))), ...names].slice(0, 6)) { try { clipInput(await clipInputs(n), "x", "https://x"); chosen = { at: Date.now(), model: n }; return n; } catch (e) { if (!(e instanceof AppError) || e.code !== "config") throw e; } }
  throw new AppError("I couldn't find a model on Replicate that makes a video from a photo. Write one under Video model.", 409, "config");
}
export async function startClip(prompt: string, image: string, shape = "9:16"): Promise<VideoJob> {
  const model = await clipModel(), input = clipInput(await clipInputs(model), prompt, image, shape);
  return toJob(await callExternal("Replicate", `https://api.replicate.com/v1/models/${model}/predictions`, { method: "POST", safeToRepeat: false, headers: headers(), body: JSON.stringify({ input }) }));
}
