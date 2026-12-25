/*
 * Lets Film Lab open without internet.
 *
 * It knows nothing about versions of the site, so it never has to match one. Each page carries a list of its own files,
 * see build/offline.ts. Files in /assets and /stocks have a hash of their content in the address and never change, so all
 * versions share them in one cache and cannot be mixed up.
 *
 * With internet, the page always comes from the server, so a new version is there at once. Without it, the best stored
 * page opens. To get rid of this worker, publish a /sw.js that only calls registration.unregister().
 *
 * Storing is a help and never a condition: whenever it fails and there is internet, the site works like without this.
 */
const CACHE = "filmlab";
/**
 * No real addresses, so they can never be taken for one. The second kind says that all files of a version are here. The
 * last one lists what the kept photos need, in the version that said so.
 */
const PAGE = "/stored-page/";
const COMPLETE = "/stored-files/";
const NEEDS = "/stored-needs";
const TIME = "x-stored-at";
/** Where other apps on the phone send photos to, see manifest.webmanifest. The page takes them out of the second cache. */
const SHARE = "/share-photos";
const SHARED = "filmlab-shared";
/** A connection that hardly works must not keep people from what is already here. In milliseconds. */
const PATIENCE = 5000;
/** One file that does not arrive must not hold up all others. */
const FILE_PATIENCE = 60_000;
/** After a page took too long, its files do not make people wait again. */
const SLOW_FOR = 30_000;
let slowSince = -SLOW_FOR;
/** New pages whose files are on their way, and how many there ever were. */
let preparing = 0;
let begun = 0;

const neverChanges = (path) => /^\/(assets|stocks)\//.test(path);
/** They can be different ones in the next version, under the same name. */
const canChange = (path) => /^\/(samples\/|icon[-.]|manifest\.)/.test(path);
const isFilm = (path) => path.startsWith("/stocks/");
/** The same for a file in all versions: /assets/raw.worker-DamJTrwA.js is raw.worker.js. */
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1).replace(/-[\w-]{8}(?=\.\w+$)/, "");
const pathOf = (request) => new URL(request.url).pathname;

async function stored(path) {
  try {
    return await (await caches.open(CACHE)).match(path);
  } catch {
    return undefined;
  }
}

async function put(path, response) {
  await (await caches.open(CACHE)).put(path, response);
}

/**
 * A server in between can answer with a message of its own, as if all was well. In the place of a file whose name never
 * changes, it would stay here forever.
 */
