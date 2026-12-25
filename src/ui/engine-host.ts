import { shallowRef } from "vue";
import type { Crop } from "../engine/crop";
import type { Engine, Place } from "../engine/engine";
import type { Settings } from "../engine/settings";
import type { Vec3 } from "../engine/types";
import type { Thumbnail } from "../io/decode";

/** The engine lives with the viewer's canvas. Everything else reaches it through here. */
export const engine = shallowRef<Engine>();
export const engineError = shallowRef("");

/** Size of the whole open photo. Missing while it is opening. */
export const photoSize = shallowRef<{ width: number; height: number }>();
/** How often each tone is in the picture: 64 counts for red, then green, then blue. */
export const histogram = shallowRef<Uint32Array>();
/** Goes up when the graphics card had a reset. Small pictures that failed meanwhile are drawn again. */
export const restored = shallowRef(0);
/** Goes up when an enlarged picture can be drawn again, because the photo is there in full size. */
export const sharper = shallowRef(0);
/** While this is set, the next press on the photo gives it the colour there. */
export const picking = shallowRef<(color: Vec3) => void>();

let waiting: (() => void)[] = [];

export function setEngine(value: Engine): void {
  engine.value = value;

  for (const resume of waiting) {
    resume();
  }

  waiting = [];
}

async function ready(): Promise<Engine> {
  if (!engine.value) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }

  return engine.value!;
}

/** Empties a thumbnail, so it can never show a photo or a look that is not there any more. */
export function clearSmall(canvas: HTMLCanvasElement): void {
  canvas.width = 3;
  canvas.height = 2;
}

/**
 * Draws the open photo with other settings, for a size on screen in the shape of the picture. Says whether it did,
 * and passes errors on. With a `place`, only that part is drawn, enlarged.
 */
export async function drawLarge(
  canvas: HTMLCanvasElement,
  settings: Settings,
  size: { width: number; height: number },
  wanted: () => boolean,
  place?: Place,
): Promise<boolean> {
  return (await ready()).drawOpen(canvas, settings, size, wanted, place);
}

/** Draws a thumbnail, if it is still `wanted` then. Says whether it did: a missing one needs no message. */
export async function drawSmall(
  canvas: HTMLCanvasElement,
  source: Thumbnail,
  settings: Settings,
  seed: number,
  wanted: () => boolean,
  crop?: Crop,
): Promise<boolean> {
  try {
    return await (await ready()).drawThumbnail(canvas, source, settings, seed, wanted, crop);
  } catch {
    return false;
  }
}
