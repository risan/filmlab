import { toRaw, watch } from "vue";
import type { Crop } from "./engine/crop";
import { sanitizeSettings } from "./engine/settings";
import { FILM_IDS, PAPER_IDS } from "./engine/stocks";
import {
  hasStorage,
  isStuck,
  readFile,
  readRecords,
  removePhotos,
  storePhoto,
  updateRecords,
  type PhotoRecord,
} from "./io/photo-db";
import type { Thumbnail } from "./io/decode";
import { isHeld, release, setLeaving, watchOpening } from "./opening";
import {
  becomeKeeper,
  bringBack,
  clearMessage,
  isKeeper,
  notify,
  photos,
  removeAllPhotos,
  restorable,
  type PhotoItem,
} from "./store";

/**
 * Keeps the photos and their edits in this browser for the next visit. Phones reload a page that was in the
 * background for a while, and that must not lose any work.
 *
 * Only the tab that was opened last does this, see isKeeper. Several tabs that change the same photos would have to
 * agree on every edit, removal and undo.
 */

/** What is stored of each photo, as text. A photo that is here but not in the roll was removed. */
const stored = new Map<string, string>();
/** Photos that the browser did not take. They are tried again when there may be more room. */
const refused = new Set<string>();
/** Those that somebody knows about already. */
const told = new Set<string>();
/** Photos that would be lost when the page ended now: they are on their way into the storage. */
let onTheirWay = 0;
/** The storage does not answer any more. Only another page can try it again. */
let isBroken = false;
/** What `stored` holds for a removed photo that can still be brought back. */
const REMOVED = "removed";
/** Edits are stored at most this often, in milliseconds. */
const PAUSE = 300;
const RETRY = 5000;

const toRecord = (photo: PhotoItem): PhotoRecord => ({
  id: photo.id,
  order: photo.order,
  seed: photo.seed,
  own: photo.own && { ...toRaw(photo.own) },
  crop: photo.crop && { ...toRaw(photo.crop) },
  preview: photo.thumbnail && { ...toRaw(photo.thumbnail) },
});

const editsOf = ({ own, crop, preview }: PhotoRecord) =>
  JSON.stringify([own, crop, preview !== undefined]);

function withEdits(photo: PhotoItem): { record: PhotoRecord; edits: string } {
  const record = toRecord(photo);

  return { record, edits: editsOf(record) };
}

/**
 * Stored photos that nobody wants any more. Those that can still be brought back are only marked: Safari cannot store
 * a file again that came out of the storage before.
 */
const removed = () => {
  const ids = new Set([...photos.value, ...restorable.value].map((photo) => photo.id));

  return [...stored.keys()].filter((id) => !ids.has(id));
};

const isDifferent = ({ id }: PhotoRecord, edits: string) =>
  stored.has(id) && stored.get(id) !== edits;

const isNew = (photo: PhotoItem) =>
  !photo.sample && !stored.has(photo.id) && !refused.has(photo.id);

let timer: ReturnType<typeof setTimeout> | undefined;
/** When a look or a crop was stored last. */
let lastEdit = -PAUSE;
/** Runs after a failed deletion, until the next try. */
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Stores a single edit at once, because Safari drops everything that a page hands over while it ends. Only edits that
 * come in quick rows, for example while a slider moves, share a pause.
 */
function saveSoon(): void {
  const rest = lastEdit + PAUSE - performance.now();

  if (rest <= 0) {
    save();
  } else {
    savePhotos(retryTimer === undefined);
    timer ??= setTimeout(save, rest);
  }
}

/**
 * Stores what differs from the last time. Everything is handed to the browser at once, without waiting for any of it,
 * because the page can end at any moment. The browser keeps to that order.
 */
function save(): void {
  clearTimeout(timer);
  timer = undefined;

  if (!isKeeper()) {
    return;
  }

  savePhotos();

  update(photos.value.map(withEdits));
}

/** Stores which photos there are. None of this can wait: when the page ends before, a photo is lost, or comes back. */
function savePhotos(deletes = true): void {
  const added = photos.value.filter(isNew);
  const returned = photos.value.filter(({ id }) => stored.get(id) === REMOVED);
  const marked = restorable.value.filter(({ id }) => stored.has(id) && stored.get(id) !== REMOVED);
  const deleted = deletes ? removed() : [];

  if ([added, returned, marked, deleted].every(({ length }) => length === 0) || !isKeeper()) {
    return;
  }

  remove(deleted);

  update(
    marked.map((photo) => ({ record: { ...toRecord(photo), removed: true }, edits: REMOVED })),
  );
  update(returned.map(withEdits));

  for (const photo of added) {
    const record = toRecord(photo);
    void add(record, editsOf(record), toRaw(photo.file));
  }
}

/** Stores the changes of several photos as one. A look that was copied to many is never kept by only some of them. */
function update(changes: { record: PhotoRecord; edits: string }[]): void {
  const different = changes
    .filter(({ record, edits }) => isDifferent(record, edits))
    .map((change) => ({ ...change, before: stored.get(change.record.id)! }));

  if (different.length === 0 || isBroken) {
    return;
  }

  const returned = different.filter(({ before }) => before === REMOVED).length;

  // Only a look or a crop. A photo that comes or goes, or gets its small picture, must not hold up the next edit.
  if (
    different.some(
      ({ before, edits }) =>
        before !== REMOVED &&
        edits !== REMOVED &&
        before.endsWith("true]") === edits.endsWith("true]"),
    )
  ) {
    lastEdit = performance.now();
  }

  for (const { record, edits } of different) {
    stored.set(record.id, edits);
  }

  onTheirWay += returned;
  updateRecords(different.map(({ record }) => record))
    .catch(() => {
      for (const { record, before } of different) {
        // Unlike anything that a photo can have, so it is stored again. One that is still marked as removed goes first.
        stored.set(record.id, before === REMOVED ? REMOVED : "");
      }

      notify("This browser could not keep your last change. Save your work before you leave.");
    })
    .finally(() => {
      onTheirWay -= returned;
    });
}

