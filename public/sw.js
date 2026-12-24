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

const neverChanges = (path) => /^\/(assets|stocks)\//.test(path);
/** They can be different ones in the next version, under the same name. */
const canChange = (path) => /^\/(samples\/|icon[-.]|manifest\.)/.test(path);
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

/** No script or film is a web page. That is a message of some server in between, and would stay here forever. */
const isRight = (path, { ok, headers }) =>
  ok && !(neverChanges(path) && headers.get("content-type")?.startsWith("text/html"));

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

/** Waits until everything is here that the page needs to develop a photo. */
async function prepare({ start }) {
  await Promise.all(
    start.filter(neverChanges).map(async (path) => {
      if (!(await stored(path))) {
        const file = await load(path, FILE_PATIENCE);
        // Without room for it, the page gets it from the server or from the memory of the browser.
        await put(path, file).catch(() => {});
      }
    }),
  );
}

async function storePage({ version }, html, response) {
  const headers = new Headers(response.headers);
  headers.set(TIME, Date.now());
  await put(PAGE + version, new Response(html, { headers }));
}

/** All stored pages with their lists. */
async function storedPages(cache) {
  const paths = new Set((await cache.keys()).map(pathOf));

  return Promise.all(
    [...paths]
      .filter((path) => path.startsWith(PAGE))
      .map(async (path) => {
        const page = await cache.match(path);
        const { version, start, rest } = readList(await page.clone().text());
        const isStored = (file) => paths.has(file);
        return {
          page,
          version,
          files: [...start, ...rest],
          canStart: start.filter(neverChanges).every(isStored),
          value: isStored(COMPLETE + version) ? 2 : Number(isStored(USED + version)),
          time: Number(page.headers.get(TIME)),
        };
      }),
  );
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
 * The page from the server. A page without a list counts as well: it can be an older version of this site that was
 * published again. Only an error does not, because the stored page is more useful.
 */
async function freshPage(request) {
  const response = await fetch(request);

  // The browser follows it by itself.
  if (response.type === "opaqueredirect") {
    return { response, isError: false };
  }

  const { ok, status, headers } = response;
  const html = await response.text();
  const list = ok ? readList(html) : undefined;

  if (list) {
    await prepare(list);
    await storePage(list, html, response).catch(() => {});
  }

  return { response: new Response(html, { status, headers }), isError: !ok };
}

async function page(event) {
  const fresh = freshPage(event.request);
  // When it comes too late for now, it is there for the next time.
  event.waitUntil(fresh.catch(() => {}));
  const late = new Promise((resolve) => {
    setTimeout(resolve, PATIENCE);
  }).then(async () => {
    const response = await bestPage();

    if (response) {
      slowSince = performance.now();
    }

    return response && { response, isError: false };
  });

  try {
    const { response, isError } = (await Promise.race([fresh, late])) ?? (await fresh);

    return isError ? ((await bestPage()) ?? response) : response;
  } catch {
    return (await bestPage()) ?? fetch(event.request);
  }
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

/** Takes all files that a page has used so far, so the mark is never about a part of them. */
async function storeUsed({ version, files }) {
  const paths = await Promise.all(files.map(async (path) => ((await stored(path)) ? [] : [path])));

  if (await storeAll(paths.flat())) {
    await put(USED + version, new Response(""));
  } else {
    await (await caches.open(CACHE)).delete(USED + version);
  }
}

/** Stores a whole version, and only then deletes the others, but nothing that a newer page needs. */
async function storeVersion({ version, start, rest }) {
  if ((await stored(COMPLETE + version)) || !(await storeAll([...start, ...rest]))) {
    return;
  }

  const cache = await caches.open(CACHE);
  const pages = await storedPages(cache);
  const own = pages.find((page) => page.version === version);

  if (!own) {
    return;
  }

  await put(COMPLETE + version, new Response(""));
  const kept = pages.filter(({ time }) => time >= own.time);
  const needed = new Set(
    kept.flatMap((page) => [
      ...[PAGE, USED, COMPLETE].map((mark) => mark + page.version),
      ...page.files,
    ]),
  );

  for (const request of await cache.keys()) {
    if (!needed.has(pathOf(request))) {
      await cache.delete(request);
    }
  }
}

/** Only what the app cannot develop a photo without has to be there. */
async function install() {
  const response = await load("/", FILE_PATIENCE);
  const html = await response.text();
  const list = readList(html);
  await Promise.all(list.start.filter(neverChanges).map(store));
  await storeAll(list.start);
  await storePage(list, html, response);
}

/** Two versions at the same time could delete the files of each other. */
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
