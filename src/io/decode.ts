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

let decodesSmaller = "ImageDecoder" in globalThis;

/**
 * JPEG files can be decoded at 1/8, 2/8 ... of their size, which takes a fraction of the time and memory.
 * Returns nothing when that is no help, or when the browser cannot do it.
 */
async function decodeSmaller(file: Blob, limit: number): Promise<Decoded | undefined> {
  if (!decodesSmaller || file.type !== "image/jpeg") {
    return undefined;
  }

  // A damaged file gets its message from the usual decoder, which the caller tries next.
  return decodeReduced(file, limit).catch(() => undefined);
}

async function decodeReduced(file: Blob, limit: number): Promise<Decoded | undefined> {
  const photo = await sizeOf(file);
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
    const bitmap = decodesSmaller ? await shrink(image, within(photo, limit)) : undefined;
    image.close();

    return bitmap && { bitmap, photo };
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
async function decodeBitmap(file: Blob, limit = Infinity): Promise<Decoded> {
  const smaller = await decodeSmaller(file, limit);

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

  if (Math.max(photo.width, photo.height) <= limit) {
    return { bitmap, photo };
  }

  const reduced = await shrink(bitmap, within(photo, limit));
  bitmap.close();

  return { bitmap: reduced, photo };
}

/** Kept as a small JPEG file. Hundreds of opened pictures would need far more memory. */
export interface Thumbnail {
  picture: Blob;
  width: number;
  height: number;
}

/** Thumbnails that were made along the way, so a photo that is opened at once is only decoded once. */
const thumbnails = new WeakMap<File, Promise<Thumbnail>>();

async function toThumbnail(bitmap: ImageBitmap): Promise<Thumbnail> {
  const { width, height } = within(bitmap, THUMBNAIL_SIZE);
  const small = await shrink(bitmap, { width, height });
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
}

/** Small picture for the roll. RAW files carry a finished JPEG that is much faster to read. */
export function decodeThumbnail(file: File, wanted: () => boolean): Promise<Thumbnail> {
  return inTurn({ wanted }, async () => {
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
        : await decodeBitmap(source, THUMBNAIL_SIZE);
    const thumbnail = await toThumbnail(bitmap);
    bitmap.close();

    return thumbnail;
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

/** Only the pixels in full size, for looking at details. */
export function decodeDetails(file: File, turn: Turn): Promise<Pixels> {
  return inTurn({ urgent: true, ...turn }, async () => {
    if (!isRaw(file)) {
      return asPixels((await decodeBitmap(file)).bitmap);
    }

    const { full } = await raw.request<RawPhoto>({
      file,
      want: "photo",
      limit: PREVIEW_SIZE,
      fullLimit: Infinity,
    });

    return { kind: "raw", ...full! };
  });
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

  const { bitmap, photo } = await decodeBitmap(
    file,
    fullLimit === undefined ? PREVIEW_SIZE : Math.max(PREVIEW_SIZE, fullLimit),
  );
  const result = {
    look: { linear: false, space, clip: 1 },
    fullWidth: photo.width,
    fullHeight: photo.height,
  };

  if (fullLimit === undefined) {
    if (!thumbnails.has(file)) {
      const thumbnail = toThumbnail(bitmap);
      thumbnail.catch(() => thumbnails.delete(file));
      thumbnails.set(file, thumbnail);
    }

    return { ...result, overview: asPixels(bitmap) };
  }

  // Reading the file again needs far less memory than making a large picture smaller.
  const smaller = await decodeSmaller(file, PREVIEW_SIZE);
  const overview = asPixels(smaller?.bitmap ?? (await shrink(bitmap, within(photo, PREVIEW_SIZE))));

  if (Math.max(bitmap.width, bitmap.height) <= fullLimit) {
    return { ...result, overview, full: asPixels(bitmap) };
  }

  const full = asPixels(await shrink(bitmap, within(photo, fullLimit)));
  bitmap.close();

  return { ...result, overview, full };
}
