/** Test page: gives Playwright direct access to the engine, without the interface. */
import { Engine } from "../../src/engine/engine";
import { DEFAULTS, type Settings } from "../../src/engine/settings";
import { exportPhoto, type ExportOptions } from "../../src/io/export";

type Rgb = [number, number, number];

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Measured {
  mean: Rgb;
  /** Standard deviation. */
  noise: Rgb;
}

const engine = new Engine(document.querySelector("canvas")!);
/** Everything between pixels switched off, so colours can be compared one by one. */
const FLAT: Partial<Settings> = { grain: 0, halation: 0, softness: 0, couplerRadius: 0 };
let current: { width: number; height: number; data: Uint8ClampedArray } | undefined;

async function load(url: string): Promise<File> {
  return new File([await (await fetch(url)).blob()], url.split("/").pop()!);
}

/** Paints a test photo from areas of one colour each, and returns it as a PNG file. */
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

  return new File([await context.canvas.convertToBlob({ type: "image/png" })], "painted.png", {
    type: "image/png",
  });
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
  ): Promise<Blob> {
    const settings = { ...DEFAULTS, ...change };

    return exportPhoto(engine, { id: file.name, file, seed: 1 }, settings, {
      format: "png",
      quality: 100,
      longSide: 0,
      ...options,
    });
  },

  /** Renders a photo and keeps the pixels for measure(). */
  async develop(
    file: File,
    change: Partial<Settings>,
    options: Partial<ExportOptions> = {},
  ): Promise<{ width: number; height: number }> {
    const bitmap = await createImageBitmap(await harness.render(file, change, options));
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

    for (let row = y; row < y + height; row++) {
      for (let column = x; column < x + width; column++) {
        for (let k = 0; k < 3; k++) {
          const value = data[(row * stride + column) * 4 + k]!;
          sum[k]! += value;
          squares[k]! += value * value;
        }
      }
    }

    const count = width * height;
    const mean = sum.map((value) => value / count) as Rgb;

    return {
      mean,
      noise: squares.map((value, k) =>
        Math.sqrt(Math.max(0, value / count - mean[k]! ** 2)),
      ) as Rgb,
    };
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
