import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src"), "server-only": path.resolve(import.meta.dirname, "tests/empty.ts") } },
  test: { env: { DROPGENIUS_TESTS: "practice", VIDEO_MAKER: "server" }, include: ["tests/**/*.test.ts"] },
});
