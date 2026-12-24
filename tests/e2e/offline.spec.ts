import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { gzipSync } from "node:zlib";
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
  private readonly waiting: (() => void)[] = [];
  /** A letter in front of the names of files that change with a version. The old names are gone then. */
  version = "";
  mode: "up" | "down" = "up";
  /** Requests that get no answer until goOn(), and those that only get the start of one. */
  stuck = /^$/;
  half = /^$/;
  broken = /^$/;
  change = (_path: string, text: string) => text;

  constructor(private readonly server: Server) {
    server.on("request", (request, response) => {
      const path = new URL(request.url!, "http://site").pathname;
      if (this.mode === "down") {
        request.socket.destroy();
      } else if (this.stuck.test(path)) {
        this.waiting.push(() => this.answer(path, response));
      } else {
        this.answer(path, response);
      }
    });
  }

  goOn(): void {
    this.stuck = /^$/;
    this.waiting.splice(0).forEach((answer) => answer());
  }

  private answer(path: string, response: ServerResponse): void {
    const stocks = readdirSync("dist/stocks")[0]!;
    const original = path
      .replace(`/assets/index-${this.version}`, "/assets/index-")
      .replace(`/stocks/${this.version}`, "/stocks/");
    const isGone = this.version && original === path && /index-|stocks/.test(path);
    const file = join("dist", normalize(path === "/" ? "index.html" : original));

    if (isGone || !existsSync(file) || this.broken.test(path)) {
      response.writeHead(404).end();

      return;
    }

    let body = readFileSync(file);

    if (/^\/$|\.js$/.test(path)) {
      const text = body
        .toString()
        .replace("<body>", `<body data-version="${this.version}">`)
        .replaceAll("assets/index-", `assets/index-${this.version}`)
        .replaceAll(stocks, this.version + stocks);
      body = Buffer.from(this.change(path, text));
    }

    // Like a real server, so the worker has to give the page on as it was before.
    const packed = gzipSync(body);
    response.writeHead(200, {
      ...securityHeaders,
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
      "Content-Encoding": "gzip",
      "Content-Length": packed.length,
      "Cache-Control": "no-store",
    });

    if (this.half.test(path)) {
      response.write(packed.subarray(0, 100));
    } else {
      response.end(packed);
    }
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
    const cache = await caches.open("filmlab");

    // Safari keeps a file twice when two requests for it overlap.
    return [...new Set((await cache.keys()).map(({ url }) => new URL(url).pathname))];
  });
const storedFilms = async (page: Page, version = "") =>
  (await storedFiles(page)).filter((path) =>
    new RegExp(`/stocks/${version}\\w{12}/.+bin$`).test(path),
  ).length;
const ALL_FILMS = 54;

