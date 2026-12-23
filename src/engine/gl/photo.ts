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

/** Uploads a rectangle of a photo. `smaller` prepares it for being drawn at a reduced size. */
function upload(context: Context, pixels: Pixels, area: Rect, smaller: boolean): WebGLTexture {
  return pixels.kind === "bitmap"
    ? context.picture(pixels.bitmap, area, smaller)
    : context.pixels(pixels.data, pixels.width, area, smaller);
}

export function wholePhoto(context: Context, pixels: Pixels): PhotoTexture {
  const { width, height } = pixels;

  return {
    texture: upload(context, pixels, { x: 0, y: 0, width, height }, true),
    left: 0,
    top: 0,
    width: 1,
    height: 1,
  };
}

/** Makes a part of a photo smaller before it goes to the graphics card. */
function uploadReduced(
  context: Context,
  bitmap: ImageBitmap,
  { x, y, width, height }: Rect,
  scale: number,
): WebGLTexture {
  const size = {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
  const canvas = new OffscreenCanvas(size.width, size.height);
  const drawing = canvas.getContext("2d", {
    alpha: false,
    colorSpace: context.pictureSpace === "p3" ? "display-p3" : "srgb",
  })!;
  drawing.imageSmoothingQuality = "high";
  drawing.scale(size.width / width, size.height / height);
  drawing.drawImage(bitmap, -x, -y);
  const texture = context.picture(canvas, { x: 0, y: 0, ...size }, true);
  // Gives the memory back.
  canvas.width = 1;
  canvas.height = 1;

  return texture;
}

/** `scale` makes the texture itself smaller, which only works for bitmaps. */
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
  const area = { x, y, width, height };

  return {
    texture:
      pixels.kind === "bitmap" && scale < 1
        ? uploadReduced(context, pixels.bitmap, area, scale)
        : upload(context, pixels, area, smaller),
    left: x / pixels.width,
    top: y / pixels.height,
    width: width / pixels.width,
    height: height / pixels.height,
  };
}
