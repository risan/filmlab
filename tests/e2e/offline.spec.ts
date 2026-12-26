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

/** The version after the built one. All its hashes start like this. */
const NEXT = "v2_";
/** A file has its hash at the end of the name, and the folder of the films is one. */
const HASH = /(?:(?<=-)[\w-]{8}\.\w+|^\w+)$/;

/** The built site on a server that can go away, slow down and publish a new version. */
class Site {
  private readonly waiting: (() => void)[] = [];
  /** The start of all hashes. The names of the version before are gone then. */
  version = "";
  private isDown = false;
  /** Requests that get no answer until goOn(), and those that only get the start of one. */
  stuck = /^$/;
  half = /^$/;
  /** Requests whose connection ends without an answer. */
  cut = /^$/;
  missing = /^$/;
  isWebPage = /^$/;
  /** Another answer for the page itself. */
  page?: { status: number; html: string };
  requests: string[] = [];
  /** At the start of the worker, so the browser takes it for a new one. */
  worker = "";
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

      if (this.isDown || this.cut.test(path)) {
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

  private rename(name: string): string {
    return name.replace(HASH, (hash) => this.version + hash.slice(this.version.length));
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
    const original = this.hashed.find((known) => this.rename(known) === name);
    const isGone = isHashed && !original;
    const file = join(
      "dist",
      normalize(path === "/" ? "index.html" : path.replace(name, original ?? name)),
    );

    if (isGone || !existsSync(file) || this.missing.test(path)) {
      response.writeHead(404).end();

      return;
    }

    let body = readFileSync(file);

    if (path === "/" || (isHashed && /\.(js|css)$/.test(path))) {
      let text = body.toString().replace("<body>", `<body data-version="${this.version}">`);

      for (const hashed of [...this.hashed, this.id]) {
        text = text.replaceAll(hashed, this.rename(hashed));
      }

      body = Buffer.from(text);
    }

    if (path === "/sw.js") {
      body = Buffer.from(this.worker + body.toString());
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
    .toContain(`/stored-files/${version}${readVersion().slice(version.length)}`);

/** Opens the app and waits until it could do so without internet. */
async function visit(page: Page, site: Site): Promise<void> {
  await page.goto(site.url);
  await waitForPhoto(page);
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

/** An error takes the place of the photo, so it is not enough that nothing is loading any more. */
async function isDrawn(page: Page, photo: string | RegExp): Promise<void> {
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
const OLD = /^\/(assets|stocks)\/(?!.*v2_)/;
const NEW = /^\/(assets|stocks)\/.*v2_/;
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
  await expect.poll(() => storedLike(page, /stocks/), { timeout: 20_000 }).toBe(66);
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
  // Another tab stays open with the old version, and has never opened a raw photo.
  const old = await context.newPage();
  await old.goto(site.url);
  await waitForPhoto(old);

  site.version = NEXT;
  site.missing = /tri_x|trix/;
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe(NEXT);
  await isDrawn(page, SAMPLE);
  await expect.poll(() => storedLike(page, /stocks\/v2_/), { timeout: 20_000 }).toBeGreaterThan(40);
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
  await everything(page, NEXT);
  await settle(page);
  site.goDown();
  await addPhotos(old, "photo.dng");
  await isDrawn(old, "Photo 1, photo.dng");
  await old.close();

  // Nobody needs the old one any more.
  site.goUp();
  await page.reload();
  await expect.poll(() => storedLike(page, OLD)).toBe(0);
  site.goDown();
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe(NEXT);
  await isDrawn(page, /^Photo 1, /);
  await canBeSaved(page);
});

for (const [name, change] of [
  ["never answers", { stuck: /./ }],
  ["stops in the middle of the page", { half: /^\/$/ }],
  ["stops before the scripts of a new version", { version: NEXT, stuck: /assets\/index-v2_/ }],
  ["stops before the films of a new version", { version: NEXT, half: /stocks\/v2_/ }],
  ["ends in a message of the server", { page: { status: 429, html: "Too many requests" } }],
  [
    "ends in the page of a hotel",
    {
      page: { status: 200, html: '<title>Hotel</title><div id="app">Please sign in</div>' },
      isWebPage: /samples/,
    },
  ],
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
  site.page = {
    status: 200,
    html: `<title>Film Lab: free film simulation</title><div id="app">The version from before</div>`,
  };
  await page.reload();
  await expect(page.getByText("The version from before")).toBeVisible();
});

test("only what develops a photo has to arrive at the first visit", async ({ page, site }) => {
  // Like a visit counter that never answers, so the page never finishes to load.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const script = document.createElement("script");
      script.src = "/never.js";
      document.head.append(script);
    });
  });
  site.stuck = /never|icon-192/;
  site.missing = /archivo|manifest/;
  await page.goto(site.url, { waitUntil: "commit" });
  await waitForPhoto(page);
  await expect.poll(() => storedLike(page, /stored-page/), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => storedLike(page, /samples/)).toBe(3);

  site.goDown();
  await page.goto(site.url, { waitUntil: "commit" });
  await waitForPhoto(page);
  await isDrawn(page, SAMPLE);
});

