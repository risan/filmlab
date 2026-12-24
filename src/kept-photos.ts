import { toRaw, watch } from "vue";
import { sanitizeSettings } from "./engine/settings";
import { FILM_IDS, PAPER_IDS } from "./engine/stocks";
import {
  readFile,
  readRecords,
  removePhotos,
  storePhoto,
  updateRecord,
  type PhotoRecord,
} from "./io/photo-db";
import { forgetOpening, stoppedAt } from "./opening";
import {
  bringBack,
  notify,
  photos,
  removeAllPhotos,
  removePhoto,
  type PhotoItem,
  type ShapedCrop,
} from "./store";

/**
 * Keeps the photos and their edits in this browser, for the next visit and for other tabs. Phones reload a page that
 * was in the background for a while, and that must not lose any work.
 */

/** What is stored of each photo, as text. Photos without an entry are not stored. */
const stored = new Map<string, string>();
/** Photos that the browser did not take. They are not tried again before there is more room. */
const refused = new Set<string>();
/** Changes this short after each other are stored together. */
const PAUSE = 300;

const toRecord = (photo: PhotoItem): PhotoRecord => ({
  id: photo.id,
  order: photo.order,
  seed: photo.seed,
  own: photo.own && { ...toRaw(photo.own) },
  crop: photo.crop && { ...toRaw(photo.crop) },
  thumbnail: photo.thumbnail && { ...toRaw(photo.thumbnail) },
});

const editsOf = ({ own, crop, thumbnail }: PhotoRecord) =>
  JSON.stringify([own, crop, thumbnail !== undefined]);

const ownLook = (saved: unknown) =>
  saved === undefined ? undefined : sanitizeSettings(saved, FILM_IDS, PAPER_IDS);

const findPhoto = (id: string) => photos.value.find((photo) => photo.id === id);

/** One thing at a time, so that nothing is read while it is only half written. */
let queue: Promise<unknown> = Promise.resolve();

function inQueue<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});

  return result;
}

const tabs = new BroadcastChannel("filmlab.photos");

/** Stores what differs from the last time: new photos, changed ones and removed ones. */
async function save(): Promise<void> {
  let changed = false;
  const gone = [...stored.keys()].filter((id) => !findPhoto(id));

  if (gone.length > 0) {
    await removePhotos(gone);
    gone.forEach((id) => stored.delete(id));
    refused.clear();
    changed = true;
  }

  for (const id of photos.value.map((photo) => photo.id)) {
    // It can have been removed or changed while the ones before were stored.
    const photo = findPhoto(id);

    if (!photo || photo.sample || refused.has(id)) {
      continue;
    }

    const record = toRecord(photo);
    const edits = editsOf(record);

    if (stored.get(id) === edits) {
      continue;
    }

    try {
      await (stored.has(id) ? updateRecord(record) : storePhoto(record, toRaw(photo.file)));
      stored.set(id, edits);
      changed = true;
    } catch {
      if (!stored.has(id)) {
        refused.add(id);
      }

      notify(
        "This browser could not keep all photos. Save your work before you close or reload the page.",
      );
    }
  }

  if (changed) {
    tabs.postMessage("changed");
  }
}

/** Takes over what is stored, unless the same photo was also changed here. Returns the number of new photos. */
async function load(): Promise<number> {
  const records = await readRecords();
  const added: PhotoItem[] = [];
  const texts: [id: string, edits: string][] = [];

  for (const id of [...stored.keys()].filter(
    (key) => !records.some((record) => record.id === key),
  )) {
    stored.delete(id);
    removePhoto(id);
  }

  for (const record of records) {
    const { id, order, seed, thumbnail } = record;
    const own = ownLook(record.own);
    const crop = record.crop as ShapedCrop | undefined;
    const edits = editsOf({ ...record, own });
    const photo = findPhoto(id);

    if (photo) {
      if (stored.get(id) === editsOf(toRecord(photo)) && stored.get(id) !== edits) {
        stored.set(id, edits);
        Object.assign(photo, { own, crop, thumbnail: photo.thumbnail ?? thumbnail });
      }
    } else if (!stored.has(id)) {
      const file = await readFile(id);

      if (file) {
        const held = stoppedAt.has(id);
        const base = { sample: false, failed: false };
        added.push({ ...base, id, file, order, seed, own, crop, thumbnail, held });
        texts.push([id, edits]);
      } else {
        // Another tab removed the photo while this one stored a change of it.
        await removePhotos([id]);
      }
    }
  }

  if (added.length > 0) {
    // Only now, because a stored photo that is not in the roll counts as removed.
    texts.forEach(([id, edits]) => stored.set(id, edits));
    bringBack(added);
  }

  return added.length;
}

let timer: ReturnType<typeof setTimeout> | undefined;

function saveSoon(): void {
  clearTimeout(timer);
  timer = setTimeout(saveNow, PAUSE);
}

function saveNow(): void {
  clearTimeout(timer);
  // Without storage, as in some private windows, everything else still works.
  inQueue(save).catch(() => {});
}

function followOthers(): void {
  inQueue(load).catch(() => {});
}

function leave(): void {
  forgetOpening();
  saveNow();
}

/** Brings the photos of the last visit back, and keeps everything from now on. Returns whether there were any. */
export async function keepPhotos(): Promise<boolean> {
  watch(photos, saveSoon, { deep: true });
  tabs.addEventListener("message", followOthers);
  // A phone can end a page in the background at any time, without a further word.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      leave();
    } else {
      followOthers();
    }
  });
  window.addEventListener("pagehide", leave);

  const count = await inQueue(load).catch(() => 0);

  if (count > 0) {
    notify(count === 1 ? "Your photo is still here." : `Your ${count} photos are still here.`, {
      label: "Remove all",
      run: removeAllPhotos,
    });
  }

  return count > 0;
}
