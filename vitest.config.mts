import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["lib/**/*.test.ts"] },
  // Server modules import "server-only", which throws outside Next.js.
  resolve: { alias: { "server-only": fileURLToPath(new URL("./lib/testStubs/serverOnly.ts", import.meta.url)) } },
});
