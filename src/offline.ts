import { watch } from "vue";
import { stockUrl } from "./engine/stock-url";
import { decodersInUse, isRaw } from "./io/decode";
import { photos, settings } from "./store";

/** What build/offline.ts writes into the page. */
interface Version {
  version: string;
  start: string[];
  looks: string[];
  rest: string[];
}

/** All films that somebody looked at in this visit. */
const films = new Set<string>();
watch(
  () => settings.value.film,
  (film) => films.add(film),
  { immediate: true, flush: "sync" },
);

/** What it takes to show and save the photos here with their looks. */
function* neededFiles({ rest }: Version): Generator<string> {
  yield* [...films].map(stockUrl);
  const decoders = new Set(decodersInUse);

  for (const { own, file, sample } of photos.value) {
    if (own) {
      yield stockUrl(own.film);
    }

    // A photo from the last visit may not have been opened in this one.
    if (isRaw(file)) {
      decoders.add("raw");
    }

    if (sample) {
      yield `/samples/${file.name}`;
    }
  }

  if (decoders.has("raw")) {
    yield* rest.filter((path) => /^\/assets\/(raw|libraw|__vite)/.test(path));
  }

  if (decoders.has("heic")) {
    yield* rest.filter((path) => path.startsWith("/assets/heic"));
  }
}

/** After everything that the first picture needs. Something else in the page can take forever to load. */
async function pageLoaded(): Promise<void> {
  if (document.readyState !== "complete") {
    await new Promise((resolve) => {
      window.addEventListener("load", resolve);
      setTimeout(resolve, 5000);
    });
  }
}

/**
 * Lets the app open without internet. See public/sw.js. Call it when the photos of the last visit are back: the worker
 * trusts that it hears about everything that is needed.
 */
export async function workOffline(): Promise<void> {
  const list = document.getElementById("files")?.textContent;

  // There is no list in the development server.
  if (!list) {
    return;
  }

  await pageLoaded();

  // Some private windows refuse all of this. The app works without it.
  try {
    const { serviceWorker, connection } = navigator as Navigator & {
      connection?: { saveData?: boolean };
    };
    const isInstalled = window.matchMedia("(display-mode: standalone)").matches;
    const isFirstVisit = serviceWorker.controller === null;
    // The one from before still works when this fails.
    serviceWorker.register("/sw.js").catch(() => {});
    const { active } = await serviceWorker.ready;
    const version: Version = JSON.parse(list);
    const used = new Set<string>();
    // The worker sees most of it by itself, but not what is already in the memory of this page.
    const { version: id, looks } = version;
    watch(
      [() => settings.value.film, photos],
      () => {
        const before = used.size;
        [...neededFiles(version)].forEach((path) => used.add(path));

        if (used.size > before) {
          active!.postMessage({ used: { version: id, files: [...used], looks } });
        }
      },
      { deep: true, immediate: true },
    );

    // Whoever comes back gets everything, about 6 MB. A first visit only stores what it uses.
    if ((isInstalled || !isFirstVisit) && !connection?.saveData) {
      active!.postMessage({ all: version });
    }
  } catch {
    // As above.
  }
}
