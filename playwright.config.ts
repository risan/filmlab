import { defineConfig, devices } from "@playwright/test";

// On WSL, an unused IPv4 port hangs instead of refusing the connection, so the servers use IPv6.
const HARNESS = "http://[::1]:5198";
const APP = "http://[::1]:4198";
const DESKTOP = /(app|film-pages|kept-photos|offline)\.spec\.ts/;
// Software rendering works on every machine, also on servers without a graphics card.
const launchOptions = {
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
};
const chrome = { ...devices["Desktop Chrome"], launchOptions };
// On a sharp screen, the small test photos are already seen in full size, so there is nothing to zoom into.
const safari = { ...devices["Desktop Safari"], deviceScaleFactor: 1 };
const firefox = {
  ...devices["Desktop Firefox"],
  // Without a window, Firefox has no WebGL on Linux.
  headless: false,
  // Playwright turns off the colour profiles of photos. This is what everybody has.
  launchOptions: { firefoxUserPrefs: { "gfx.color_management.mode": 2 } },
};
// Without its isMobile, because Firefox then hangs when a test sets the size that the page already has.
const { viewport, deviceScaleFactor, hasTouch } = devices["Pixel 7"];
const firefoxPhone = { ...firefox, viewport, deviceScaleFactor, hasTouch };

export default defineConfig({
  testDir: "tests/e2e",
  workers: 2,
  fullyParallel: true,
  // The computers of GitHub draw more slowly.
  timeout: process.env.CI ? 120_000 : 60_000,
  expect: { timeout: process.env.CI ? 15_000 : 5_000 },
  reporter: [["list"]],
  // Requests that go through a service worker cannot be changed by a test. Only offline.spec.ts turns them on.
  use: { trace: "retain-on-failure", serviceWorkers: "block" },
  projects: [
    {
      name: "chrome-package",
      testMatch: "package.spec.ts",
      use: { ...chrome, baseURL: HARNESS },
    },
    {
      name: "chrome-engine",
      testMatch: "engine.spec.ts",
      use: { ...chrome, baseURL: HARNESS },
    },
    {
      name: "chrome-desktop",
      testMatch: DESKTOP,
      use: { ...chrome, baseURL: APP },
    },
    {
      name: "chrome-phone",
      testMatch: "phone.spec.ts",
      use: { ...devices["Pixel 7"], launchOptions, baseURL: APP },
    },
    {
      name: "safari-package",
      testMatch: "package.spec.ts",
      use: { ...safari, baseURL: HARNESS },
    },
    {
      name: "safari-engine",
      testMatch: "engine.spec.ts",
      use: { ...safari, baseURL: HARNESS },
    },
    { name: "safari-desktop", testMatch: DESKTOP, use: { ...safari, baseURL: APP } },
    {
      name: "safari-phone",
      testMatch: "phone.spec.ts",
      use: { ...devices["iPhone 15"], baseURL: APP },
    },
    {
      name: "firefox-package",
      testMatch: "package.spec.ts",
      use: { ...firefox, baseURL: HARNESS },
    },
    {
      name: "firefox-engine",
      testMatch: "engine.spec.ts",
      use: { ...firefox, baseURL: HARNESS },
    },
    { name: "firefox-desktop", testMatch: DESKTOP, use: { ...firefox, baseURL: APP } },
    {
      name: "firefox-phone",
      testMatch: "phone.spec.ts",
      use: { ...firefoxPhone, baseURL: APP },
    },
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
