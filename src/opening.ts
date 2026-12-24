import { toRaw } from "vue";
import { onDecoding } from "./io/decode";
import { openHeld, photos, type PhotoItem } from "./store";

/**
 * Remembers which photo is being opened. One that is too large for a phone ends the whole page, and the browser then
 * loads it again. Without this, the same photo would end it again and again. Each tab remembers its own.
 */
const KEY = "filmlab.opening";
/** After decoding, the photo still goes to the graphics card and is drawn for the first time. */
const AFTERMATH = 1000;

function read(): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");

    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

/** Photos that ended the page, until somebody opens or removes them. */
const held = new Set(read());
let opening: string | undefined;
let isLeaving = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function write(): void {
  const ids = new Set([...held, ...(opening && !isLeaving ? [opening] : [])]);

  try {
    sessionStorage.setItem(KEY, JSON.stringify([...ids]));
  } catch {
    // Storage is blocked in some private windows, which do not keep photos either.
  }
}

export const isHeld = (id: string): boolean => held.has(id);

export function release(id: string): void {
  if (held.delete(id)) {
    write();
  }
}

/** Somebody wants to see the photo, whatever happens. */
export function openAgain(photo: PhotoItem): void {
  release(photo.id);
  openHeld(photo);
}

/** Somebody leaves, reloads or hides the page. When it ends then, that says nothing about the photo. */
export function setLeaving(leaving: boolean): void {
  isLeaving = leaving;
  write();
}

export function watchOpening(): void {
  // Photos are decoded one at a time.
  onDecoding((file, isBusy) => {
    clearTimeout(timer);

    if (isBusy) {
      opening = photos.value.find((photo) => toRaw(photo.file) === file)?.id;
      write();
    } else {
      timer = setTimeout(() => {
        opening = undefined;
        write();
      }, AFTERMATH);
    }
  });
}
