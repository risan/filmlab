import { watch } from "vue";
import { stockUrl } from "./engine/stock-url";
import { isRaw, looksLikeHeic, needsHeicDecoder } from "./io/decode";
import { isKeeper, photos, settings } from "./store";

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
function neededFiles({ rest }: Version): string[] {
  const files = photos.value.map(({ file }) => file);
  const own = photos.value.flatMap((photo) => photo.own?.film ?? []);
  const decoders = [
    ...(files.some(isRaw) ? [/^\/assets\/(raw|libraw|__vite)/] : []),
    ...(files.some(looksLikeHeic) && needsHeicDecoder() ? [/^\/assets\/heic/] : []),
  ];

  return [
    ...[settings.value.film, ...own].map(stockUrl),
    ...rest.filter((path) => decoders.some((decoder) => decoder.test(path))),
  ];
}

const sampleFiles = () =>
  photos.value.filter(({ sample }) => sample).map(({ file }) => `/samples/${file.name}`);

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
 * Lets the app open without internet. See public/sw.js. The worker trusts that it hears about everything that the kept
 * photos need, so it only hears about them when the photos of the last visit are back.
 */
export async function workOffline(restored: Promise<unknown>): Promise<void> {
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
    const registration = await serviceWorker.ready;
    // Always the one of now, because a new one takes over at once.
    const send = (message: unknown) => registration.active!.postMessage(message);

    if (isInstalled) {
      // Without the worker, photos from the share menu would go to the server. The browser must not delete it by itself.
      navigator.storage.persist().catch(() => {});
    }

    const version: Version = JSON.parse(list);

    // The worker sees most files by itself, but not what is already in the memory of this page.
    const used = new Set<string>();
    let told = "";
    const tell = () => {
      const needs = neededFiles(version);
      const before = used.size;
      [...[...films].map(stockUrl), ...needs, ...sampleFiles()].forEach((path) => used.add(path));
      const now = JSON.stringify(needs);

      if (now !== told || used.size > before) {
        told = now;
        // Otherwise, the photos of another tab are the ones that are here at the next visit.
        send({
          used: [...used, ...version.looks],
          needs: isKeeper() ? needs : undefined,
        });
      }
    };
    void restored.then(() => {
      watch([() => settings.value.film, photos], tell, { deep: true, immediate: true });
    });

    // Whoever comes back gets everything, about 6 MB. A first visit only stores what it uses.
    const sendAll = () => {
      if ((isInstalled || !isFirstVisit) && !connection?.saveData) {
        send({ all: version });
      }
    };
    sendAll();
    // The one from before can stop in the middle of its work.
    serviceWorker.addEventListener("controllerchange", () => {
      sendAll();
      void restored.then(() => {
        told = "";
        tell();
      });
    });
  } catch {
    // As above.
  }
}