/** Opens the app and waits until it could do so without internet. */
async function visit(page: Page, site: Site): Promise<void> {
  await page.goto(site.url);
  await waitForPhoto(page);
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

async function isDrawn(page: Page, photo: string): Promise<void> {
  await page.getByRole("button", { name: photo }).click();
  await expect(page.getByText("Opening photo…")).toBeHidden();
  await expect(page.locator(".frame .handle")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
}

async function canBeSaved(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const onlyThis = page.getByRole("button", { name: "This photo", exact: true });

  if (await onlyThis.isVisible()) {
    await onlyThis.click();
  }

  await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save photo" }).click(),
  ]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
}

const versionOf = (page: Page) => page.locator("body").getAttribute("data-version");

test("opens without internet after one visit, with the films that were looked at", async ({
  page,
  site,
}) => {
  await visit(page, site);
  const first = await storedFiles(page);
  // Nobody has to load 6 MB for a first look.
  expect(first).not.toContainEqual(expect.stringContaining("libraw"));
  expect(first).not.toContainEqual(expect.stringContaining("fomapan_100"));
  await page.getByRole("button", { name: "Black and white" }).click();
  await page.locator(".film", { hasText: "Fomapan 100" }).click();
  await expect(page.getByText("Loading film…")).toBeHidden();
  await expect
    .poll(() => storedFiles(page))
    .toContainEqual(expect.stringContaining("foma_fomapan_100.bin"));
  await addPhotos(page, "rotated.jpg");
  // Kept photos need no internet either.
  await page.waitForTimeout(1000);

  site.mode = "down";
  await page.reload();
  await waitForPhoto(page);
  await expect(page.getByRole("heading", { name: "Fomapan 100" })).toBeVisible();
  await isDrawn(page, "Photo 1, rotated.jpg");
  await canBeSaved(page);
});

test("what was used before the worker was ready is there without internet as well", async ({
  page,
  site,
}) => {
  site.stuck = /^\/sw\.js$/;
  await page.goto(`${site.url}#look=3&film=kodak_kodachrome_64`);
  await waitForPhoto(page);
  await expect(page.getByRole("heading", { name: "Kodak Kodachrome 64" })).toBeVisible();
  await addPhotos(page, "photo.dng");
  await isDrawn(page, "Photo 1, photo.dng");
  site.goOn();
  await expect
    .poll(async () => (await storedFiles(page)).filter((path) => /kodachrome_64|libraw/.test(path)))
    .toHaveLength(2);
  site.mode = "down";
  await page.reload();
  await waitForPhoto(page);
  await isDrawn(page, "Photo 1, photo.dng");
});

test("the second visit stores all films and decoders, also when one file is missing", async ({
  page,
  site,
}) => {
  await visit(page, site);
  site.broken = /latin-ext/;
  await page.reload();
  await waitForPhoto(page);
  await expect.poll(() => storedFilms(page), { timeout: 20_000 }).toBe(ALL_FILMS);
  // It is tried again.
  site.broken = /^$/;
  await page.reload();
  await expect
    .poll(() => storedFiles(page))
    .toContainEqual(expect.stringContaining("archivo-latin-ext"));

  site.mode = "down";
  await page.goto(`${site.url}#look=3&film=kodak_kodachrome_64`);
  await page.reload();
  await waitForPhoto(page);
  await addPhotos(page, "photo.dng", "photo.heic");
  // One by one, because an error of one photo is gone when the next one opens.
  await isDrawn(page, "Photo 1, photo.dng");
  await canBeSaved(page);
  await isDrawn(page, "Photo 2, photo.heic");
  await canBeSaved(page);
});

test("the installed app stores everything at once, and data saver stops that", async ({
  page,
  site,
}) => {
  await page.addInitScript(() => {
    const { matchMedia } = window;
    window.matchMedia = (query) =>
      query.includes("standalone") ? ({ matches: true } as MediaQueryList) : matchMedia(query);
    Object.defineProperty(navigator, "connection", {
      get: () => ({ saveData: localStorage.getItem("save") !== null }),
    });
  });
  await page.goto(`${site.url}missing`);
  await page.evaluate(() => localStorage.setItem("save", "yes"));
  await visit(page, site);
  await page.reload();
  await waitForPhoto(page);
  await page.waitForTimeout(1000);
  expect(await storedFilms(page)).toBeLessThan(20);

  await page.evaluate(async () => {
    localStorage.clear();
    await (await navigator.serviceWorker.ready).unregister();
    await caches.delete("filmlab");
  });
  await visit(page, site);
  await expect.poll(() => storedFilms(page), { timeout: 20_000 }).toBe(ALL_FILMS);
});

test("a new version is there at once, and is complete without internet", async ({
  page,
  context,
  site,
}) => {
  await visit(page, site);
  await page.reload();
  await expect.poll(() => storedFilms(page), { timeout: 20_000 }).toBe(ALL_FILMS);
  site.version = "b";
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("b");
  // Its files wait next to the old ones, until no page of the version before is open.
  await expect.poll(() => storedFilms(page, "b"), { timeout: 20_000 }).toBe(ALL_FILMS);
  expect(await storedFilms(page)).toBe(ALL_FILMS);

  await page.close();
  let next = await context.newPage();
  await expect
    .poll(
      async () => {
        // It takes over between two visits, a moment after the last page was closed.
        await next.close();
        next = await context.newPage();
        await next.goto(site.url);
        await waitForPhoto(next);

        return storedFilms(next);
      },
      { timeout: 30_000 },
    )
    .toBe(0);
  site.mode = "down";
  await next.reload();
  await waitForPhoto(next);
  expect(await versionOf(next)).toBe("b");
  expect(await storedFilms(next, "b")).toBe(ALL_FILMS);
});

for (const [name, change] of [
  ["never answers", { stuck: /./ }],
  ["stops in the middle of the page", { half: /^\/$/ }],
  ["stops before the start of a new version", { version: "b", stuck: /assets\/index-b/ }],
] as const) {
  test(`a connection that ${name} does not keep anybody from the app`, async ({ page, site }) => {
    await visit(page, site);
    Object.assign(site, change);
    await page.goto(site.url, { waitUntil: "commit" });
    await expect(page.getByRole("tab", { name: "Film" })).toBeVisible({ timeout: 15_000 });
    expect(await versionOf(page)).toBe("");
  });
}

test("the site still works when nothing can be stored or read", async ({ page, site }) => {
  // The first word of each function that uses the storage.
  site.change = (path, text) =>
    path === "/sw.js"
      ? text
          .replace("async function stored(path) {", "$& return undefined;")
          .replace(
            "async function activate() {",
            "$& caches.open = async () => { throw new Error('Full'); };",
          )
      : text;
  await visit(page, site);
  await page.reload();
  await waitForPhoto(page);
  await page.getByRole("button", { name: "Black and white" }).click();
  await page.locator(".film", { hasText: "Fomapan 100" }).click();
  await expect(page.getByText("Loading film…")).toBeHidden();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
