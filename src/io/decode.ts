import type { PhotoLook, Pixels } from "../engine/gl/photo";
import { WorkerClient } from "../worker-client";
import type { RawPhoto } from "./raw.worker";

/** Longest side of the picture that is kept while editing. */
export const PREVIEW_SIZE = 2560;
const THUMBNAIL_SIZE = 256;
/** Decoders hold a lot of memory, so they are stopped when they have nothing to do. */
const DECODER_LIMITS = { idleMs: 5000, timeoutMs: 180_000 };

export interface DecodedPhoto {
  /** The whole photo, reduced to PREVIEW_SIZE. */
  overview: Pixels;
  look: PhotoLook;
  fullWidth: number;
  fullHeight: number;
}

export interface FullPhoto extends DecodedPhoto {
  full: Pixels;
}

/** Colour space of pictures after upload to the GPU, see Context.pictureSpace. */
type PictureSpace = "srgb" | "p3";

const heic = new WorkerClient(
  () => new Worker(new URL("./heic.worker.ts", import.meta.url), { type: "module" }),
  DECODER_LIMITS,
);
const raw = new WorkerClient(
  () => new Worker(new URL("./raw.worker.ts", import.meta.url), { type: "module" }),
  DECODER_LIMITS,
);

interface Turn {
  /** Goes before photos that wait for a thumbnail or to be saved. */
  urgent?: boolean;
  /** Asked when the turn comes: is the result still needed? */
  wanted?: () => boolean;
}

/** Says that a photo was not decoded, because nobody needed it any more. */
export class NotNeededError extends Error {}

const waiting: { urgent: boolean; start: () => void }[] = [];
let busy = false;

/** One decoded photo can take hundreds of megabytes, so photos are decoded one at a time. */
async function inTurn<T>(turn: Turn, decode: () => Promise<T>): Promise<T> {
  if (busy) {
    await new Promise<void>((start) => waiting.push({ urgent: turn.urgent ?? false, start }));
  }

  busy = true;

  try {
    if (turn.wanted && !turn.wanted()) {
      throw new NotNeededError();
    }

    return await decode();
  } finally {
    const first = waiting.findIndex((job) => job.urgent);
    const [next] = waiting.splice(Math.max(0, first), 1);

    if (next) {
      next.start();
    } else {
      busy = false;
    }
  }
}

export const RAW_EXTENSIONS = [
  "dng",
  "cr2",
  "cr3",
  "crw",
  "nef",
  "nrw",
  "arw",
  "srf",
  "sr2",
  "raf",
  "orf",
  "rw2",
  "pef",
  "srw",
  "3fr",
  "erf",
  "iiq",
  "rwl",
  "x3f",
];
const PHOTO_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "avif", "heic", "heif"];
export const ACCEPT = [
  "image/*",
  ...PHOTO_EXTENSIONS.map((e) => `.${e}`),
  ...RAW_EXTENSIONS.map((e) => `.${e}`),
].join(",");

function extension(name: string): string {
  return name.slice(name.lastIndexOf(".") + 1).toLowerCase();
}

export function isRaw(file: File): boolean {
  return RAW_EXTENSIONS.includes(extension(file.name));
}

export function isPhoto(file: File): boolean {
  return (
    isRaw(file) || file.type.startsWith("image/") || PHOTO_EXTENSIONS.includes(extension(file.name))
  );
}

async function isHeic(file: File): Promise<boolean> {
  const head = new TextDecoder("latin1").decode(await file.slice(4, 12).arrayBuffer());

  return /^ftyp(hei|hev|mif|msf)/.test(head);
}

/** Browsers read most formats themselves. Only Safari reads HEIC, so others need our own decoder. */
async function decodeBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch (error) {
    if (await isHeic(file)) {
      return heic.request<ImageBitmap>({ file });
    }

    throw error;
  }
}

function shrink(bitmap: ImageBitmap, limit: number): Promise<ImageBitmap> {
  const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));

  return createImageBitmap(bitmap, {
    resizeWidth: Math.max(1, Math.round(bitmap.width * scale)),
    resizeHeight: Math.max(1, Math.round(bitmap.height * scale)),
    resizeQuality: "high",
  });
}

/** Kept as a small JPEG file. Hundreds of opened pictures would need far more memory. */
export interface Thumbnail {
  picture: Blob;
  width: number;
  height: number;
}

/** Small picture for the roll. RAW files carry a finished JPEG that is much faster to read. */
export function decodeThumbnail(file: File, wanted: () => boolean): Promise<Thumbnail> {
  return inTurn({ wanted }, async () => {
    const bitmap = isRaw(file)
      ? await raw.request<ImageBitmap>({ file, want: "thumbnail" })
      : await decodeBitmap(file);
    const small = await shrink(bitmap, THUMBNAIL_SIZE);
    bitmap.close();
    const { width, height } = small;
    const context = new OffscreenCanvas(width, height).getContext("2d", {
      colorSpace: "display-p3",
    })!;
    context.drawImage(small, 0, 0);
    small.close();

    return {
      picture: await context.canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 }),
      width,
      height,
    };
  });
}

const asPixels = (bitmap: ImageBitmap): Pixels => ({
  kind: "bitmap",
  bitmap,
  width: bitmap.width,
  height: bitmap.height,
});

/** The photo for editing on screen. */
export function decodeOverview(file: File, space: PictureSpace, turn: Turn): Promise<DecodedPhoto> {
  return inTurn({ urgent: true, ...turn }, () => decode(file, space));
}

/**
 * The photo in full size as well. With a limit, "full" is reduced to about that size, and never to less:
 * a small export of a large photo then needs little graphics memory.
 */
export function decodeFull(
  file: File,
  space: PictureSpace,
  limit: number,
  turn: Turn = {},
): Promise<FullPhoto> {
  return inTurn(turn, () => decode(file, space, limit) as Promise<FullPhoto>);
}

async function decode(
  file: File,
  space: PictureSpace,
  fullLimit?: number,
): Promise<DecodedPhoto | FullPhoto> {
  if (isRaw(file)) {
    const photo = await raw.request<RawPhoto>({
      file,
      want: "photo",
      limit: PREVIEW_SIZE,
      fullLimit,
    });

    return {
      overview: { kind: "raw", ...photo.overview },
      ...(photo.full && { full: { kind: "raw", ...photo.full } }),
      look: { linear: true, space: "rec2020", clip: photo.clip },
      fullWidth: photo.fullWidth,
      fullHeight: photo.fullHeight,
    };
  }

  const bitmap = await decodeBitmap(file);
  const { width: fullWidth, height: fullHeight } = bitmap;
  const longSide = Math.max(fullWidth, fullHeight);
  const result = { look: { linear: false, space, clip: 1 }, fullWidth, fullHeight };

  if (fullLimit === undefined && longSide <= PREVIEW_SIZE) {
    return { ...result, overview: asPixels(bitmap) };
  }

  const overview = asPixels(await shrink(bitmap, PREVIEW_SIZE));

  if (fullLimit !== undefined && longSide <= fullLimit) {
    return { ...result, overview, full: asPixels(bitmap) };
  }

  const full = fullLimit === undefined ? undefined : asPixels(await shrink(bitmap, fullLimit));
  bitmap.close();

  return { ...result, overview, ...(full && { full }) };
}
