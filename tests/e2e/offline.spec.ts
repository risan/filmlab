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

const readVersion = () => /"version":"(\w+)"/.exec(readFileSync("dist/index.html", "utf8"))![1]!;

/** The built site on a server that can go away, slow down and publish a new version. */
class Site {
  private readonly waiting: (() => void)[] = [];
  /** A letter in front of all names that have a hash. The names of the version before are gone then. */
  version = "";
  private isDown = false;
  /** Requests that get no answer until goOn(), and those that only get the start of one. */
  stuck = /^$/;
  half = /^$/;
  missing = /^$/;
  isWebPage = /^$/;
  /** Another answer for the page itself. */
  page?: { status: number; html: string };
  requests: string[] = [];
  /** Only now, because Playwright builds the site after it has read this file. */
  readonly id = readVersion();
  /** What has a hash in its name. */
  private readonly hashed = [...readdirSync("dist/assets"), ...readdirSync("dist/stocks")].filter(
    (name) => !name.endsWith(".map"),
  );

  constructor(private readonly server: Server) {
    server.on("request", (request, response) => {
      const path = new URL(request.url!, "http://site").pathname;
      this.requests.push(path);

      if (this.isDown) {
        request.socket.destroy();
      } else if (this.stuck.test(path)) {
        this.waiting.push(() => this.answer(path, response));
      } else {
        this.answer(path, response);
      }
    });
  }

  /** Also ends what is still under way. A browser waits for a few open connections before it tries a new one. */
  goDown(): void {
    this.isDown = true;
    this.server.closeAllConnections();
  }

  goUp(): void {
    this.isDown = false;
  }

  goOn(): void {
    this.stuck = /^$/;
    this.waiting.splice(0).forEach((answer) => answer());
  }

