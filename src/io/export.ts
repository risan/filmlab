import type { Engine, Margins, Photo } from "../engine/engine";
import type { Settings } from "../engine/settings";
import { addExif, readExif } from "./exif";
import { TiffWriter } from "./tiff";
import { ZipWriter } from "./zip";

export type FileFormat = "jpeg" | "png" | "tiff";

export interface ExportOptions {
  format: FileFormat;
  /** JPEG quality from 1 to 100. */
  quality: number;
  /** Longest side in pixels. Zero keeps the size of the photo. */
  longSide: number;
  /** Leaves out where the photo was taken. Only JPEG files contain that at all. */
  removePlace: boolean;
}

/** Something around a picture, or on top of it. */
export interface Frame {
  /** The space around a picture with this size, in whole pixels. */
  margins: (width: number, height: number) => Margins;
  /** Draws over the finished picture, which starts where the margins end. The size is that of the picture alone. */
  draw: (
    context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    width: number,
    height: number,
  ) => void;
}

const EXTENSION: Record<FileFormat, string> = { jpeg: "jpg", png: "png", tiff: "tif" };
/** ZIP files stop working at 4 GB, so large batches are split. */
const ZIP_LIMIT = 1_500_000_000;

export async function exportPhoto(
  engine: Engine,
  photo: Photo,
  settings: Settings,
  options: ExportOptions,
  wanted?: () => boolean,
  frame?: Frame,
): Promise<Blob> {
  const longSide = options.longSide || Infinity;
  const margins = (width: number, height: number) =>
    frame?.margins(width, height) ?? { x: 0, top: 0, bottom: 0 };
  /** With the frame, because that is the picture that people get. */
  const longest = (width: number, height: number) => {
    const { x, top, bottom } = margins(width, height);

    return Math.max(width + 2 * x, height + top + bottom);
  };
  const picture = { width: 0, height: 0, x: 0, y: 0 };
  const size = { width: 0, height: 0 };
  const measure = (width: number, height: number) => {
    const { x, top, bottom } = margins(width, height);
    Object.assign(picture, { width, height, x, y: top });
    size.width = width + 2 * x;
    size.height = height + top + bottom;
  };

  const drawFrame = (target: OffscreenCanvasRenderingContext2D) =>
    frame!.draw(target, picture.width, picture.height);

  if (options.format === "tiff") {
    let writer: TiffWriter | undefined;
    await engine.renderFull(
      photo,
      settings,
      longSide,
      16,
      (width, height) => {
        measure(width, height);
        writer = new TiffWriter(size.width, size.height);
      },
      (pixels, area) =>
        writer!.write(pixels as Float32Array, {
          ...area,
          x: area.x + picture.x,
          y: area.y + picture.y,
        }),
      wanted,
      longest,
    );

    if (frame) {
      drawInBands(size, drawFrame, (_, context, top) => {
        const rows = Math.min(BAND, size.height - top);
        writer!.cover(context.getImageData(0, 0, size.width, rows), top);
      });
    }

    return writer!.finish();
  }

  let canvas: OffscreenCanvas | undefined;
  let context: OffscreenCanvasRenderingContext2D | null | undefined;
  let blob: Blob;

  try {
    await engine.renderFull(
      photo,
      settings,
      longSide,
      8,
      (width, height) => {
        measure(width, height);
        canvas = new OffscreenCanvas(size.width, size.height);
        // Frequent reading keeps the picture in normal memory, where the encoder needs it.
        context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });

        if (!context) {
          throw new Error("This photo is too large for your browser. Choose a smaller size.");
        }
      },
      (pixels, area) => {
        context!.putImageData(
          new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, area.width, area.height),
          area.x + picture.x,
          area.y + picture.y,
        );
      },
      wanted,
      longest,
    );

    if (frame) {
      drawInBands(size, drawFrame, (band, _, top) => context!.drawImage(band, 0, top));
    }

    blob = await canvas!.convertToBlob({
      type: `image/${options.format}`,
      quality: options.quality / 100,
    });
  } finally {
    // Gives the memory back right away instead of at the next cleanup.
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
    }
  }

  if (options.format === "jpeg") {
    const camera = readExif(await photo.file.arrayBuffer());

    if (camera) {
      const info = options.removePlace ? { ...camera, place: [] } : camera;

      return addExif(blob, info, size.width, size.height);
    }
  }

  return blob;
}

/** Rows that are drawn at once. A second canvas for the whole of a large photo would need too much memory. */
const BAND = 256;

/**
 * Draws a frame on transparent rows and hands them over from top to bottom. Straight on the picture, which has no
 * transparency, letters would get the coloured edges that are meant for screens.
 */
function drawInBands(
  { width, height }: { width: number; height: number },
  draw: (context: OffscreenCanvasRenderingContext2D) => void,
  take: (band: OffscreenCanvas, context: OffscreenCanvasRenderingContext2D, top: number) => void,
): void {
  const canvas = new OffscreenCanvas(width, BAND);

  try {
    const context = canvas.getContext("2d", { willReadFrequently: true })!;

    for (let top = 0; top < height; top += BAND) {
      context.clearRect(0, 0, width, BAND);
      context.save();
      context.translate(0, -top);
      draw(context);
      context.restore();
      take(canvas, context, top);
    }
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
}

/** Signs that mean something in a path on any system must not end up in a file name, or in a ZIP file. */
export const fileName = (name: string): string => name.replaceAll(/[\\/:*?"<>|\p{Cc}]/gu, "_");

/** Original name plus the film, for example "IMG_1234 Portra 400.jpg". */
export function exportName(photo: Photo, filmName: string, format: FileFormat): string {
  const { name } = photo.file;
  const dot = name.lastIndexOf(".");
  const base = fileName(dot > 0 ? name.slice(0, dot) : name);

  return `${base} ${filmName}.${EXTENSION[format]}`;
}

export interface NamedBlob {
  name: string;
  blob: Blob;
}

export function download({ name, blob }: NamedBlob): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Packs finished files into one ZIP, or into several when they get very large. */
export class Batch {
  private readonly parts: ZipWriter[] = [];
  private readonly names = new Set<string>();

  constructor(private readonly limit = ZIP_LIMIT) {}

  /** Returns the name inside the ZIP, which differs when two photos have the same name. */
  async add(name: string, file: Blob): Promise<string> {
    let unique = name;

    // Windows and macOS see "A.jpg" and "a.jpg" as the same file.
    for (let n = 2; this.names.has(unique.toLowerCase()); n++) {
      unique = name.replace(/(\.\w+)$/, ` (${n})$1`);
    }

    let part = this.parts.at(-1);

    if (!part || (part.size > 0 && part.size + file.size > this.limit)) {
      part = new ZipWriter();
      this.parts.push(part);
    }

    await part.add(unique, file);
    this.names.add(unique.toLowerCase());

    return unique;
  }

  finish(): NamedBlob[] {
    const full = this.parts.filter((part) => part.size > 0);

    return full.map((part, i) => ({
      name: full.length === 1 ? "filmlab.zip" : `filmlab-${i + 1}.zip`,
      blob: part.finish(),
    }));
  }
}
