/** Test page: gives Playwright direct access to the engine, without the interface. */
import type { Crop } from "../../src/engine/crop";
import { Engine } from "../../src/engine/engine";
import { DEFAULTS, type Settings } from "../../src/engine/settings";
import { exportPhoto, type ExportOptions } from "../../src/io/export";
import { lookToCube } from "../../src/io/lut";

type Rgb = [number, number, number];

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Measured {
  mean: Rgb;
  /** Standard deviation. */
  noise: Rgb;
  /** The same for the difference between red and blue: zero when the noise has no colour. */
  colorNoise: number;
}

const engine = new Engine(document.querySelector("canvas")!);
/** Everything between pixels switched off, so colours can be compared one by one. */
const FLAT: Partial<Settings> = { grain: 0, halation: 0, softness: 0, couplerRadius: 0 };
let current: { width: number; height: number; data: Uint8ClampedArray } | undefined;

async function load(url: string): Promise<File> {
  const blob = await (await fetch(url)).blob();

  return new File([blob], url.split("/").pop()!, { type: blob.type });
}

/** Paints a test photo from areas of one colour each. Large ones become JPEG files, which are written faster. */
async function paint(
  width: number,
  height: number,
  areas: (Area & { color: string })[],
  colorSpace: PredefinedColorSpace = "srgb",
): Promise<File> {
  const context = new OffscreenCanvas(width, height).getContext("2d", { colorSpace })!;

  for (const area of areas) {
    context.fillStyle = area.color;
    context.fillRect(area.x, area.y, area.width, area.height);
  }

  const type = width * height > 4_000_000 ? "image/jpeg" : "image/png";

  return new File([await context.canvas.convertToBlob({ type, quality: 1 })], "painted", { type });
}

const harness = {
  FLAT,
  engine,
  canvas: document.querySelector("canvas")!,
  paint,
  load,

  render(
    file: File,
    change: Partial<Settings>,
    options: Partial<ExportOptions> = {},
    crop?: Crop,
  ): Promise<Blob> {
    const settings = { ...DEFAULTS, ...change };

    return exportPhoto(engine, { id: file.name, file, seed: 1, crop }, settings, {
      format: "png",
      quality: 100,
      longSide: 0,
      removePlace: true,
      ...options,
    });
  },

  /** The file for video programs, as text. */
  async cube(change: Partial<Settings>): Promise<string> {
    return (await lookToCube(engine, { ...DEFAULTS, ...change }, "Test")).text();
  },

  /** Renders a photo and keeps the pixels for measure(). */
  async develop(
    file: File,
    change: Partial<Settings>,
    options: Partial<ExportOptions> = {},
    crop?: Crop,
  ): Promise<{ width: number; height: number }> {
    const bitmap = await createImageBitmap(await harness.render(file, change, options, crop));
    const { width, height } = bitmap;
    const context = new OffscreenCanvas(width, height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    current = { width, height, data: context.getImageData(0, 0, width, height).data };

    return { width, height };
  },

  measure({ x, y, width, height }: Area): Measured {
    const { data, width: stride } = current!;
    const sum = [0, 0, 0];
    const squares = [0, 0, 0];
    let apart = 0;
    let apartSquares = 0;

    for (let row = y; row < y + height; row++) {
      for (let column = x; column < x + width; column++) {
        for (let k = 0; k < 3; k++) {
          const value = data[(row * stride + column) * 4 + k]!;
          sum[k]! += value;
          squares[k]! += value * value;
        }

        const difference =
          data[(row * stride + column) * 4]! - data[(row * stride + column) * 4 + 2]!;
        apart += difference;
        apartSquares += difference * difference;
      }
    }

    const count = width * height;
    const mean = sum.map((value) => value / count) as Rgb;

    return {
      mean,
      noise: squares.map((value, k) =>
        Math.sqrt(Math.max(0, value / count - mean[k]! ** 2)),
      ) as Rgb,
      colorNoise: Math.sqrt(Math.max(0, apartSquares / count - (apart / count) ** 2)),
    };
  },

  /** Counts graphics memory. Request number `broken` fails, in the same way as with a full memory. */
  watchMemory(): { requests: number; broken: number; textures: number; fences: number } {
    const gl = harness.canvas.getContext("webgl2")!;
    const memory = { requests: 0, broken: -1, textures: 0, fences: 0 };
    const wrap = (name: string, before: () => boolean) => {
      const real = (Reflect.get(gl, name) as (...values: unknown[]) => unknown).bind(gl);
      Object.assign(gl, {
        [name]: (...values: unknown[]) => (before() ? real(...values) : undefined),
      });
    };
    const tooLarge = gl.texStorage2D.bind(gl, gl.TEXTURE_2D, 1, gl.RGBA8, 1_000_000, 1);

    for (const name of ["texStorage2D", "texStorage3D", "texImage2D", "texImage3D"]) {
      wrap(name, () => {
        if (memory.requests++ === memory.broken) {
          tooLarge();

          return false;
        }

        return true;
      });
    }

    const count = (name: string, kind: "textures" | "fences", step: number) =>
      wrap(name, () => {
        memory[kind] += step;

        return true;
      });
    count("createTexture", "textures", 1);
    count("deleteTexture", "textures", -1);
    count("fenceSync", "fences", 1);
    count("deleteSync", "fences", -1);

    return memory;
  },

  /** A RAW photo of any size, made from the header of the small one. Gray, with stripes of two pixels, or in one colour. */
  async raw(width: number, height: number, pattern?: "stripes" | "color"): Promise<File> {
    const small = await (await load("/tests/fixtures/photo.dng")).arrayBuffer();
    const view = new DataView(small);
    const start = view.getUint32(4, true);
    let strip = 0;

    for (let i = 0; i < view.getUint16(start, true); i++) {
      const entry = start + 2 + i * 12;
      const tag = view.getUint16(entry, true);
      const change = new Map([
        [256, width],
        [257, height],
        [278, height],
        [279, width * height * 2],
      ]).get(tag);

      if (change) {
        view.setUint32(entry + 8, change, true);
      } else if (tag === 273) {
        strip = view.getUint32(entry + 8, true);
      }
    }

    const sensor = new Uint16Array(width * height).fill(0x4040);

    for (let i = 0; pattern && i < sensor.length; i++) {
      const x = i % width;
      // One in four pixels of a sensor sees red, and another one sees blue.
      const isBright =
        pattern === "stripes" ? x % 4 >= 2 : x % 2 === 0 && (i - x) % (2 * width) === 0;
      sensor[i] = isBright ? 0x8000 : 0x0800;
    }

    return new File([small.slice(0, strip), sensor], "large.dng");
  },

  /** What the engine shows on screen right now. Drawn and read in the same frame. */
  async lookAtScreen(): Promise<void> {
    const { canvas } = harness;
    const context = new OffscreenCanvas(canvas.width, canvas.height).getContext("2d")!;
    engine.invalidate();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    context.drawImage(canvas, 0, 0);
    current = {
      width: canvas.width,
      height: canvas.height,
      data: context.getImageData(0, 0, canvas.width, canvas.height).data,
    };
  },

  async toBase64(blob: Blob): Promise<string> {
    const reader = new FileReader();
    reader.readAsDataURL(blob);
    await new Promise((resolve) => reader.addEventListener("load", resolve));

    return (reader.result as string).split(",")[1]!;
  },
};

export type Harness = typeof harness;

declare global {
  interface Window {
    harness: Harness;
  }
}

window.harness = harness;
