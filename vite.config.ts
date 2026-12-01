import { defineConfig } from "vitest/config";

export default defineConfig({
  optimizeDeps: {
    exclude: ["maplibre-gl"],
  },
  test: {
    deps: {
      optimizer: {
        client: {
          include: ["happy-dom"],
        },
      },
    },
  },
});