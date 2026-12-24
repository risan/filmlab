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
/** No real addresses, so they can never be taken for one. The second kind says that all files of a version are here. */
const PAGE = "/stored-page/";
const COMPLETE = "/stored-files/";
const TIME = "x-stored-at";
/** A connection that hardly works must not keep people from what is already here. In milliseconds. */
const PATIENCE = 5000;
/** One file that does not arrive must not hold up all others. */
const FILE_PATIENCE = 60_000;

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

/** The whole file or an error, never the start of one. */
async function load(path, patience) {
  const response = await fetch(path, {
    cache: neverChanges(path) ? "default" : "no-cache",
    signal: AbortSignal.timeout(patience),
  });

  if (!response.ok) {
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

/** What build/offline.ts wrote into the page. Nothing for any other page, such as a message of the server. */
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

/** The page that was used last, of those that have everything. Without one, the last that can at least start. */
async function bestPage() {
  try {
    const cache = await caches.open(CACHE);
    const paths = new Set((await cache.keys()).map(pathOf));
    const pages = await Promise.all(
      [...paths]
        .filter((path) => path.startsWith(PAGE))
        .map(async (path) => {
          const page = await cache.match(path);
          const { start } = readList(await page.clone().text());

          return {
            page,
            canStart: start.filter(neverChanges).every((file) => paths.has(file)),
            isComplete: paths.has(path.replace(PAGE, COMPLETE)),
            time: Number(page.headers.get(TIME)),
          };
        }),
    );

    return pages
      .filter(({ canStart }) => canStart)
      .toSorted((a, b) => b.isComplete - a.isComplete || b.time - a.time)[0]?.page;
  } catch {
    return undefined;
  }
}

/** The page from the server, and whether it is one of ours that can start. */
async function freshPage(request) {
  const response = await fetch(request);

  // The browser follows it by itself.
  if (response.type === "opaqueredirect") {
    return { response, isReady: true };
  }

  const { status, headers } = response;
  const html = await response.text();
  const list = response.ok ? readList(html) : undefined;

  if (list) {
    await prepare(list);
    await storePage(list, html, response).catch(() => {});
  }

  return { response: new Response(html, { status, headers }), isReady: list !== undefined };
}

async function page(event) {
  const fresh = freshPage(event.request);
  // When it comes too late for now, it is there for the next time.
  event.waitUntil(fresh.catch(() => {}));
  const late = new Promise((resolve) => {
    setTimeout(resolve, PATIENCE);
  }).then(bestPage);

  try {
    const first = await Promise.race([fresh, late.then((response) => response && { response })]);
    const { response, isReady } = first ?? (await fresh);

    return isReady === false ? ((await bestPage()) ?? response) : response;
  } catch {
    return (await bestPage()) ?? fetch(event.request);
  }
}

async function file(event, path) {
  const known = await stored(path);

  if (known && neverChanges(path)) {
    return known;
  }

  try {
    // Without a stored one, there is nothing better than to wait.
    const response = known ? await load(path, PATIENCE) : await fetch(event.request);

    if (response.status === 200) {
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

/** Stores a whole version, and only then deletes the others. */
async function storeVersion({ version, start, rest }) {
  const files = [...start, ...rest];

  if ((await stored(COMPLETE + version)) || !(await storeAll(files))) {
    return;
  }

  if (await stored(PAGE + version)) {
    await put(COMPLETE + version, new Response(""));
    const cache = await caches.open(CACHE);
    const needed = new Set([PAGE + version, COMPLETE + version, ...files]);

    for (const request of await cache.keys()) {
      if (!needed.has(pathOf(request))) {
        await cache.delete(request);
      }
    }
  }
}

async function install() {
  const response = await load("/", FILE_PATIENCE);
  const html = await response.text();
  const list = readList(html);
  await Promise.all(list.start.map(store));
  await storePage(list, html, response);
}

self.addEventListener("install", (event) => event.waitUntil(install()));
// The first visit already stores what is used from now on.
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  const { files, version } = event.data;
  event.waitUntil((version ? storeVersion(version) : storeAll(files)).catch(() => {}));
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