test("a web page in the place of a script is not stored", async ({ page, site }) => {
  await visit(page, site);
  site.version = NEXT;
  site.isWebPage = /assets\/index-v2_.*js/;
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("");
  site.isWebPage = /^$/;
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe(NEXT);
  await isDrawn(page, SAMPLE);
});

test("a new version waits for the films that were used, but not for one that is gone", async ({
  page,
  site,
}) => {
  await visit(page, site);
  await page.getByRole("button", { name: "Black and white" }).click();
  await page.locator(".film", { hasText: "Fomapan 100" }).click();
  await expect.poll(() => storedLike(page, /fomapan_100/)).toBe(1);
  await settle(page);
  site.version = NEXT;
  site.stuck = /stocks\/v2_.*fomapan_100/;
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("");
  await isDrawn(page, SAMPLE);

  // The connection ends in the middle of it.
  site.goOn();
  await expect.poll(() => storedLike(page, /stocks\/v2_.*fomapan_100/)).toBe(1);
  await page.evaluate(async () => {
    const cache = await caches.open("filmlab");
    const names = (await cache.keys()).map(({ url }) => new URL(url).pathname);
    await Promise.all(
      names.filter((name) => /stocks\/v2_.*fomapan/.test(name)).map((name) => cache.delete(name)),
    );
  });
  site.cut = /stocks\/v2_.*fomapan_100/;
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("");
  await isDrawn(page, SAMPLE);

  site.cut = /^$/;
  site.missing = /fomapan_100/;
  await page.reload();
  await expect.poll(() => versionOf(page)).toBe(NEXT);
});

test("without internet, the version opens that has the decoder of a kept photo", async ({
  page,
  site,
}) => {
  await visit(page, site);
  await addPhotos(page, "photo.dng");
  await isDrawn(page, "Photo 1, photo.dng");
  await expect.poll(() => storedLike(page, /libraw|raw\.worker/)).toBe(2);
  await settle(page);
  site.version = NEXT;
  site.stuck = /assets\/(raw|libraw)/;
  // Reading the kept photos takes a while on a slow computer. Until then, nobody knows what they need.
  await page.evaluate(() => sessionStorage.setItem("slow", "yes"));
  await page.addInitScript(() => {
    if (sessionStorage.getItem("slow")) {
      const listen = IDBOpenDBRequest.prototype.addEventListener;
      IDBOpenDBRequest.prototype.addEventListener = function late(
        this: IDBOpenDBRequest,
        name: string,
        listener: EventListener,
      ) {
        const wait = name === "success" ? 3000 : 0;
        listen.call(this, name, (event) =>
          wait ? setTimeout(() => listener(event), wait) : listener(event),
        );
      } as typeof listen;
    }
  });
  await page.reload();
  await expect.poll(() => versionOf(page)).toBe(NEXT);
  await expect.poll(() => storedLike(page, /stored-page/)).toBe(2);
  await settle(page);

  await page.evaluate(() => sessionStorage.removeItem("slow"));
  site.goDown();
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("");
  await isDrawn(page, "Photo 1, photo.dng");
});

