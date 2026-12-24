import createLibheif from "libheif-js/libheif-wasm/libheif-bundle.mjs";
import { serve } from "../worker-client";
import { heifColorSpace, p3ToSrgb } from "./heif";

interface HeifPixels {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

interface HeifImage {
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  display(target: HeifPixels, done: (result: HeifPixels | null) => void): void;
  free(): void;
}

interface Libheif {
  HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[]; decoder: unknown };
  heif_context_free(context: unknown): void;
}

let libheif: Libheif | undefined;

serve<{ file: Blob }>(async ({ file }) => {
  libheif ??= createLibheif() as Libheif;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const decoder = new libheif.HeifDecoder();
  let images: HeifImage[] = [];

  try {
    images = decoder.decode(bytes);
    // A file can hold several pictures. The decoder leaves out damaged ones, also when that is the main one.
    const image = images.find((item) => item.is_primary());

    if (!image) {
      throw new Error("No picture found in this file");
    }

    const colorSpace = heifColorSpace(new DataView(bytes.buffer));
    const width = image.get_width();
    const height = image.get_height();
    const pixels = await new Promise<HeifPixels>((resolve, reject) => {
      image.display(
        { data: new Uint8ClampedArray(width * height * 4), width, height },
        (result) => {
          if (result) {
            resolve(result);
          } else {
            reject(new Error("This HEIC file could not be decoded"));
          }
        },
      );
    });
    const picture = new ImageData(pixels.data, width, height, { colorSpace });

    // Firefox does not know the colour space of pixels, and would show the colours of an iPhone too dull.
    if (colorSpace === "display-p3" && picture.colorSpace !== colorSpace) {
      p3ToSrgb(picture.data);
    }

    const bitmap = await createImageBitmap(picture);

    return { result: bitmap, transfer: [bitmap] };
  } finally {
    for (const image of images) {
      image.free();
    }

    if (decoder.decoder) {
      libheif.heif_context_free(decoder.decoder);
    }
  }
});
