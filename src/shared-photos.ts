import { addFiles, notify } from "./store";

/** The same names as in public/sw.js, which puts the photos there. */
const CACHE = "filmlab-shared";
const PARAMETER = "shared";

/** The oldest first, and in the order in which the other app sent them. */
async function takePhotos(): Promise<File[]> {
  const cache = await caches.open(CACHE);
  const requests = [...(await cache.keys())].toSorted((a, b) => (a.url < b.url ? -1 : 1));
  const files = await Promise.all(
    requests.map(async (request) => {
      const response = (await cache.match(request))!;
      const { headers } = response;

      // In memory, because what is behind it is deleted.
      return new File([await response.arrayBuffer()], decodeURIComponent(headers.get("x-name")!), {
        type: headers.get("content-type") ?? "",
        lastModified: Number(headers.get("x-modified")),
      });
    }),
  );
  // Now, so that a photo that is too large for this phone cannot end the page again and again.
  await Promise.all(requests.map((request) => cache.delete(request)));

  return files;
}

/** Opens the photos that somebody sent here from another app. Returns whether there were any. */
export async function openShared(): Promise<boolean> {
  const url = new URL(location.href);
  const result = url.searchParams.get(PARAMETER);

  if (result === null) {
    return false;
  }

  url.searchParams.delete(PARAMETER);
  // A reload must not look for them again.
  history.replaceState(history.state, "", url);
  const files = await takePhotos().catch(() => undefined);

  if (files) {
    addFiles(files);
  }

  if (result === "failed" || !files) {
    notify("Not all shared photos arrived. Use Add photos to choose them here.");
  }

  return !!files?.length;
}
