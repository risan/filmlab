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

type Job =
  | { file: Blob; want: "thumbnail" }
  | { file: Blob; want: "photo"; limit: number; fullLimit?: number };

const UNSUPPORTED = "This RAW file has an unsupported pixel format";
const REC2020 = 8;
/** The exposure of a RAW file is judged on a grid of about this many samples. */
const METER_SAMPLES = 20_000;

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
      resizeWidth: 160,
      resizeHeight: 160,
      resizeQuality: "medium",
    });
    const context = new OffscreenCanvas(160, 160).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const { data } = context.getImageData(0, 0, 160, 160);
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
async function exposureGain(pixels: Uint16Array, preview: Blob | undefined): Promise<number> {
  const step = Math.max(1, Math.floor(pixels.length / 3 / METER_SAMPLES)) * 3;
  const values: number[] = [];

  for (let i = 0; i < pixels.length; i += step) {
    values.push((0.2627 * pixels[i]! + 0.678 * pixels[i + 1]! + 0.0593 * pixels[i + 2]!) / 65535);
  }

  const wanted = (preview && (await previewBrightness(preview))) || MIDDLE_GRAY * 0.7;

  return Math.min(64, Math.max(0.25, wanted / Math.max(median(values), 1e-4)));
}

/** Averages blocks of pixels, so the preview uses little memory. */
function shrink(
  pixels: Uint16Array<ArrayBuffer>,
  width: number,
  height: number,
  factor: number,
): RawPixels {
  const w = Math.floor(width / factor);
  const h = Math.floor(height / factor);
  const data = new Uint16Array(w * h * 3);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let k = 0; k < 3; k++) {
        let sum = 0;

        for (let v = 0; v < factor; v++) {
          for (let u = 0; u < factor; u++) {
            sum += pixels[((y * factor + v) * width + x * factor + u) * 3 + k]!;
          }
        }

        data[(y * w + x) * 3 + k] = sum / (factor * factor);
      }
    }
  }

  return { data, width: w, height: h };
}

async function develop(raw: LibRaw, limit: number, fullLimit?: number): Promise<RawPhoto> {
  const preview = embeddedPreview(raw);
  const sensorWidth = raw.getIWidth();
  const half = Math.max(sensorWidth, raw.getIHeight()) / 2;
  raw.unpack();
  // At half size, four sensor pixels make one. That skips the slow work of guessing the missing colours.
  raw.setHalfSize(half >= (fullLimit ?? limit * 0.75) ? 1 : 0);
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
  const size = raw.getIWidth() < sensorWidth ? 2 : 1;
  const pixels = new Uint16Array(data.buffer as ArrayBuffer, data.byteOffset, width * height * 3);
  const gain = await exposureGain(pixels, preview);
  const longSide = Math.max(width, height);
  const reduced = (factor: number): RawPixels =>
    factor > 1 ? shrink(pixels, width, height, factor) : { data: pixels, width, height };
  const overview = reduced(Math.round(longSide / limit));
  let full = fullLimit ? reduced(Math.floor(longSide / fullLimit)) : undefined;

  // The two are sent away separately, so they cannot share memory.
  if (full?.data === overview.data) {
    full = { ...full, data: full.data.slice() };
  }

  const halves = Uint16Array.from({ length: 65536 }, (_, i) => toHalf((i / 65535) * gain));

  for (const part of full ? [overview.data, full.data] : [overview.data]) {
    for (let i = 0; i < part.length; i++) {
      part[i] = halves[part[i]!]!;
    }
  }

  return {
    overview,
    full,
    fullWidth: width * size,
    fullHeight: height * size,
    clip: gain,
  };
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

    const photo = await develop(raw, job.limit, job.fullLimit);
    const transfer = [photo.overview.data.buffer, ...(photo.full ? [photo.full.data.buffer] : [])];

    return { result: photo, transfer };
  } finally {
    raw.dispose();
  }
});
