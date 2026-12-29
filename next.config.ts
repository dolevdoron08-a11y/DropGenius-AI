import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  // These bring their own programs along, so they're loaded as they are. The fonts and music travel with the server too.
  serverExternalPackages: ["ffmpeg-static", "sherpa-onnx-node", "sharp"],
  outputFileTracingExcludes: { "/**": ["./.data/**", "./dist/**"] },
  outputFileTracingIncludes: { "/setup": ["./supabase/setup/new-project.sql", "./supabase/project.json"], "/api/**": ["./assets/**", "./node_modules/ffmpeg-static/ffmpeg"] },
  turbopack: { root: import.meta.dirname },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
      ],
    }];
  },
};
export default config;
