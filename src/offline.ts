import { watch } from "vue";
import { stockUrl } from "./engine/stock-url";
import { photos, settings } from "./store";

/** Films that somebody looked at before the service worker was there. Later, it sees for itself what is loaded. */
const films = new Set<string>();
const stopWatching = watch(
  () => settings.value.film,
  (film) => films.add(film),
  { immediate: true },
);

/** Lets the app open without internet. See src/service-worker.js. */
export async function workOffline(): Promise<void> {
  // There is none in the development server.
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) {
    return;
  }

  // Some private windows refuse all of this. The app works without it.
  try {
    const { serviceWorker, connection } = navigator as Navigator & {
      connection?: { saveData?: boolean };
    };
    const isInstalled = window.matchMedia("(display-mode: standalone)").matches;
    const isFirstVisit = serviceWorker.controller === null;
    const registration = await serviceWorker.register("/sw.js");
    await serviceWorker.ready;

    if (isFirstVisit) {
      await new Promise((resolve) => {
        serviceWorker.addEventListener("controllerchange", resolve, { once: true });

        if (serviceWorker.controller) {
          resolve(undefined);
        }
      });
    } else {
      // Just after an update, the worker that belongs to this page is still new.
      await registration.update();
    }

    stopWatching();
    photos.value.forEach(({ own }) => own && films.add(own.film));
    const loaded = performance
      .getEntriesByType("resource")
      .map(({ name }) => new URL(name))
      .filter(({ origin }) => origin === location.origin)
      .map(({ pathname }) => pathname);
    const newest = registration.installing ?? registration.waiting ?? registration.active;
    newest?.postMessage({
      used: [...[...films].map(stockUrl), ...loaded],
      // Whoever comes back gets everything, about 6 MB. A first visit only stores what it loads anyway.
      wantsAll: (isInstalled || !isFirstVisit) && !connection?.saveData,
    });
  } catch {
    // As above.
  }
}
