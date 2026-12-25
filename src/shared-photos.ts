import { addFiles, clearMessage, isKeeper, messageAction, notify } from "./store";

/** The same names as in public/sw.js, which puts the photos there. */
const CACHE = "filmlab-shared";
const PARAMETER = "shared";

/** Adds them with the oldest first, and in the order in which the other app sent them. Returns how many there were. */
async function takePhotos(): Promise<number> {
  const cache = await caches.open(CACHE);
  const requests = [...(await cache.keys())].toSorted((a, b) => (a.url < b.url ? -1 : 1));
  const files: File[] = [];

  for (const request of requests) {
    const response = (await cache.match(request))!;
    const { headers } = response;
    files.push(
      // The browser keeps what is behind it until nobody needs it, so it does not have to be in memory.
      new File([await response.blob()], decodeURIComponent(headers.get("x-name")!), {
        type: headers.get("content-type") ?? "",
        lastModified: Number(headers.get("x-modified")),
      }),
    );
  }

  // In any other tab, they would be gone after a reload. The one that keeps photos takes them.
  if (files.length === 0 || !isKeeper()) {
    return 0;
  }

  // It can offer to remove all photos, and means those of the last visit. Any other message stays.
  if (messageAction.value?.label === "Remove all") {
    clearMessage();
  }

  addFiles(files);
  // Now, so that a photo that is too large for this phone cannot end the page again and again.
  await Promise.all(requests.map((request) => cache.delete(request)));

  return files.length;
}

/**
 * Opens the photos that somebody sent here from another app. Returns whether there were any. They can also be left from
 * before, when the page did not get this far.
 */
export async function openShared(): Promise<boolean> {
  const url = new URL(location.href);
  const result = url.searchParams.get(PARAMETER);
  let count: number | undefined;

  if (result !== null) {
    url.searchParams.delete(PARAMETER);
    history.replaceState(history.state, "", url);
  }

  try {
    // First, because Firefox reports what fails inside a lock as an error of the page. Two tabs must not open the same
    // ones.
    count = (await caches.has(CACHE)) ? await navigator.locks.request(CACHE, takePhotos) : 0;
  } catch {
    // Some private windows refuse this. Nothing can be shared with those.
  }

  if (result === "failed" || (result !== null && count === undefined)) {
    notify("Not all shared photos arrived. Use Add photos to choose them here.");
  }

  return !!count;
}