function isRight(path, { ok, headers }) {
  const type = (headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();

  if (path.endsWith(".js")) {
    return ok && /^(text|application)\/javascript$/.test(type);
  }

  return ok && (path.endsWith(".css") ? type === "text/css" : !/^text\/|\/json$/.test(type));
}

/** The whole file or an error, never the start of one. */
async function load(path, patience) {
  const response = await fetch(path, {
    cache: neverChanges(path) ? "default" : "no-cache",
    signal: AbortSignal.timeout(patience),
  });

  if (!isRight(path, response)) {
    throw Object.assign(new Error(`${path} is missing`), { isGone: response.status === 404 });
  }

  const { status, headers } = response;

  return new Response(await response.arrayBuffer(), { status, headers });
}

/** Stores a file, unless it is there already. */
async function store(path) {
  if (!(neverChanges(path) && (await stored(path)))) {
    await put(path, await load(path, FILE_PATIENCE));
  }
}

/** What build/offline.ts wrote into the page. Nothing for any other page. */
function readList(html) {
  try {
    return JSON.parse(/<script type="application\/json" id="files">(.*?)<\/script>/.exec(html)[1]);
  } catch {
    return undefined;
  }
}

/** The names of the files that the kept photos need. */
async function neededNames() {
  try {
    return new Set((await (await stored(NEEDS)).json()).map(nameOf));
  } catch {
    return new Set();
  }
}

/**
 * Waits until everything is here that the page needs to develop a photo, also with the films of the kept photos. Their
 * decoders are larger, and only needed to open some of them, so with internet they can come later.
 */
async function prepare({ start, rest }) {
  const get = async (path) => {
    if (!(await stored(path))) {
      const file = await load(path, FILE_PATIENCE);
      // Without room for it, the page gets it from the server or from the memory of the browser.
      await put(path, file).catch(() => {});
    }
  };
  const needed = await neededNames();
  const films = rest.filter((path) => isFilm(path) && needed.has(nameOf(path)));
  await Promise.all([
    ...start.map(get),
    ...films.map(async (path) => {
      try {
        await get(path);
      } catch (error) {
        // A film that the server does not have must not keep people from the new version for good.
        if (!error.isGone) {
          throw error;
        }
      }
    }),
  ]);
}

async function storePage({ version }, html, response) {
  const headers = new Headers(response.headers);
  headers.set(TIME, Date.now());
  await put(PAGE + version, new Response(html, { headers }));
}

/** All stored pages with their lists. */
async function storedPages(cache) {
  const paths = new Set((await cache.keys()).map(pathOf));
  const needed = await neededNames();

  const pages = await Promise.all(
    [...paths]
      .filter((path) => path.startsWith(PAGE))
      .map(async (path) => {
        const page = await cache.match(path);

        // It was deleted just now.
        if (!page) {
          return [];
        }

        const { version, start, looks, rest } = readList(await page.clone().text());
        const files = [...start, ...looks, ...rest];
        const isStored = (file) => paths.has(file);

        return {
          page,
          version,
          files,
          canStart: start.every(isStored),
          canOpenPhotos: files.filter((path) => needed.has(nameOf(path))).every(isStored),
          isComplete: isStored(COMPLETE + version),
          time: Number(page.headers.get(TIME)),
        };
      }),
  );

  return pages.flat();
}

/** The best is one that can open the kept photos, then one with everything, then the last one from the server. */
async function bestPage() {
  try {
    const pages = await storedPages(await caches.open(CACHE));

    return pages
      .filter(({ canStart }) => canStart)
      .toSorted(
        (a, b) =>
          b.canOpenPhotos - a.canOpenPhotos || b.isComplete - a.isComplete || b.time - a.time,
      )[0]?.page;
  } catch {
    return undefined;
  }
}

/** Also the versions from before there was a list. */
const isFilmLab = (html) => /<title>Film Lab\b/.test(html) && html.includes('<div id="app">');

/**
 * The page from the server. An older version of this site has no list, and still has to be shown when it is published
 * again. For anything else, such as an error, the stored page is more useful.
 */
async function freshPage(request) {
  const response = await fetch(request);

  // The browser follows it by itself.
  if (response.type === "opaqueredirect") {
    return { response, isOurs: true };
  }

  const { ok, status, headers } = response;
  const html = await response.text();
  const list = ok ? readList(html) : undefined;

  if (list) {
    preparing++;
    begun++;

    try {
      await prepare(list);
      await storePage(list, html, response).catch(() => {});
    } finally {
      preparing--;
    }
  }

  return {
    response: new Response(html, { status, headers }),
    isOurs: ok && isFilmLab(html),
  };
}

async function page(event) {
  const fresh = freshPage(event.request);
  // When it comes too late for now, it is there for the next time.
  event.waitUntil(fresh.catch(() => {}));
  const late = new Promise((resolve) => {
    setTimeout(resolve, PATIENCE);
  });

  const inTime = await Promise.race([fresh, late]).catch(() => undefined);

  if (inTime?.isOurs) {
    return inTime.response;
  }

  const known = await bestPage();

  if (known) {
    slowSince = performance.now();

    return known;
  }

  return fresh.then(({ response }) => response).catch(() => fetch(event.request));
}

async function file(event, path) {
  const known = await stored(path);

  if (known && (neverChanges(path) || performance.now() - slowSince < SLOW_FOR)) {
    return known;
  }

  try {
    // Without a stored one, there is nothing better than to wait.
    const response = known ? await load(path, PATIENCE) : await fetch(event.request);

    if (response.status === 200 && isRight(path, response)) {
      event.waitUntil(put(path, response.clone()).catch(() => {}));
    }

    return response;
  } catch (error) {
    if (known) {
      return known;
    }

    throw error;
  }
}

/** Stores one file after the other. Whatever is missing is tried again at the next visit. */
async function storeAll(paths) {
  let isComplete = true;

  for (const path of paths) {
    await store(path).catch(() => {
      isComplete = false;
    });
  }

  return isComplete;
}

/**
 * Deletes versions that nobody needs any more. When somebody still might, a later visit does it: another tab can have an
 * older version open, also after the tab that asked for this was closed.
 */
async function cleanUp(version, asking) {
  const before = begun;
  const cache = await caches.open(CACHE);
  const requests = await cache.keys();
  const pages = await storedPages(cache);
  const own = pages.find((page) => page.version === version);
  const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });

  if (!own || open.some(({ id }) => id !== asking)) {
    return;
  }

  const kept = new Set([
    NEEDS,
    ...pages
      .filter(({ time }) => time >= own.time)
      .flatMap((page) => [PAGE + page.version, COMPLETE + page.version, ...page.files]),
  ]);

  for (const request of requests) {
    if (preparing > 0 || begun !== before) {
      return;
    }

    if (!kept.has(pathOf(request))) {
      await cache.delete(request);
    }
  }
}