  private answer(path: string, response: ServerResponse): void {
    if (path === "/" && this.page) {
      response.writeHead(this.page.status, { "Content-Type": "text/html" }).end(this.page.html);

      return;
    }

    if (this.isWebPage.test(path)) {
      response.writeHead(200, { "Content-Type": "text/html" }).end("Please sign in");

      return;
    }

    const [folder, name = ""] = path.slice(1).split("/");
    const isHashed = folder === "assets" || folder === "stocks";
    const original =
      isHashed && name.startsWith(this.version)
        ? path.replace(`/${this.version}`, "/").replace(/^\/(assets|stocks)(?!\/)/, "/$1/")
        : path;
    const isGone = isHashed && !name.startsWith(this.version);
    const file = join("dist", normalize(path === "/" ? "index.html" : original));

    if (isGone || !existsSync(file) || this.missing.test(path)) {
      response.writeHead(404).end();

      return;
    }

    let body = readFileSync(file);

    if (path === "/" || (isHashed && /\.(js|css)$/.test(path))) {
      let text = body.toString().replace("<body>", `<body data-version="${this.version}">`);

      for (const hashed of [...this.hashed, this.id]) {
        text = text.replaceAll(hashed, this.version + hashed);
      }

      body = Buffer.from(text);
    }

    // Like a real server, so the worker has to give the page on as it was before.
    const packed = gzipSync(body);
    response.writeHead(200, {
      ...securityHeaders,
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
      "Content-Encoding": "gzip",
      "Content-Length": packed.length,
      // So nothing but the service worker can have it.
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
const storedLike = async (page: Page, pattern: RegExp) =>
  (await storedFiles(page)).filter((path) => pattern.test(path)).length;
/** Waits until a version is here as a whole. */
const everything = (page: Page, version = "") =>
  expect
    .poll(() => storedFiles(page), { timeout: 20_000 })
    .toContain(`/stored-files/${version}${readVersion()}`);

/** Opens the app and waits until it could do so without internet. */
async function visit(page: Page, site: Site): Promise<void> {
  await page.goto(site.url);
  await waitForPhoto(page);
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

/** An error takes the place of the photo, so it is not enough that nothing is loading any more. */
async function isDrawn(page: Page, photo: string): Promise<void> {
  await page.getByRole("button", { name: photo }).click();
  await expect(page.getByText("Opening photo…")).toBeHidden();
  await expect(page.getByText("Loading film…")).toBeHidden();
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

/** Photos and looks are stored a moment after a change. */
const settle = (page: Page) => page.waitForTimeout(1000);
const versionOf = (page: Page) => page.locator("body").getAttribute("data-version");
const SAMPLE = "Photo 1, desert.jpg";

test("opens without internet after one visit, with the films that were looked at", async ({
  page,
  site,
}) => {
  await visit(page, site);
  // Nobody has to load 6 MB for a first look.
  expect(await storedLike(page, /raw|heic|fomapan_100/)).toBe(0);
  await expect.poll(() => storedLike(page, /samples/)).toBe(3);
  await page.getByRole("button", { name: "Black and white" }).click();
  await page.locator(".film", { hasText: "Fomapan 100" }).click();
  await expect.poll(() => storedLike(page, /fomapan_100/)).toBe(1);

  site.goDown();
  await page.reload();
  await waitForPhoto(page);
  await expect(page.getByRole("heading", { name: "Fomapan 100" })).toBeVisible();
  await isDrawn(page, SAMPLE);
  site.goUp();
  await addPhotos(page, "rotated.jpg");
  await settle(page);
  site.goDown();
  await page.reload();
  await waitForPhoto(page);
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
  // Its small picture in the list is developed already, so choosing it later asks for nothing.
  await page.getByRole("button", { name: "Slide", exact: true }).click();
  const velvia = page.locator(".film", { hasText: "Velvia 50" });
  await expect(velvia.locator("canvas")).toHaveAttribute("data-shown", /./);
  site.goOn();
  await expect.poll(() => storedLike(page, /kodachrome_64|libraw/)).toBe(2);
  await velvia.click();
  await expect.poll(() => storedLike(page, /velvia_50/)).toBe(1);
  // The other decoder is 2 MB that nobody asked for.
  expect(await storedLike(page, /heic/)).toBe(0);
  await settle(page);

  site.goDown();
  await page.reload();
  await waitForPhoto(page);
  await expect(page.getByRole("heading", { name: "Velvia 50" })).toBeVisible();
  await isDrawn(page, "Photo 1, photo.dng");
});

test("the second visit stores all films and decoders, also when something is missing", async ({
  page,
  site,
}) => {
  await visit(page, site);
  site.missing = /latin-ext/;
  // The worker from the first visit is enough.
  site.stuck = /^\/sw\.js$/;
  await page.reload();
  await waitForPhoto(page);
  await expect.poll(() => storedLike(page, /stocks/), { timeout: 20_000 }).toBe(54);
  // It is tried again.
  site.missing = /^$/;
  await page.reload();
  await everything(page);

  site.goDown();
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
  await addPhotos(page, "photo.dng");
  await expect.poll(() => storedLike(page, /libraw/)).toBe(1);
  await settle(page);
  expect(await storedLike(page, /stocks/)).toBeLessThan(20);
  expect(site.requests).not.toContainEqual(expect.stringContaining("heic"));

  await page.evaluate(() => localStorage.removeItem("save"));
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.ready).unregister();
    await caches.delete("filmlab");
  });
  await visit(page, site);
  await everything(page);
});

test("a new version is there at once, and takes the place of the old one when it is complete", async ({
  page,
  context,
  site,
}) => {
  await visit(page, site);
  await page.reload();
  await everything(page);
  // Another tab stays open with the old version.
  const old = await context.newPage();
  await old.goto(site.url);
  await waitForPhoto(old);

  site.version = "b";
  site.missing = /tri_x|trix/;
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("b");
  await isDrawn(page, SAMPLE);
  await expect.poll(() => storedLike(page, /stocks\/b/), { timeout: 20_000 }).toBeGreaterThan(40);
  await settle(page);
  // Not all of it is here, so the old one is still the better choice without internet.
  site.goDown();
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("");
  await isDrawn(page, SAMPLE);

  site.goUp();
  site.missing = /^$/;
  await page.reload();
  await everything(page, "b");
  await expect.poll(() => storedLike(page, /\/(assets|stocks)\/(?!b)/)).toBe(0);
  site.goDown();
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("b");
  await isDrawn(page, SAMPLE);
  await canBeSaved(page);
});

for (const [name, change] of [
  ["never answers", { stuck: /./ }],
  ["stops in the middle of the page", { half: /^\/$/ }],
  ["stops before the scripts of a new version", { version: "b", stuck: /assets\/bindex/ }],
  ["stops before the films of a new version", { version: "b", half: /stocks\/b/ }],
  ["ends in a message of the server", { page: { status: 429, html: "Too many requests" } }],
] as const) {
  test(`a connection that ${name} does not keep anybody from the app`, async ({ page, site }) => {
    await visit(page, site);
    await expect.poll(() => storedLike(page, /samples/)).toBe(3);
    Object.assign(site, change);
    const start = Date.now();
    await page.goto(site.url, { waitUntil: "commit" });
    await expect(page.getByRole("button", { name: SAMPLE })).toBeVisible({ timeout: 25_000 });
    // Five seconds, and not again for each file.
    expect(Date.now() - start).toBeLessThan(9000);
    expect(await versionOf(page)).toBe("");
    await isDrawn(page, SAMPLE);
  });
}

test("an older version without a list can be published again", async ({ page, site }) => {
  await visit(page, site);
  site.page = { status: 200, html: "The version from before" };
  await page.reload();
  await expect(page.getByText("The version from before")).toBeVisible();
});

test("a web page in the place of a script is not stored, and a missing icon does not matter", async ({
  page,
  site,
}) => {
  site.missing = /icon/;
  await visit(page, site);
  site.version = "b";
  site.isWebPage = /assets\/bindex.*js/;
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("");
  site.isWebPage = /^$/;
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("b");
  await isDrawn(page, SAMPLE);
});

test("without everything, the version opens whose films were used", async ({ page, site }) => {
  await visit(page, site);
  await page.getByRole("button", { name: "Black and white" }).click();
  await page.locator(".film", { hasText: "Fomapan 100" }).click();
  await expect.poll(() => storedLike(page, /fomapan_100/)).toBe(1);
  await expect.poll(() => storedLike(page, /stored-used/)).toBe(1);
  await settle(page);
  site.version = "b";
  // It can start, but its films do not arrive.
  site.stuck = /stocks\/b\w+\/(?!core|kodak_portra_400\.)/;
  await page.reload();
  await expect.poll(() => versionOf(page)).toBe("b");
  await expect(page.getByRole("heading", { name: "Fomapan 100" })).toBeVisible();

  site.goDown();
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("");
  await isDrawn(page, SAMPLE);
});

test("two versions that are stored at the same time leave the newer one whole", async ({
  page,
  context,
  site,
}) => {
  await visit(page, site);
  // The second visit stores everything of the first version, and gets stuck with one file.
  site.stuck = /velvia_50/;
  await page.reload();
  await waitForPhoto(page);
  await settle(page);
  site.version = "b";
  const next = await context.newPage();
  await next.goto(site.url);
  await waitForPhoto(next);
  expect(await versionOf(next)).toBe("b");
  const startOfNext = await storedLike(next, /\/b/);
  expect(startOfNext).toBeGreaterThan(5);
  site.version = "";
  site.goOn();
  await everything(next);
  await settle(next);
  expect(await storedLike(next, /\/b/)).toBeGreaterThanOrEqual(startOfNext);

  site.version = "b";
  await next.reload();
  await everything(next, "b");
  site.goDown();
  await next.reload();
  await waitForPhoto(next);
  expect(await versionOf(next)).toBe("b");
  await isDrawn(next, SAMPLE);
  await canBeSaved(next);
});

test("a message of the server is shown to those who have nothing stored", async ({
  page,
  site,
}) => {
  await visit(page, site);
  await page.evaluate(() => caches.delete("filmlab"));
  site.page = { status: 429, html: "Too many requests" };
  await page.reload();
  await expect(page.getByText("Too many requests")).toBeVisible();
});

for (const name of ["open", "match", "put"] as const) {
  test(`the site works when the storage fails to ${name}`, async ({
    page,
    context,
    site,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "Playwright only reaches the worker of Chromium");
    await visit(page, site);
    const [worker] = context.serviceWorkers();
    await worker!.evaluate((method) => {
      const owner: object = method === "open" ? CacheStorage.prototype : Cache.prototype;
      Object.assign(owner, { [method]: () => Promise.reject(new Error("Full")) });
    }, name);

    await page.reload();
    await waitForPhoto(page);
    await page.getByRole("button", { name: "Black and white" }).click();
    await page.locator(".film", { hasText: "Fomapan 100" }).click();
    await isDrawn(page, SAMPLE);
    await canBeSaved(page);
  });
}