async function add(record: PhotoRecord, edits: string, file: File): Promise<void> {
  stored.set(record.id, edits);
  onTheirWay++;

  try {
    if (isBroken) {
      throw new Error("The storage does not answer");
    }

    await storePhoto(record, file);
  } catch (error) {
    isBroken ||= isStuck(error);
    refused.add(record.id);
    stored.delete(record.id);

    if (!isBroken) {
      // An edit that was made in the meantime may have left something.
      removePhotos([record.id]).catch(() => {});
    }

    if (!told.has(record.id)) {
      told.add(record.id);
      notify("This browser could not keep all photos. Save your work before you leave.");
    }
  } finally {
    onTheirWay--;
  }
}

function remove(ids: string[]): void {
  if (ids.length === 0 || isBroken) {
    return;
  }

  for (const id of ids) {
    stored.delete(id);
    release(id);
  }

  removePhotos(ids).then(
    () => {
      clearTimeout(retryTimer);
      retryTimer = undefined;
      // There is more room now.
      refused.clear();
      saveSoon();
    },
    () => {
      ids.forEach((id) => stored.set(id, ""));

      // Said once, because each message takes the place of the last one and its button.
      if (retryTimer === undefined) {
        notify("This browser could not delete the removed photos yet. Film Lab tries it again.");
      }

      clearTimeout(retryTimer);
      retryTimer = setTimeout(saveSoon, RETRY);
    },
  );
}

/** Our own data, but a crop that makes no sense would stop the page each time. */
function readCrop(saved: unknown): Crop | undefined {
  const crop = saved as Crop | undefined;
  const numbers = crop && [crop.turns, crop.angle, crop.x, crop.y, crop.width, crop.height];

  return numbers?.every(Number.isFinite) && crop!.turns < 4 && crop!.width > 0 && crop!.height > 0
    ? crop
    : undefined;
}

/** Without one it is made again. */
function readThumbnail(saved: unknown): Thumbnail | undefined {
  const { picture, width, height } = (saved ?? {}) as Partial<Thumbnail>;
  const isSize = (size: unknown) => Number.isInteger(size) && (size as number) > 0;

  return picture instanceof ArrayBuffer && picture.byteLength > 0 && isSize(width) && isSize(height)
    ? (saved as Thumbnail)
    : undefined;
}

/** Brings the photos of the last visit back. Returns how many, and how many could not be read. */
async function load(): Promise<{ found: number; lost: number }> {
  const all = await readRecords();
  const records = all.filter((record) => !record.removed);
  const found: PhotoItem[] = [];
  let lost = 0;

  for (const { id, order, seed, own, crop, preview } of records) {
    // Whatever cannot be read stays stored. Another visit may have more luck.
    const file = await readFile(id).catch(() => undefined);

    if (!file) {
      lost++;
      continue;
    }

    found.push({
      id,
      file,
      order,
      seed,
      own: own === undefined ? undefined : sanitizeSettings(own, FILM_IDS, PAPER_IDS),
      crop: readCrop(crop),
      thumbnail: readThumbnail(preview),
      held: isHeld(id),
      sample: false,
      failed: false,
    });
  }

  if (found.length > 0) {
    bringBack(found);
    // Only now, because a stored photo that is not in the roll counts as removed.
    found.forEach((photo) => stored.set(photo.id, editsOf(toRecord(photo))));
  }

  remove(all.filter((record) => record.removed).map(({ id }) => id));

  return { found: found.length, lost };
}

function show(): void {
  setLeaving(false);
  isKeeper();
  // Somebody may have made room in the meantime.
  refused.clear();
  saveSoon();
}

function hide(): void {
  setLeaving(true);
  save();
}

/** Brings the photos of the last visit back, and keeps everything from now on. Returns whether there were any. */
export async function keepPhotos(): Promise<boolean> {
  watchOpening();
  becomeKeeper();

  if (!(await hasStorage())) {
    // As in some private windows. Adding a photo says so.
    watch([photos, restorable], saveSoon, { deep: true });

    return false;
  }

  const { found, lost } = await load().catch(() => ({ found: 0, lost: 1 }));
  watch([photos, restorable], saveSoon, { deep: true });
  // Photos can have been added while the others were read.
  saveSoon();
  // A phone can end a page in the background at any time, without a further word.
  document.addEventListener("visibilitychange", () =>
    document.visibilityState === "hidden" ? hide() : show(),
  );
  window.addEventListener("pagehide", () => {
    // Nobody can bring a removed photo back any more. If this comes too late, the next visit deletes it.
    clearMessage();
    hide();
  });
  window.addEventListener("pageshow", show);
  window.addEventListener("beforeunload", (event) => {
    // The last moment for Safari, though not on phones.
    save();

    if (onTheirWay > 0 && !isBroken) {
      event.preventDefault();
    }
  });

  if (lost > 0) {
    notify(
      "Some of your photos could not be read from this browser. Reload the page to try again.",
    );
  } else if (found > 0) {
    notify(found === 1 ? "Your photo is still here." : `Your ${found} photos are still here.`, {
      label: "Remove all",
      run: removeAllPhotos,
    });
  }

  return found > 0;
}
