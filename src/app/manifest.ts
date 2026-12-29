import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return { name: "DropGenius AI", short_name: "DropGenius", description: "Run your dropshipping business from one place.", start_url: "/app", scope: "/", display: "standalone", background_color: "#070b1d", theme_color: "#070b1d", icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }] };
}
