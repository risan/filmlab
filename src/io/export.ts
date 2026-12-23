import type { Engine, Photo } from "../engine/engine";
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

const EXTENSION: Record<FileFormat, string> = { jpeg: "jpg", png: "png", tiff: "tif" };
/** ZIP files stop working at 4 GB, so large batches are split. */
const ZIP_LIMIT = 1_500_000_000;

export async function exportPhoto(
  engine: Engine,
  photo: Photo,
  settings: Settings,
  options: ExportOptions,
  wanted?: () => boolean,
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
      wanted,
    );

    return writer!.finish();
  }

  let canvas: OffscreenCanvas | undefined;
  let context: OffscreenCanvasRenderingContext2D | null | undefined;
  const size = { width: 0, height: 0 };
  let blob: Blob;

  try {
    await engine.renderFull(
      photo,
      settings,
      longSide,
      8,
      (width, height) => {
        Object.assign(size, { width, height });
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
      wanted,
    );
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

/** Original name plus the film, for example "IMG_1234 Portra 400.jpg". */
export function exportName(photo: Photo, filmName: string, format: FileFormat): string {
  const { name } = photo.file;
  const dot = name.lastIndexOf(".");
  // Signs that mean something in a path on any system must not end up in a ZIP file.
  const base = (dot > 0 ? name.slice(0, dot) : name).replaceAll(/[\\/:*?"<>|\p{Cc}]/gu, "_");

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
