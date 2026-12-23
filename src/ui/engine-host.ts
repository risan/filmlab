import { shallowRef } from "vue";
import type { Engine } from "../engine/engine";
import type { Settings } from "../engine/settings";

/** The engine lives with the viewer's canvas. Everything else reaches it through here. */
export const engine = shallowRef<Engine>();
export const engineError = shallowRef("");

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

/** Draws a thumbnail, if it is still `wanted` then. Says whether it did: a missing one needs no message. */
export async function drawSmall(
  canvas: HTMLCanvasElement,
  source: ImageBitmap,
  settings: Settings,
  seed: number,
  wanted: () => boolean,
): Promise<boolean> {
  try {
    return await (await ready()).drawThumbnail(canvas, source, settings, seed, wanted);
  } catch {
    return false;
  }
}
