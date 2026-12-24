/*
 * Lets Film Lab open without internet. build/offline.ts fills in the names below and writes this file as /sw.js.
 *
 * With internet, the page itself always comes from the server, so a new version is there at once. Files in /assets and
 * /stocks have a hash of their content in the address and never change. All versions share them in one cache, where they
 * can never be mixed up. Only the page is stored per version, and only after everything that it starts with.
 *
 * A new version takes over when no page of the one before is open any more, and then deletes what it does not need. To
 * get rid of this worker, publish a /sw.js that only calls registration.unregister().
 *
 * Storing is a help and never a condition: whenever it fails and there is internet, the site works like without this.
 */
const VERSION = "__VERSION__";
/** Needed to open the app and develop a photo on the first film. Stored at the first visit. */
const SHELL = ["__SHELL__"];
/** Everything else, such as other films and the RAW decoder. Stored when it is used, or when a page asks for it. */
const REST = ["__REST__"];

const CACHE = "filmlab";
const PAGE = "/";
/** No real address, so it can never be taken for one. */
const STORED_PAGE = `/page-${VERSION}`;
const OTHERS = new Set([...SHELL, ...REST]);
/** A connection that hardly works must not keep people from a page that is already here. */
const PATIENCE = 5000;
/** One file that does not arrive must not hold up all others. */
const FILE_PATIENCE = 60_000;

const neverChanges = (path) => /^\/(assets|stocks)\//.test(path);
const isDecoder = (path) => /^\/assets\/(raw|heic|libraw|__vite)/.test(path);

async function stored(path) {
  try {
    return await (await caches.open(CACHE)).match(path);
  } catch {
    return undefined;
  }
}

/** Fetches a file into the cache, unless it is there already. */
async function store(path) {
  if (neverChanges(path) && (await stored(path))) {
    return;
  }

  const response = await fetch(path, {
    cache: neverChanges(path) ? "default" : "no-cache",
    signal: AbortSignal.timeout(FILE_PATIENCE),
  });

  if (!response.ok) {
    throw new Error(`${path} is missing`);
  }

  await (await caches.open(CACHE)).put(path, response);
}

/** The scripts and styles that a page starts with. */
const startOf = (html) =>
  [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(([, path]) => path);

async function install() {
  await Promise.all(SHELL.map(store));
  const response = await fetch(PAGE, {
    cache: "no-cache",
    signal: AbortSignal.timeout(FILE_PATIENCE),
  });
  const html = await response.text();
  const start = startOf(html);

  // Just after an update, a server can still give the page of the version before. The browser tries again later.
  if (!response.ok || start.length === 0 || !start.every((path) => SHELL.includes(path))) {
    throw new Error("The page and its files do not belong together");
  }

  await (
    await caches.open(CACHE)
  ).put(STORED_PAGE, new Response(html, { headers: response.headers }));
}

async function activate() {
  const cache = await caches.open(CACHE);
  const needed = new Set([STORED_PAGE, ...OTHERS]);

  for (const request of await cache.keys()) {
    if (!needed.has(new URL(request.url).pathname)) {
      await cache.delete(request);
    }
  }
}

async function storeAll(paths) {
  for (const path of paths) {
    // Whatever is missing now is tried again at the next visit.
    await store(path).catch(() => {});
  }
}

/** The new page with all that it needs to start, so a connection that breaks in between leaves nobody with half of it. */
async function freshPage(request) {
  const response = await fetch(request);

  if (response.status >= 500) {
    throw new Error("The server has a problem");
  }

  if (!response.ok) {
    return response;
  }

  const html = await response.text();
  await Promise.all(
    startOf(html).map(async (path) => {
      if (!(await stored(path))) {
        const file = await fetch(path);
        const copy = file.clone();

        if (!file.ok) {
          throw new Error(`${path} is missing`);
        }

        await file.arrayBuffer();
        await caches
          .open(CACHE)
          .then((cache) => cache.put(path, copy))
          .catch(() => {});
      }
    }),
  );

  return new Response(html, { status: response.status, headers: response.headers });
}

async function page(request) {
  const fresh = freshPage(request);
  const late = new Promise((resolve) => {
    setTimeout(resolve, PATIENCE);
  }).then(() => stored(STORED_PAGE));

  try {
    return (await Promise.race([fresh, late])) ?? (await fresh);
  } catch {
    return (await stored(STORED_PAGE)) ?? fetch(request);
  }
}

/** Fetches a file for the page, and keeps a copy. */
async function fetchFile(event, path) {
  const response = await fetch(event.request);

  if (response.status === 200) {
    const copy = response.clone();
    event.waitUntil(
      caches
        .open(CACHE)
        .then((cache) => cache.put(path, copy))
        .catch(() => {}),
    );
  }

  return response;
}

async function file(event, path) {
  if (neverChanges(path)) {
    return (await stored(path)) ?? fetchFile(event, path);
  }

  // The icons and sample photos can be different ones in the next version.
  try {
    return await fetchFile(event, path);
  } catch (error) {
    const known = await stored(path);

    if (known) {
      return known;
    }

    throw error;
  }
}

self.addEventListener("install", (event) => event.waitUntil(install()));
self.addEventListener("activate", (event) => {
  event.waitUntil(activate().catch(() => {}));
  // From now on, the first visit stores the films that somebody looks at.
  event.waitUntil(self.clients.claim());
});
self.addEventListener("message", (event) => {
  const { all, used } = event.data;
  // The decoder that a worker loads by itself is not in the list of the page.
  const needsDecoder = used.some(isDecoder);
  const first = [...used.filter(neverChanges), ...(needsDecoder ? REST.filter(isDecoder) : [])];
  event.waitUntil(storeAll([...first, ...(all ? REST : [])]));
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);

  if (request.method !== "GET" || origin !== self.location.origin) {
    return;
  }

  if (pathname === PAGE && request.mode === "navigate") {
    event.respondWith(page(request));
  } else if (neverChanges(pathname) || OTHERS.has(pathname)) {
    event.respondWith(file(event, pathname));
  }
});
