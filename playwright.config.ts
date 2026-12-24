import { defineConfig, devices } from "@playwright/test";

// On WSL, an unused IPv4 port hangs instead of refusing the connection, so the servers use IPv6.
const HARNESS = "http://[::1]:5198";
const APP = "http://[::1]:4198";
// Software rendering works on every machine, also on servers without a graphics card.
const args = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

export default defineConfig({
  testDir: "tests/e2e",
  workers: 2,
  fullyParallel: true,
  // The computers of GitHub draw more slowly.
  timeout: process.env.CI ? 120_000 : 60_000,
  expect: { timeout: process.env.CI ? 15_000 : 5_000 },
  reporter: [["list"]],
  use: { launchOptions: { args }, trace: "retain-on-failure" },
  projects: [
    {
      name: "package",
      testMatch: "package.spec.ts",
      use: { ...devices["Desktop Chrome"], baseURL: HARNESS },
    },
    {
      name: "engine",
      testMatch: "engine.spec.ts",
      use: { ...devices["Desktop Chrome"], baseURL: HARNESS },
    },
    {
      name: "desktop",
      testMatch: "app.spec.ts",
      use: { ...devices["Desktop Chrome"], baseURL: APP },
    },
    { name: "phone", testMatch: "phone.spec.ts", use: { ...devices["Pixel 7"], baseURL: APP } },
  ],
  // Always own servers: one that is already running can belong to another copy of the project.
  webServer: [
    {
      command: "npx vite --port 5198 --strictPort --host ::1",
      url: `${HARNESS}/tests/e2e/harness.html`,
    },
    {
      // Builds first, so the tests never run against an old site.
      command: "npx vite build && npx vite preview --port 4198 --strictPort --host ::1",
      url: APP,
    },
  ],
});