async function storeVersion({ version, start, looks, rest }, asking) {
  if (!(await stored(COMPLETE + version))) {
    if (!(await storeAll([...start, ...looks, ...rest]))) {
      return;
    }

    await put(COMPLETE + version, new Response(""));
  }

  await cleanUp(version, asking);
}

async function install() {
  const response = await fetch("/", {
    cache: "no-cache",
    signal: AbortSignal.timeout(FILE_PATIENCE),
  });
  const html = await response.text();
  const list = readList(html);
  await Promise.all(list.start.map(store));
  await storePage(list, html, response);
}

/** Puts photos from another app where the page finds them, see src/shared-photos.ts. */
async function takeShared(request) {
  try {
    const sent = (await request.formData()).getAll("photos");
    // A form without a chosen file sends an empty one.
    const files = sent.filter((file) => file instanceof File && file.size > 0);
    const isRight = files.length > 0 && files.length === sent.length;
    const cache = await caches.open(SHARED);
    const share = `${SHARE}/${Date.now()}-${crypto.randomUUID()}`;

    for (const [i, file] of files.entries()) {
      const headers = {
        "content-type": file.type,
        "x-name": encodeURIComponent(file.name),
        "x-modified": file.lastModified,
      };
      await cache.put(`${share}/${String(i).padStart(4, "0")}`, new Response(file, { headers }));
    }

    return Response.redirect(`/?shared=${isRight ? "yes" : "failed"}`, 303);
  } catch {
    return Response.redirect("/?shared=failed", 303);
  }
}

/** One after the other, because they share their files. */
let versions = Promise.resolve();
/** Also in order, so the last list stays. */
let notes = Promise.resolve();

self.addEventListener("install", (event) => {
  // An older worker does not know SHARE, and would let the photos go to the server. All versions of the site can work
  // with this one.
  self.skipWaiting();
  event.waitUntil(install());
});
// The first visit already stores what is used from now on.
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  const { used = [], needs, all } = event.data;

  if (needs) {
    notes = notes.then(() => put(NEEDS, new Response(JSON.stringify(needs)))).catch(() => {});
    event.waitUntil(notes);
  }

  event.waitUntil(storeAll(used));

  if (all) {
    versions = versions.then(() => storeVersion(all, event.source?.id)).catch(() => {});
    event.waitUntil(versions);
  }
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const path = pathOf(request);

  if (request.method === "POST" && request.url === self.location.origin + SHARE) {
    event.respondWith(takeShared(request));

    return;
  }

  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) {
    return;
  }

  if (path === "/" && request.mode === "navigate") {
    event.respondWith(page(event));
  } else if (neverChanges(path) || canChange(path)) {
    event.respondWith(file(event, path));
  }
});
