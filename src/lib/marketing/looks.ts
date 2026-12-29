/** What a scene can look like, and the picture shapes each platform wants. Shared by the server and the video maker on the device. */
export const LOOKS = ["float", "close", "points", "split", "burst", "photo", "end"] as const;
export type Look = (typeof LOOKS)[number];
export type Format = "9:16" | "4:5" | "1:1" | "16:9";
export const SIZES: Record<Format, [number, number]> = { "9:16": [1080, 1920], "4:5": [1080, 1350], "1:1": [1080, 1080], "16:9": [1920, 1080] };
/** What the person picks. A square or wide video isn't tied to one platform. */
export const TARGETS = [
  { id: "tiktok", name: "TikTok", platform: "tiktok", format: "9:16" }, { id: "instagram", name: "Instagram Reels", platform: "instagram", format: "9:16" },
  { id: "youtube", name: "YouTube Shorts", platform: "youtube", format: "9:16" }, { id: "facebook", name: "Facebook", platform: "facebook", format: "4:5" },
  { id: "square", name: "Square", platform: null, format: "1:1" }, { id: "wide", name: "Wide, for YouTube or a website", platform: null, format: "16:9" },
] as const;
export type TargetId = (typeof TARGETS)[number]["id"];
export const targetOf = (id: string) => TARGETS.find((t) => t.id === id) ?? TARGETS[0];
