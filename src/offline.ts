/** Lets the app open without internet. See src/service-worker.js. */
export async function workOffline(): Promise<void> {
  // There is none in the development server, and some private windows refuse them.
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) {
    return;
  }

  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  const isInstalled = window.matchMedia("(display-mode: standalone)").matches;
  // Whoever comes back gets everything, about 6 MB. A first visit only loads what it needs.
  const wantsAll =
    (isInstalled || navigator.serviceWorker.controller !== null) && !connection?.saveData;

  try {
    await navigator.serviceWorker.register("/sw.js");
    const { active } = await navigator.serviceWorker.ready;

    if (wantsAll) {
      active?.postMessage("store everything");
    }
  } catch {
    // The app works without it.
  }
}
