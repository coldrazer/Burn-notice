import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    isolate: false,
    coverage: {
      provider: "v8",
      include: ["src/domain/**/*.ts", "src/server/scenarios.ts", "src/server/migrations.ts"],
      reporter: ["text", "text-summary"],
      thresholds: { "src/domain/**": { branches: 80, lines: 90 } },
      exclude: ["src/**/*.test.ts"],
    },
  },
});
