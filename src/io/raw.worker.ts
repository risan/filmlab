import { sourceLimit, type Crop } from "../engine/crop";
import { LibRaw } from "@colorhythm/libraw-wasm";
import wasmUrl from "@colorhythm/libraw-wasm/libraw.wasm?url";
import { decodeSrgb } from "../engine/color";
import { MIDDLE_GRAY } from "../engine/film-model";
import { serve } from "../worker-client";

export interface RawPixels {
  /** Linear Rec. 2020 light as half floats, three per pixel, with middle gray at MIDDLE_GRAY. */
  data: Uint16Array<ArrayBuffer>;
  width: number;
  height: number;
}

export interface RawPhoto {
  overview: RawPixels;
  full?: RawPixels;
  fullWidth: number;
  fullHeight: number;
  /** Value at which the sensor was full. */
  clip: number;
}

/** What the photo in full size is for. */
export interface WantedFull {
  /** Long side of the finished picture. */
  longSide: number;
  crop: Crop;
}

type Job =
  | { file: Blob; want: "thumbnail" }
  | { file: Blob; want: "photo"; limit: number; full?: WantedFull }
  /** Every pixel, with the exposure that was found for the photo before. */
  | { file: Blob; want: "details"; clip: number };

const UNSUPPORTED = "This RAW file has an unsupported pixel format";
const REC2020 = 8;
/** The exposure is judged on a picture of this size, so it does not depend on the size of the development. */
const METER_SIZE = 160;

let ready: Promise<unknown> | undefined;
const float = new Float32Array(1);
const bits = new Uint32Array(float.buffer);

function toHalf(value: number): number {
  float[0] = value;
  const f = bits[0]!;
  const exponent = ((f >> 23) & 255) - 112;

  if (exponent <= 0) {
    return Math.round(value * 2 ** 24);
  }

  return Math.min(0x7bff, (exponent << 10) + ((f >> 13) & 1023) + ((f >> 12) & 1));
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);

  return values[values.length >> 1] ?? 0;
}

/** The library waits forever when its program is broken, so check the program before handing it over. */
async function loadLibrary(): Promise<void> {
  const response = await fetch(wasmUrl);

  if (!response.ok) {
    throw new Error(`Could not load the RAW decoder (${response.status})`);
  }

  const program = await response.arrayBuffer();

  if (!WebAssembly.validate(program)) {
    throw new Error("The RAW decoder is damaged");
  }

  await LibRaw.initialize(program);
}

function embeddedPreview(raw: LibRaw): Blob | undefined {
  try {
    raw.unpackThumb();
    const thumbnail = raw.dcrawMakeMemThumb();

    return thumbnail.type_ === "LIBRAW_IMAGE_JPEG"
      ? new Blob([thumbnail.data], { type: "image/jpeg" })
      : undefined;
  } catch {
    // Some files have no preview, and the photo itself can still be read.
    return undefined;
  }
}

/** Middle brightness of the camera's own picture, with its contrast curve undone. */
async function previewBrightness(preview: Blob): Promise<number | undefined> {
  try {
    const bitmap = await createImageBitmap(preview, {
      resizeWidth: METER_SIZE,
      resizeHeight: METER_SIZE,
      resizeQuality: "medium",
    });
    const context = new OffscreenCanvas(METER_SIZE, METER_SIZE).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const { data } = context.getImageData(0, 0, METER_SIZE, METER_SIZE);
    const values: number[] = [];

    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!].map((value) =>
        decodeSrgb(value / 255),
      ) as [number, number, number];
      values.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
    }

    const y = Math.min(0.96, median(values) / 1.03);
    const gray = MIDDLE_GRAY / 1.03;

    return MIDDLE_GRAY * (y / (1 - y) / (gray / (1 - gray))) ** (1 / 1.35);
  } catch {
    return undefined;
  }
}

/** RAW files are often darker than the camera's picture. Returns the factor that matches the two. */
async function exposureGain(photo: RawPixels, preview: Blob | undefined): Promise<number> {
  const { data } = reduce(photo, METER_SIZE);
  const values: number[] = [];

  for (let i = 0; i < data.length; i += 3) {
    values.push((0.2627 * data[i]! + 0.678 * data[i + 1]! + 0.0593 * data[i + 2]!) / 65535);
  }

  const wanted = (preview && (await previewBrightness(preview))) || MIDDLE_GRAY * 0.7;

  return Math.min(64, Math.max(0.25, wanted / Math.max(median(values), 1e-4)));
}

/** For each of `from` pixels: the first of `to` larger pixels it falls on, and its share that lies there. */
function shares(from: number, to: number): { first: number; share: number }[] {
  return Array.from({ length: from }, (_, i) => {
    const start = (i * to) / from;
    const first = Math.floor(start);

    return { first, share: Math.min(1, ((first + 1 - start) * from) / to) };
  });
}

/** Averages pixels, so the long side is `limit` at most. */
function reduce(photo: RawPixels, limit: number): RawPixels {
  const { data, width, height } = photo;
  const scale = limit / Math.max(width, height);

  if (scale >= 1) {
    return photo;
  }

  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const area = (width / w) * (height / h);
  const columns = shares(width, w);
  const rows = shares(height, h);
  const result = new Uint16Array(w * h * 3);
  const row = new Float32Array((w + 1) * 3);
  let sums = new Float32Array(row.length);
  let next = new Float32Array(row.length);

  for (let y = 0; y < height; y++) {
    row.fill(0);

    for (let x = 0, i = y * width * 3; x < width; x++) {
      const { first, share } = columns[x]!;

      for (let k = first * 3; k < first * 3 + 3; k++, i++) {
        row[k]! += data[i]! * share;
        row[k + 3]! += data[i]! * (1 - share);
      }
    }

    const { first, share } = rows[y]!;

    for (let i = 0; i < row.length; i++) {
      sums[i]! += row[i]! * share;
      next[i]! += row[i]! * (1 - share);
    }

    if (y === height - 1 || rows[y + 1]!.first > first) {
      for (let i = 0; i < w * 3; i++) {
        result[first * w * 3 + i] = sums[i]! / area + 0.5;
      }

      [sums, next] = [next, sums];
      next.fill(0);
    }
  }

  return { data: result, width: w, height: h };
}

