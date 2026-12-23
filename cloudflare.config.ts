import { defineConfig } from "cf/config";

// Static files only: Cloudflare serves them for free, and there is no server code.
export default defineConfig({
  worker: {
    name: "filmlab",
    compatibilityDate: "2026-10-01",
    domains: ["filmlab.risanb.com"],
    assets: {
      notFoundHandling: "404-page",
    },
  },
});