test("the version with the decoder opens, also after something else was looked at", async ({
  page,
  site,
  browserName,
}) => {
  test.skip(browserName === "webkit", "Safari has a decoder for HEIC");
  await visit(page, site);
  await addPhotos(page, "photo.heic", "rotated.jpg");
  await isDrawn(page, "Photo 1, photo.heic");
  await isDrawn(page, "Photo 2, rotated.jpg");
  await expect.poll(() => storedLike(page, /heic/)).toBe(1);
  await settle(page);
  site.version = NEXT;
  site.stuck = /heic/;
  await page.reload();
  await expect.poll(() => versionOf(page)).toBe(NEXT);
  // It is asked for, but does not arrive.
  await page.getByRole("button", { name: "Photo 1, photo.heic" }).click();
  await settle(page);

  site.goDown();
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe("");
  await isDrawn(page, "Photo 1, photo.heic");
  await canBeSaved(page);
});

test("the open tab keeps its files, also when the newer one was closed first", async ({
  page,
  context,
  site,
}) => {
  await visit(page, site);
  await page.reload();
  await everything(page);
  site.version = NEXT;
  site.stuck = /stocks\/v2_.*velvia_50/;
  const newer = await context.newPage();
  await newer.goto(site.url);
  await waitForPhoto(newer);
  expect(await versionOf(newer)).toBe(NEXT);
  await expect.poll(() => storedLike(page, /stocks\/v2_/), { timeout: 20_000 }).toBeGreaterThan(3);
  await newer.close();
  site.goOn();
  await everything(page, NEXT);
  await settle(page);

  site.goDown();
  await addPhotos(page, "photo.dng");
  await isDrawn(page, "Photo 1, photo.dng");
  await canBeSaved(page);
});

test("a version that is complete too late leaves the newer one whole", async ({ page, site }) => {
  await visit(page, site);
  // The second visit stores everything of the first version, and gets stuck with one file.
  site.stuck = /velvia_50/;
  await page.reload();
  await waitForPhoto(page);
  await settle(page);
  site.version = NEXT;
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe(NEXT);
  const newer = await storedLike(page, NEW);
  expect(newer).toBeGreaterThan(5);
  site.version = "";
  site.goOn();
  await everything(page);
  await settle(page);
  expect(await storedLike(page, NEW)).toBeGreaterThanOrEqual(newer);

  site.version = NEXT;
  await page.reload();
  await everything(page, NEXT);
  site.goDown();
  await page.reload();
  await waitForPhoto(page);
  expect(await versionOf(page)).toBe(NEXT);
  await isDrawn(page, SAMPLE);
  await canBeSaved(page);
});

/** What Android does after somebody chose Film Lab in the share menu: like a form on a page of somebody else. */
async function shareTo(page: Page, share: ShareTarget, site: Site, names: string[]) {
  // So large that the browser does not keep it in memory.
  const buffer = Buffer.concat([
    readFileSync("tests/fixtures/photo.webp"),
    Buffer.alloc(9_000_000),
  ]);
  await page.goto("about:blank");
  await page.setContent(`
    <form action="${new URL(share.action, site.url)}" method="${share.method}" enctype="${share.enctype}">
      <input type="file" name="${share.params.files[0]!.name}" multiple />
      <button>Share</button>
    </form>`);
  await page.locator("input").setInputFiles(
    names.map((name) => ({
      name,
      mimeType: "image/webp",
      buffer: name === "empty.webp" ? Buffer.alloc(0) : buffer,
    })),
  );
  await page.getByRole("button", { name: "Share" }).click();
}

