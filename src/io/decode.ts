import { sourceLimit, WHOLE, type Crop } from "../engine/crop";
import type { PhotoLook, Pixels } from "../engine/gl/photo";
import { WorkerClient } from "../worker-client";
import type { RawPhoto, RawPixels, WantedFull } from "./raw.worker";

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

const HEIC_KEY = "filmlab.heic";
/** Some browsers open HEIC by themselves. This one does not, as an earlier photo has shown. */
export function needsHeicDecoder(): boolean {
  try {
    return localStorage.getItem(HEIC_KEY) !== null;
  } catch {
    return false;
  }
}

const heic = new WorkerClient(() => {
  try {
    localStorage.setItem(HEIC_KEY, "yes");
  } catch {
    // Only matters without internet, and then nothing is stored anyway.
  }

  return new Worker(new URL("./heic.worker.ts", import.meta.url), { type: "module" });
}, DECODER_LIMITS);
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

let watchDecoding = (_file: File, _isBusy: boolean): void => {};

/** Tells when decoding a photo starts and ends. It needs so much memory that it can end the page of a phone. */
export function onDecoding(listener: typeof watchDecoding): void {
  watchDecoding = listener;
}

/** One decoded photo can take hundreds of megabytes, so photos are decoded one at a time. */
async function inTurn<T>(file: File, turn: Turn, decode: () => Promise<T>): Promise<T> {
  if (busy) {
    await new Promise<void>((start) => waiting.push({ urgent: turn.urgent ?? false, start }));
  }

  busy = true;

  try {
    if (turn.wanted && !turn.wanted()) {
      throw new NotNeededError();
    }

    watchDecoding(file, true);

    try {
      return await decode();
    } finally {
      watchDecoding(file, false);
    }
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

/** Only by its name, for a guess that must not wait. */
export function looksLikeHeic(file: File): boolean {
  return /^image\/hei[cf]/.test(file.type) || ["heic", "heif"].includes(extension(file.name));
}

async function isHeic(file: Blob): Promise<boolean> {
  const head = new TextDecoder("latin1").decode(await file.slice(4, 12).arrayBuffer());

  return /^ftyp(hei|hev|mif|msf)/.test(head);
}

interface Size {
  width: number;
  height: number;
}

/** Reads the size from the start of the file, without decoding the picture. */
async function sizeOf(file: Blob): Promise<Size> {
  const image = new Image();
  image.src = URL.createObjectURL(file);

  try {
    await new Promise((resolve, reject) => {
      image.addEventListener("load", resolve);
      image.addEventListener("error", reject);
    });

    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

/** Size with a long side of at most `limit`. */
function within({ width, height }: Size, limit: number): Size {
  const scale = Math.min(1, limit / Math.max(width, height));

  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function shrink(source: ImageBitmap | VideoFrame, size: Size): Promise<ImageBitmap> {
  return createImageBitmap(source, {
    resizeWidth: size.width,
    resizeHeight: size.height,
    resizeQuality: "high",
  });
}

/** Closes the original in any case. A large one must not wait for the browser to clean its memory. */
async function replaceBySmaller(
  source: ImageBitmap | VideoFrame,
  size: Size,
): Promise<ImageBitmap> {
  try {
    return await shrink(source, size);
  } finally {
    source.close();
  }
}

/** The wanted long side for a photo of some size. */
type Limit = (photo: Size) => number;

let decodesSmaller = "ImageDecoder" in globalThis;

/**
 * JPEG files can be decoded at 1/8, 2/8 ... of their size, which takes a fraction of the time and memory.
 * Returns nothing when that is no help, or when the browser cannot do it.
 */
async function decodeSmaller(file: Blob, limit: Limit): Promise<Decoded | undefined> {
  if (!decodesSmaller || file.type !== "image/jpeg") {
    return undefined;
  }

  // A damaged file gets its message from the usual decoder, which the caller tries next.
  return decodeReduced(file, limit).catch(() => undefined);
}

async function decodeReduced(file: Blob, wanted: Limit): Promise<Decoded | undefined> {
  const photo = await sizeOf(file);
  const limit = wanted(photo);
  const part = Math.ceil((limit / Math.max(photo.width, photo.height)) * 8) / 8;

  if (part >= 1) {
    return undefined;
  }

  const decoder = new ImageDecoder({
    data: file.stream(),
    type: file.type,
    desiredWidth: Math.ceil(photo.width * part),
    desiredHeight: Math.ceil(photo.height * part),
  });

  try {
    const { image } = await decoder.decode();
    // Safari accepts the wanted size, but ignores it.
    decodesSmaller = image.displayWidth < photo.width;

    if (!decodesSmaller) {
      image.close();

      return undefined;
    }

    return { bitmap: await replaceBySmaller(image, within(photo, limit)), photo };
  } finally {
    decoder.close();
  }
}

interface Decoded {
  bitmap: ImageBitmap;
  /** Size of the photo in the file. */
  photo: Size;
}

/**
 * Browsers read most formats themselves. Only Safari reads HEIC, so others need our own decoder.
 * With a limit, the picture is reduced to that long side.
 */
async function decodeBitmap(file: Blob, wanted?: Limit): Promise<Decoded> {
  const smaller = wanted && (await decodeSmaller(file, wanted));

  if (smaller) {
    return smaller;
  }

  const bitmap = await createImageBitmap(file).catch(async (error: unknown) => {
    if (await isHeic(file)) {
      return heic.request<ImageBitmap>({ file });
    }

    throw error;
  });
  const photo = { width: bitmap.width, height: bitmap.height };

  const limit = wanted?.(photo) ?? Infinity;

  if (Math.max(photo.width, photo.height) <= limit) {
    return { bitmap, photo };
  }

  return { bitmap: await replaceBySmaller(bitmap, within(photo, limit)), photo };
}

/** Kept as a small JPEG file. Hundreds of opened pictures would need far more memory. */
export interface Thumbnail {
  /**
   * A JPEG as plain bytes. It is stored with every edit of a photo, and Safari has to copy a blob to the disk first: the
   * edit is lost when the page ends before that, and it fails when the blob came out of the storage.
   */
  picture: ArrayBuffer;
  width: number;
  height: number;
}

/** Thumbnails that were made along the way, so a photo that is opened at once is only decoded once. */
const thumbnails = new WeakMap<File, Promise<Thumbnail>>();

async function toThumbnail(bitmap: ImageBitmap): Promise<Thumbnail> {
  const { width, height } = within(bitmap, THUMBNAIL_SIZE);
  const context = new OffscreenCanvas(width, height).getContext("2d", {
    colorSpace: "display-p3",
  })!;

  if (bitmap.width > width) {
    const small = await shrink(bitmap, { width, height });
    context.drawImage(small, 0, 0);
    small.close();
  } else {
    context.drawImage(bitmap, 0, 0);
  }

  const picture = await context.canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });

  return {
    picture: await picture.arrayBuffer(),
    width,
    height,
  };
}

/** Keeps a thumbnail for later. After a problem, the next one that needs it can try again. */
function keepThumbnail(file: File, thumbnail: Promise<Thumbnail>): void {
  thumbnails.set(file, thumbnail);
  thumbnail.catch(() => thumbnails.delete(file));
}

/** Small picture for the roll. RAW files carry a finished JPEG that is much faster to read. */
export function decodeThumbnail(file: File, wanted: () => boolean): Promise<Thumbnail> {
  return inTurn(file, { wanted }, async () => {
    const made = thumbnails.get(file);

    if (made) {
      return made;
    }

    const source = isRaw(file)
      ? await raw.request<Blob | ImageBitmap>({ file, want: "thumbnail" })
      : file;
    const { bitmap } =
      source instanceof ImageBitmap
        ? { bitmap: source }
        : await decodeBitmap(source, () => THUMBNAIL_SIZE);

    try {
      const thumbnail = toThumbnail(bitmap);
      keepThumbnail(file, thumbnail);

      return await thumbnail;
    } finally {
      bitmap.close();
    }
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
  return inTurn(file, { urgent: true, ...turn }, () => decode(file, space));
}

/** Only the pixels in full size, for looking at details of a photo that is already open. */
export function decodeDetails(file: File, look: PhotoLook, turn: Turn): Promise<Pixels> {
  return inTurn(file, { urgent: true, ...turn }, async () => {
    if (!isRaw(file)) {
      return asPixels((await decodeBitmap(file)).bitmap);
    }

    const pixels = await raw.request<RawPixels>({ file, want: "details", clip: look.clip });

    return { kind: "raw", ...pixels };
  });
}

/**
 * The photo in full size as well. "full" is reduced to what a picture with this long side needs after the crop: a
 * small export of a large photo then needs little graphics memory.
 */
export function decodeFull(
  file: File,
  space: PictureSpace,
  longSide: number,
  turn: Turn = {},
  crop: Crop = WHOLE,
): Promise<FullPhoto> {
  return inTurn(file, turn, () => decode(file, space, { longSide, crop }) as Promise<FullPhoto>);
}

async function decode(
  file: File,
  space: PictureSpace,
  wanted?: WantedFull,
): Promise<DecodedPhoto | FullPhoto> {
  if (isRaw(file)) {
    const photo = await raw.request<RawPhoto>({
      file,
      want: "photo",
      limit: PREVIEW_SIZE,
      full: wanted,
    });

    return {
      overview: { kind: "raw", ...photo.overview },
      ...(photo.full && { full: { kind: "raw", ...photo.full } }),
      look: { linear: true, space: "rec2020", clip: photo.clip },
      fullWidth: photo.fullWidth,
      fullHeight: photo.fullHeight,
    };
  }

  const fullLimit = (size: Size) => (wanted ? sourceLimit(wanted.crop, wanted.longSide, size) : 0);
  const { bitmap, photo } = await decodeBitmap(file, (size) =>
    Math.max(PREVIEW_SIZE, fullLimit(size)),
  );
  const result = {
    look: { linear: false, space, clip: 1 },
    fullWidth: photo.width,
    fullHeight: photo.height,
  };

  if (!wanted) {
    if (!thumbnails.has(file)) {
      keepThumbnail(file, toThumbnail(bitmap));
    }

    return { ...result, overview: asPixels(bitmap) };
  }

  try {
    if (Math.max(bitmap.width, bitmap.height) <= PREVIEW_SIZE) {
      const full = await shrink(bitmap, within(photo, fullLimit(photo)));

      return { ...result, overview: asPixels(bitmap), full: asPixels(full) };
    }

    // Reading the file again needs far less memory than making a large picture smaller.
    const smaller = await decodeSmaller(file, () => PREVIEW_SIZE);
    const overview = smaller?.bitmap ?? (await shrink(bitmap, within(photo, PREVIEW_SIZE)));

    return { ...result, overview: asPixels(overview), full: asPixels(bitmap) };
  } catch (error) {
    bitmap.close();
    throw error;
  }
}
