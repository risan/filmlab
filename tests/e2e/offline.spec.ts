import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { expect, test as base, type Page } from "@playwright/test";
import { addPhotos, securityHeaders, waitForPhoto } from "./app-page";

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

/** The built site on a server that can go away, slow down and publish a new version. */
class Site {
  requests: string[] = [];
  /** Changes the text of the page and the service worker, like a new version does. */
  version = "";
  mode: "up" | "down" | "stuck" = "up";

  constructor(private readonly server: Server) {
    server.on("request", (request, response) => {
      const path = new URL(request.url!, "http://site").pathname;
      this.requests.push(path);

      if (this.mode === "down") {
        request.socket.destroy();

        return;
      }

      if (this.mode === "stuck") {
        return;
      }

      const file = join("dist", normalize(path === "/" ? "index.html" : path));

      try {
        let body = readFileSync(file);

        if (path === "/" || path === "/sw.js") {
          body = Buffer.from(
            body
              .toString()
              .replace("<body>", `<body data-version="${this.version}">`)
              .replace(/VERSION = "\w+"/, (text) => text.replace(/"$/, `${this.version}"`)),
          );
        }

        response.writeHead(200, {
          ...securityHeaders,
          "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
          // So that only the service worker can have it.
          "Cache-Control": "no-store",
        });
        response.end(body);
      } catch {
        response.writeHead(404).end();
      }
    });
  }

  get url(): string {
    return `http://localhost:${(this.server.address() as AddressInfo).port}/`;
  }
}

/** A normal window, because a private one in Safari has no service workers. */
const test = base.extend<{ site: Site }>({
  // The first argument of a fixture has to be a pattern.
  // oxlint-disable-next-line no-empty-pattern
  site: async ({}, use) => {
    const server = createServer();
    await new Promise<void>((resolve) => {
      server.listen(0, "localhost", resolve);
    });
    await use(new Site(server));
    server.closeAllConnections();
    server.close();
  },
  context: async ({ browserName, playwright, launchOptions, headless, viewport }, use) => {
    const folder = mkdtempSync(join(tmpdir(), "filmlab-"));
    const context = await playwright[browserName].launchPersistentContext(folder, {
      ...launchOptions,
      headless,
      viewport,
      serviceWorkers: "allow",
    });
    await use(context);
    await context.close();
    rmSync(folder, { recursive: true, force: true });
  },
});

const storedFiles = (page: Page) =>
  page.evaluate(async () => {
    const names = await caches.keys();
    const lists = await Promise.all(
      names.map(async (name) => (await (await caches.open(name)).keys()).map(({ url }) => url)),
    );

    return { caches: names.length, paths: lists.flat().map((url) => new URL(url).pathname) };
  });

/** Opens the app and waits until it could do so without internet. */
async function visit(page: Page, site: Site): Promise<void> {
  await page.goto(site.url);
  await waitForPhoto(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

test("opens without internet after one visit, with the films that were looked at", async ({
  page,
  site,
}) => {
  await visit(page, site);
  const first = await storedFiles(page);
  // Nobody has to load 6 MB for a first look.
  expect(first.paths).not.toContainEqual(expect.stringContaining("libraw"));
  expect(first.paths).not.toContainEqual(expect.stringContaining("fomapan_100"));
  await page.getByRole("button", { name: "Black and white" }).click();
  await page.locator(".film", { hasText: "Fomapan 100" }).click();
  await expect(page.getByText("Loading film…")).toBeHidden();
  await expect
    .poll(async () => (await storedFiles(page)).paths)
    .toContainEqual(expect.stringContaining("foma_fomapan_100.bin"));
  await addPhotos(page, "rotated.jpg");
  // Kept photos need no internet either.
  await page.waitForTimeout(1000);

  site.mode = "down";
  await page.reload();
  await waitForPhoto(page);
  await expect(page.getByRole("button", { name: "Photo 1, rotated.jpg" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Fomapan 100" })).toBeVisible();
  await expect(page.locator(".frame .handle")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save photo" }).click(),
  ]);
});

test("the second visit stores all films and decoders", async ({ page, site }) => {
  await visit(page, site);
  await page.reload();
  await waitForPhoto(page);
  await expect
    .poll(
      async () => (await storedFiles(page)).paths.filter((path) => path.endsWith(".bin")).length,
      {
        timeout: 20_000,
      },
    )
    .toBe(54);
  const { paths } = await storedFiles(page);
  expect(paths).toContainEqual(expect.stringContaining("libraw"));
  expect(new Set(paths).size).toBe(paths.length);

  site.mode = "down";
  await page.goto(`${site.url}#look=3&film=kodak_kodachrome_64`);
  await page.reload();
  await waitForPhoto(page);
  await addPhotos(page, "photo.dng", "photo.heic");
  await expect(page.getByRole("heading", { name: "Kodak Kodachrome 64" })).toBeVisible();
  await page.getByRole("button", { name: "Photo 2, photo.heic" }).click();
  await expect(page.locator(".frame .handle")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a new version is there at once, and takes over what is stored", async ({
  page,
  context,
  site,
}) => {
  const version = (tab: Page) => tab.locator("body").getAttribute("data-version");
  await visit(page, site);
  await page.reload();
  await expect
    .poll(
      async () => (await storedFiles(page)).paths.filter((path) => path.endsWith(".bin")).length,
      {
        timeout: 20_000,
      },
    )
    .toBe(54);
  site.version = "b";
  await page.reload();
  await waitForPhoto(page);
  expect(await version(page)).toBe("b");
  // Its own files wait next to the old ones, until no page of the version before is open.
  await expect.poll(async () => (await storedFiles(page)).caches).toBe(2);
  site.mode = "down";
  await page.reload();
  await waitForPhoto(page);
  expect(await version(page)).toBe("");

  site.mode = "up";
  await page.close();
  site.requests = [];
  let next = await context.newPage();
  await expect
    .poll(
      async () => {
        // It takes over between two visits, a moment after the last page was closed.
        await next.close();
        next = await context.newPage();
        await next.goto(site.url);
        await waitForPhoto(next);

        return (await storedFiles(next)).caches;
      },
      { timeout: 30_000 },
    )
    .toBe(1);
  site.mode = "down";
  await next.reload();
  await waitForPhoto(next);
  expect(await version(next)).toBe("b");
  // Nothing that both versions share was loaded a second time.
  expect(site.requests.filter((path) => path.startsWith("/stocks/"))).toEqual([]);
  expect((await storedFiles(next)).paths.filter((path) => path.endsWith(".bin"))).toHaveLength(54);
});

test("a connection that hangs does not keep anybody from the app", async ({ page, site }) => {
  await visit(page, site);
  site.mode = "stuck";
  await page.reload({ waitUntil: "commit" });
  await expect(page.getByRole("tab", { name: "Film" })).toBeVisible({ timeout: 15_000 });
});