interface ShareTarget {
  action: string;
  method: string;
  enctype: string;
  params: { files: { name: string; accept: string[] }[] };
}

test("photos from the share menu of the phone open next to those that are here, only once", async ({
  page,
  site,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Other browsers have no share menu for web apps");
  await visit(page, site);
  await addPhotos(page, "photo.webp");
  await settle(page);
  const share: ShareTarget = await page.evaluate(
    async () => (await (await fetch("/manifest.webmanifest")).json()).share_target,
  );
  const picker = page.getByTestId("photo-files");
  await expect(picker).toHaveAttribute("accept", share.params.files[0]!.accept.join(","));
  site.goDown();
  await shareTo(page, share, site, ["Straße 1.webp", "second.webp"]);
  await expect(page.getByText("Your photo is still here.")).toBeHidden();
  await isDrawn(page, "Photo 2, Straße 1.webp");
  await isDrawn(page, "Photo 3, second.webp");
  expect(page.url()).toBe(site.url);
  expect(site.requests).not.toContain("/share-photos");
  await settle(page);
  await page.reload();
  await expect(page.getByText("Your 3 photos are still here.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Photo \d/ })).toHaveCount(3);
  await isDrawn(page, "Photo 3, second.webp");

  await shareTo(page, share, site, ["third.webp", "empty.webp"]);
  await expect(page.getByText("Not all shared photos arrived.")).toBeVisible();
  await isDrawn(page, "Photo 4, third.webp");
  await settle(page);

  await shareTo(page, share, site, []);
  await expect(page.getByText("Not all shared photos arrived.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Photo \d/ })).toHaveCount(4);
});

test("shared photos that were left behind open at the next visit, only once", async ({
  page,
  site,
}) => {
  await visit(page, site);
  await page.evaluate(
    async (base64) => {
      const photo = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const headers = { "content-type": "image/webp", "x-name": "left.webp", "x-modified": "1" };
      const cache = await caches.open("filmlab-shared");
      await cache.put("/share-photos/1/0000", new Response(photo, { headers }));
    },
    readFileSync("tests/fixtures/photo.webp", "base64"),
  );
  const other = await page.context().newPage();
  await Promise.all([page.reload(), other.goto(site.url)]);
  const roll = (tab: Page) => tab.getByRole("button", { name: /^Photo \d+, left\.webp$/ });
  await Promise.all([waitForPhoto(page), waitForPhoto(other)]);
  // The second tab can also show it, when the first one had already kept it.
  await expect
    .poll(async () => (await roll(page).count()) + (await roll(other).count()))
    .not.toBe(0);
  await Promise.all([settle(page), settle(other)]);
  await other.close();
  await page.reload();
  await waitForPhoto(page);
  await expect(roll(page)).toHaveCount(1);
});

test("says when shared photos did not arrive", async ({ page, site }) => {
  await page.goto(`${site.url}?shared=failed`);
  await expect(page.getByText("Not all shared photos arrived.")).toBeVisible();
  await waitForPhoto(page);
  expect(page.url()).toBe(site.url);
});

test("a new worker hears what the photos in an open page need", async ({ page, site }) => {
  await visit(page, site);
  await addPhotos(page, "photo.dng");
  const needs = () =>
    page.evaluate(async () => {
      const cache = await caches.open("filmlab");

      return (await (await cache.match("/stored-needs"))?.text()) ?? "";
    });
  await expect.poll(needs).toContain("libraw");
  await settle(page);
  site.worker = "// The next one\n";
  await page.evaluate(async () => {
    await (await caches.open("filmlab")).delete("/stored-needs");
    await (await navigator.serviceWorker.ready).update();
  });
  await expect.poll(needs, { timeout: 15_000 }).toContain("libraw");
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
