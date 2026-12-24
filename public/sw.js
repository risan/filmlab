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
 * No real addresses, so they can never be taken for one. The others say that a version has what this person used of it,
 * or all of its files.
 */
const PAGE = "/stored-page/";
const USED = "/stored-used/";
const COMPLETE = "/stored-files/";
const TIME = "x-stored-at";
/** A connection that hardly works must not keep people from what is already here. In milliseconds. */
const PATIENCE = 5000;
/** One file that does not arrive must not hold up all others. */
const FILE_PATIENCE = 60_000;
/** After a page took too long, its files do not make people wait again. */
const SLOW_FOR = 30_000;
let slowSince = -SLOW_FOR;
/** New pages whose files are on their way. */
let preparing = 0;
/** The newest list of used files. */
let lastUsed = 0;

const neverChanges = (path) => /^\/(assets|stocks)\//.test(path);
/** They can be different ones in the next version, under the same name. */
const canChange = (path) => /^\/(samples\/|icon[-.]|manifest\.)/.test(path);
const isFilm = (path) => path.startsWith("/stocks/");
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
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
  const type = headers.get("content-type")?.toLowerCase() ?? "";

  if (path.endsWith(".js")) {
    return ok && type.includes("javascript");
  }

  return ok && (path.endsWith(".css") ? type.includes("text/css") : !type.includes("text/html"));
}

/** The whole file or an error, never the start of one. */
async function load(path, patience) {
  const response = await fetch(path, {
    cache: neverChanges(path) ? "default" : "no-cache",
    signal: AbortSignal.timeout(patience),
  });

  if (!isRight(path, response)) {
    throw new Error(`${path} is missing`);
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

/** The films that were used with any version, by the names of their files. */
async function usedFilms() {
  try {
    const cache = await caches.open(CACHE);
    const marks = (await cache.keys()).map(pathOf).filter((path) => path.startsWith(USED));
    const lists = await Promise.all(marks.map(async (path) => (await cache.match(path)).json()));

    return new Set(lists.flat().filter(isFilm).map(nameOf));
  } catch {
    return new Set();
  }
}

/** Waits until everything is here that the page needs to develop a photo, also with the films of this person. */
async function prepare({ start, rest }) {
  const get = async (path) => {
    if (!(await stored(path))) {
      const file = await load(path, FILE_PATIENCE);
      // Without room for it, the page gets it from the server or from the memory of the browser.
      await put(path, file).catch(() => {});
    }
  };
  const used = await usedFilms();
  const films = rest.filter((path) => isFilm(path) && used.has(nameOf(path)));
  await Promise.all([
    ...start.map(get),
    // One that is gone from the server must not keep people from the new version.
    ...films.map((path) => get(path).catch(() => {})),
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
        const isStored = (file) => paths.has(file);

        return {
          page,
          version,
          files: [...start, ...looks, ...rest],
          canStart: start.every(isStored),
          value: isStored(COMPLETE + version) ? 2 : Number(isStored(USED + version)),
          time: Number(page.headers.get(TIME)),
        };
      }),
  );

  return pages.flat();
}

/** The one that has the most of what this person needs. Of equal ones, the last that came from the server. */
async function bestPage() {
  try {
    const pages = await storedPages(await caches.open(CACHE));

    return pages
      .filter(({ canStart }) => canStart)
      .toSorted((a, b) => b.value - a.value || b.time - a.time)[0]?.page;
  } catch {
    return undefined;
  }
}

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

    try {
      await prepare(list);
      await storePage(list, html, response).catch(() => {});
    } finally {
      preparing--;
    }
  }

  return {
    response: new Response(html, { status, headers }),
    isOurs: ok && (list !== undefined || html.includes('<div id="app">')),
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

/** Takes all files that a page has used so far. The mark is only there while all of them are. */
async function storeUsed({ version, files, looks }) {
  const turn = ++lastUsed;
  await (await caches.open(CACHE)).delete(USED + version);
  const missing = await Promise.all(
    [...files, ...looks].map(async (path) => ((await stored(path)) ? [] : [path])),
  );
  const [needed, extra] = [files, looks].map((list) =>
    list.filter((path) => missing.flat().includes(path)),
  );

  if ((await storeAll(needed)) && turn === lastUsed) {
    await put(USED + version, new Response(JSON.stringify(files)));
  }

  await storeAll(extra);
}

/** Deletes versions that nobody needs any more. When somebody still might, the next visit does it. */
async function cleanUp(version) {
  const cache = await caches.open(CACHE);
  const pages = await storedPages(cache);
  const own = pages.find((page) => page.version === version);
  const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });

  // Another tab can still have an older version open.
  if (!own || open.length > 1 || preparing > 0) {
    return;
  }

  const needed = new Set(
    pages
      .filter(({ time }) => time >= own.time)
      .flatMap((page) => [
        ...[PAGE, USED, COMPLETE].map((mark) => mark + page.version),
        ...page.files,
      ]),
  );

  for (const request of await cache.keys()) {
    if (preparing === 0 && !needed.has(pathOf(request))) {
      await cache.delete(request);
    }
  }
}

async function storeVersion({ version, start, looks, rest }) {
  if (!(await stored(COMPLETE + version))) {
    if (!(await storeAll([...start, ...looks, ...rest]))) {
      return;
    }

    await put(COMPLETE + version, new Response(""));
  }

  await cleanUp(version);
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

/** One after the other, because they share their files. */
let versions = Promise.resolve();

self.addEventListener("install", (event) => event.waitUntil(install()));
// The first visit already stores what is used from now on.
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  const { used, all } = event.data;

  if (used) {
    event.waitUntil(storeUsed(used).catch(() => {}));
  }

  if (all) {
    versions = versions.then(() => storeVersion(all)).catch(() => {});
    event.waitUntil(versions);
  }
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const path = pathOf(request);

  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) {
    return;
  }

  if (path === "/" && request.mode === "navigate") {
    event.respondWith(page(event));
  } else if (neverChanges(path) || canChange(path)) {
    event.respondWith(file(event, path));
  }
});
