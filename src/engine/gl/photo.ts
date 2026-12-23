import type { Context } from "./context";
import type { SourceSpace } from "../color";

/** Rectangle in pixels of the full-size photo. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Pixels of a photo, either from the browser's own decoder or from the RAW decoder. */
export type Pixels =
  | { kind: "bitmap"; bitmap: ImageBitmap; width: number; height: number }
  | { kind: "raw"; data: Uint16Array<ArrayBuffer>; width: number; height: number };

export function closePixels(pixels: Pixels): void {
  if (pixels.kind === "bitmap") {
    pixels.bitmap.close();
  }
}

/** A texture that covers all of a photo or one rectangle of it. */
export interface PhotoTexture {
  texture: WebGLTexture;
  /** Covered part of the photo, from 0 to 1. */
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PhotoLook {
  /** RAW photos hold scene light and need a camera curve to look normal. */
  linear: boolean;
  space: SourceSpace;
  /** Value at which the camera sensor or the file runs out of range. */
  clip: number;
}

export function wholePhoto(context: Context, pixels: Pixels): PhotoTexture {
  const texture =
    pixels.kind === "bitmap"
      ? context.picture(pixels.bitmap, true)
      : context.pixels(pixels.data, pixels.width, 0, 0, pixels.width, pixels.height, true);

  return { texture, left: 0, top: 0, width: 1, height: 1 };
}

let cutter: OffscreenCanvasRenderingContext2D | undefined;

/**
 * Uploads a rectangle of a photo by way of a small canvas. Asking createImageBitmap for the rectangle would be
 * shorter, but Chromium cuts the wrong part of photos that the camera stored sideways.
 */
function cut(
  context: Context,
  bitmap: ImageBitmap,
  { x, y, width, height }: Rect,
  smaller: boolean,
  scale: number,
): WebGLTexture {
  cutter ??= new OffscreenCanvas(1, 1).getContext("2d", {
    alpha: false,
    colorSpace: context.pictureSpace === "p3" ? "display-p3" : "srgb",
  })!;
  cutter.canvas.width = Math.max(1, Math.round(width * scale));
  cutter.canvas.height = Math.max(1, Math.round(height * scale));
  cutter.imageSmoothingQuality = "high";
  cutter.scale(cutter.canvas.width / width, cutter.canvas.height / height);
  cutter.drawImage(bitmap, -x, -y);
  const texture = context.picture(cutter.canvas, smaller);
  // Gives the memory back.
  cutter.canvas.width = 1;
  cutter.canvas.height = 1;

  return texture;
}

/**
 * `smaller` prepares the texture for being drawn at a reduced size. `scale` makes the texture itself smaller,
 * which only works for bitmaps.
 */
export function photoPart(
  context: Context,
  pixels: Pixels,
  wanted: Rect,
  smaller = false,
  scale = 1,
): PhotoTexture {
  // One extra pixel on each side, so smooth reading between pixels works at the borders.
  const x = Math.max(0, Math.floor(wanted.x) - 1);
  const y = Math.max(0, Math.floor(wanted.y) - 1);
  const width = Math.min(pixels.width, Math.ceil(wanted.x + wanted.width) + 1) - x;
  const height = Math.min(pixels.height, Math.ceil(wanted.y + wanted.height) + 1) - y;
  const texture =
    pixels.kind === "bitmap"
      ? cut(context, pixels.bitmap, { x, y, width, height }, smaller, scale)
      : context.pixels(pixels.data, pixels.width, x, y, width, height, smaller);

  return {
    texture,
    left: x / pixels.width,
    top: y / pixels.height,
    width: width / pixels.width,
    height: height / pixels.height,
  };
}
