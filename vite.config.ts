import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [vue()],
  build: { target: "es2023", chunkSizeWarningLimit: 2200 },
  worker: { format: "es" },
  // Used only inside workers, where the development server finds them late and reloads the page.
  optimizeDeps: {
    include: ["@colorhythm/libraw-wasm", "libheif-js/libheif-wasm/libheif-bundle.mjs"],
  },
  test: { include: ["tests/unit/**/*.test.ts"], maxWorkers: 2 },
});
