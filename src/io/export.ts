import type { Engine, Photo } from "../engine/engine";
import type { Settings } from "../engine/settings";
import { isRaw } from "./decode";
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
}

const EXTENSION: Record<FileFormat, string> = { jpeg: "jpg", png: "png", tiff: "tif" };
/** ZIP files stop working at 4 GB, so large batches are split. */
const ZIP_LIMIT = 1_500_000_000;

export async function exportPhoto(
  engine: Engine,
  photo: Photo,
  settings: Settings,
  options: ExportOptions,
): Promise<Blob> {
  const longSide = options.longSide || Infinity;

  if (options.format === "tiff") {
    let writer: TiffWriter | undefined;
    await engine.renderFull(
      photo,
      settings,
      longSide,
      16,
      (width, height) => {
        writer = new TiffWriter(width, height);
      },
      (pixels, area) => writer!.write(pixels as Float32Array, area),
    );

    return writer!.finish();
  }

  let canvas: OffscreenCanvas | undefined;
  let context: OffscreenCanvasRenderingContext2D | null | undefined;
  await engine.renderFull(
    photo,
    settings,
    longSide,
    8,
    (width, height) => {
      canvas = new OffscreenCanvas(width, height);
      // Frequent reading keeps the picture in normal memory, where the encoder needs it.
      context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });

      if (!context) {
        throw new Error("This photo is too large for your browser. Choose a smaller size.");
      }
    },
    (pixels, area) => {
      context!.putImageData(
        new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, area.width, area.height),
        area.x,
        area.y,
      );
    },
  );
  const blob = await canvas!.convertToBlob({
    type: `image/${options.format}`,
    quality: options.quality / 100,
  });
  // Gives the memory back right away instead of at the next cleanup.
  canvas!.width = 1;
  canvas!.height = 1;

  if (options.format === "jpeg" && !isRaw(photo.file)) {
    const exif = readExif(await photo.file.arrayBuffer());

    if (exif) {
      return addExif(blob, exif);
    }
  }

  return blob;
}

/** Original name plus the film, for example "IMG_1234 Portra 400.jpg". */
export function exportName(photo: Photo, filmName: string, format: FileFormat): string {
  const { name } = photo.file;
  const dot = name.lastIndexOf(".");

  return `${dot > 0 ? name.slice(0, dot) : name} ${filmName}.${EXTENSION[format]}`;
}

export function download(blob: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Collects finished files and saves them as one ZIP, or as several when they get very large. */
export class BatchSaver {
  private zip = new ZipWriter();
  private readonly names = new Set<string>();
  private part = 1;

  async add(name: string, file: Blob): Promise<void> {
    if (this.zip.size > 0 && this.zip.size + file.size > ZIP_LIMIT) {
      this.save();
    }

    let unique = name;

    for (let n = 2; this.names.has(unique); n++) {
      unique = name.replace(/(\.\w+)$/, ` (${n})$1`);
    }

    this.names.add(unique);
    await this.zip.add(unique, file);
  }

  save(): void {
    if (this.zip.size > 0) {
      download(this.zip.finish(), this.part === 1 ? "filmsim.zip" : `filmsim-${this.part}.zip`);
      this.zip = new ZipWriter();
      this.part += 1;
    }
  }
}
