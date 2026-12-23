import type { PhotoLook, Pixels } from "../engine/gl/photo";
import { WorkerClient } from "../worker-client";
import type { RawPhoto } from "./raw.worker";

/** Longest side of the picture that is kept while editing. */
export const PREVIEW_SIZE = 2560;
const THUMBNAIL_SIZE = 320;
/** Decoders hold a lot of memory, so they are stopped when they have nothing to do. */
const IDLE_MS = 5000;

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
  IDLE_MS,
);
const raw = new WorkerClient(
  () => new Worker(new URL("./raw.worker.ts", import.meta.url), { type: "module" }),
  IDLE_MS,
);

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

/** Small picture for the roll. RAW files carry a finished JPEG that is much faster to read. */
export async function decodeThumbnail(file: File): Promise<ImageBitmap> {
  const bitmap = isRaw(file)
    ? await raw.request<ImageBitmap>({ file, want: "thumbnail" })
    : await decodeBitmap(file);
  const small = await shrink(bitmap, THUMBNAIL_SIZE);
  bitmap.close();

  return small;
}

const asPixels = (bitmap: ImageBitmap): Pixels => ({
  kind: "bitmap",
  bitmap,
  width: bitmap.width,
  height: bitmap.height,
});

export function decodePhoto(file: File, space: PictureSpace, full: true): Promise<FullPhoto>;
export function decodePhoto(file: File, space: PictureSpace, full: false): Promise<DecodedPhoto>;
export async function decodePhoto(
  file: File,
  space: PictureSpace,
  full: boolean,
): Promise<DecodedPhoto | FullPhoto> {
  if (isRaw(file)) {
    const photo = await raw.request<RawPhoto>({ file, want: "photo", limit: PREVIEW_SIZE, full });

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
  const result = { look: { linear: false, space, clip: 1 }, fullWidth, fullHeight };
  const isSmall = Math.max(fullWidth, fullHeight) <= PREVIEW_SIZE;

  if (isSmall && !full) {
    return { ...result, overview: asPixels(bitmap) };
  }

  const overview = asPixels(await shrink(bitmap, PREVIEW_SIZE));

  if (full) {
    return { ...result, overview, full: asPixels(bitmap) };
  }

  bitmap.close();

  return { ...result, overview };
}
