/*
 * Lets Film Lab open without internet. build/offline.ts fills in the names below and writes this file as /sw.js.
 *
 * With internet, the page itself always comes from the server, so a new version is there at once. Files with a hash of
 * their content in the name never change, so they come from here first.
 *
 * Every version of the site has a cache of its own, with files that belong together. It takes over when no page of the
 * version before is open any more. To get rid of this worker, publish a /sw.js that only calls
 * registration.unregister().
 */
const VERSION = "__VERSION__";
/** Needed to open the app and develop a photo on the first film. Stored at the first visit. */
const SHELL = ["__SHELL__"];
/** Everything else, such as other films and the RAW decoder. Stored when it is used, or when a page asks for it. */
const REST = ["__REST__"];

const PAGE = "/";
const PREFIX = "filmlab-";
const CACHE = PREFIX + VERSION;
const FILES = new Set([...SHELL, ...REST]);
/** A connection that hardly works must not keep people from a page that is already here. */
const PATIENCE = 5000;

const keepsItsContent = (path) => /^\/(assets|stocks)\//.test(path);

/** Fetches a file into the cache, unless this version or the one before already has it. */
async function store(cache, path) {
  if (keepsItsContent(path)) {
    const known = await caches.match(path);

    if (known) {
      return cache.put(path, known);
    }
  }

  const response = await fetch(path, keepsItsContent(path) ? {} : { cache: "no-cache" });

  if (!response.ok) {
    throw new Error(`${path} is missing`);
  }

  return cache.put(path, response);
}

async function install() {
  const cache = await caches.open(CACHE);

  try {
    await Promise.all(SHELL.map((path) => store(cache, path)));
    const html = await (await cache.match(PAGE)).text();

    // Just after an update, a server can still give the page of the version before. The browser tries again later.
    if (
      !SHELL.filter((path) => path.startsWith("/assets/index-")).every((path) =>
        html.includes(path),
      )
    ) {
      throw new Error("The page and its files do not belong together");
    }
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  }
}

async function activate() {
  const cache = await caches.open(CACHE);
  const old = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== CACHE);

  for (const name of old) {
    const before = await caches.open(name);

    for (const path of REST.filter(keepsItsContent)) {
      const file = await before.match(path);

      if (file) {
        await cache.put(path, file);
      }
    }

    await caches.delete(name);
  }

  // The first visit already stores the films that somebody looks at.
  await self.clients.claim();
}

async function storeRest() {
  const cache = await caches.open(CACHE);

  for (const path of REST) {
    if (!(await cache.match(path))) {
      await store(cache, path);
    }
  }
}

const stored = async (path) => (await caches.open(CACHE)).match(path);

async function page(request) {
  const late = new Promise((resolve) => {
    setTimeout(resolve, PATIENCE);
  }).then(() => stored(PAGE));
  const fresh = fetch(request).then(async (response) =>
    response.status >= 500 ? ((await stored(PAGE)) ?? response) : response,
  );

  try {
    return (await Promise.race([fresh, late])) ?? (await fresh);
  } catch (error) {
    const known = await stored(PAGE);

    if (known) {
      return known;
    }

    throw error;
  }
}

async function file(event, path) {
  const known = await stored(path);

  if (known) {
    return known;
  }

  const response = await fetch(event.request);

  if (response.status === 200) {
    const copy = response.clone();
    // A full browser is no reason to fail: the file is there, only not stored.
    event.waitUntil(
      caches
        .open(CACHE)
        .then((cache) => cache.put(path, copy))
        .catch(() => {}),
    );
  }

  return response;
}

self.addEventListener("install", (event) => event.waitUntil(install()));
self.addEventListener("activate", (event) => event.waitUntil(activate()));
self.addEventListener("message", (event) => {
  if (event.data === "store everything") {
    event.waitUntil(storeRest().catch(() => {}));
  }
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);

  if (request.method !== "GET" || origin !== self.location.origin) {
    return;
  }

  if (pathname === PAGE && request.mode === "navigate") {
    event.respondWith(page(request));
  } else if (pathname !== PAGE && FILES.has(pathname)) {
    event.respondWith(file(event, pathname));
  }
});