interface Developed {
  photo: RawPixels;
  fullWidth: number;
  fullHeight: number;
}

/** Develops to 16-bit numbers, with a long side of `atLeast` when the photo has that many pixels. */
function develop(raw: LibRaw, atLeast: (width: number, height: number) => number): Developed {
  const sensor = [raw.getIWidth(), raw.getIHeight()] as const;
  raw.unpack();
  // At half size, four sensor pixels make one. That skips the slow work of guessing the missing colours.
  // Which side is up is not known yet, so the answer has to be enough for both.
  const needed = Math.max(atLeast(...sensor), atLeast(sensor[1], sensor[0]));
  raw.setHalfSize(Math.max(...sensor) / 2 >= needed ? 1 : 0);
  raw.setOutputColor(REC2020);
  raw.setOutputBps(16);
  raw.setGamma(0, 1);
  raw.setGamma(1, 1);
  raw.setUseCameraWb(1);
  raw.setNoAutoBright(1);
  raw.dcrawProcess();
  const { width, height, colors, bits: depth, data } = raw.dcrawMakeMemImage();

  if (colors !== 3 || depth !== 16) {
    throw new Error(UNSUPPORTED);
  }

  // Files that already hold all colours for every pixel stay at full size.
  const isHalf = raw.getIWidth() < sensor[0];
  // Photos can lie on their side in the file.
  const [long, short] = [Math.max(...sensor), Math.min(...sensor)];
  const full = (side: number, exact: number) =>
    // Half of an odd number was rounded. Some cameras need a stretch that the sensor size does not include.
    isHalf ? (Math.abs(side * 2 - exact) <= 1 ? exact : side * 2) : side;

  return {
    photo: {
      data: new Uint16Array(data.buffer as ArrayBuffer, data.byteOffset, width * height * 3),
      width,
      height,
    },
    fullWidth: full(width, width >= height ? long : short),
    fullHeight: full(height, width >= height ? short : long),
  };
}

/** Turns 16-bit numbers into half floats, in the same memory. */
function toLight(photo: RawPixels, gain: number): void {
  const halves = Uint16Array.from({ length: 65536 }, (_, i) => toHalf((i / 65535) * gain));

  for (let i = 0; i < photo.data.length; i++) {
    photo.data[i] = halves[photo.data[i]!]!;
  }
}

async function openPhoto(raw: LibRaw, limit: number, wanted?: WantedFull): Promise<RawPhoto> {
  const preview = embeddedPreview(raw);
  const { photo, ...size } = develop(raw, (width, height) =>
    wanted ? sourceLimit(wanted.crop, wanted.longSide, { width, height }) : limit * 0.75,
  );
  const overview = reduce(photo, limit);
  let full = wanted
    ? reduce(
        photo,
        sourceLimit(wanted.crop, wanted.longSide, {
          width: size.fullWidth,
          height: size.fullHeight,
        }),
      )
    : undefined;

  // The two are sent away separately, so they cannot share memory.
  if (full?.data === overview.data) {
    full = { ...full, data: full.data.slice() };
  }

  const clip = await exposureGain(overview, preview);
  toLight(overview, clip);

  if (full) {
    toLight(full, clip);
  }

  return { overview, full, ...size, clip };
}

/** For files without a built-in preview: a quick development at half size. */
async function quickPicture(raw: LibRaw): Promise<ImageBitmap> {
  raw.unpack();
  raw.setHalfSize(1);
  raw.setUseCameraWb(1);
  raw.dcrawProcess();
  const { width, height, colors, bits: depth, data } = raw.dcrawMakeMemImage();

  if (colors !== 3 || depth !== 8) {
    throw new Error(UNSUPPORTED);
  }

  const image = new ImageData(width, height);

  for (let from = 0, to = 0; from < data.length; to += 4) {
    image.data[to] = data[from++]!;
    image.data[to + 1] = data[from++]!;
    image.data[to + 2] = data[from++]!;
    image.data[to + 3] = 255;
  }

  return createImageBitmap(image);
}

serve<Job>(async (job) => {
  ready ??= loadLibrary();
  await ready.catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  const raw = new LibRaw();

  try {
    await raw.waitUntilReady();
    raw.open(await job.file.arrayBuffer());

    if (job.want === "thumbnail") {
      const preview = embeddedPreview(raw);

      if (preview) {
        return { result: preview };
      }

      const bitmap = await quickPicture(raw);

      return { result: bitmap, transfer: [bitmap] };
    }

    if (job.want === "details") {
      const { photo } = develop(raw, () => Infinity);
      toLight(photo, job.clip);

      return { result: photo, transfer: [photo.data.buffer] };
    }

    const photo = await openPhoto(raw, job.limit, job.full);
    const transfer = [photo.overview.data.buffer, ...(photo.full ? [photo.full.data.buffer] : [])];

    return { result: photo, transfer };
  } finally {
    raw.dispose();
  }
});
