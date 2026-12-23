import createLibheif from "libheif-js/libheif-wasm/libheif-bundle.mjs";
import { serve } from "../worker-client";

interface HeifPixels {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

interface HeifImage {
  get_width(): number;
  get_height(): number;
  display(target: HeifPixels, done: (result: HeifPixels | null) => void): void;
  free(): void;
}

interface Libheif {
  HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[]; decoder: unknown };
  heif_context_free(context: unknown): void;
}

let libheif: Libheif | undefined;

/** iPhones save in Display P3 and say so in a colour profile or in a short colour code. */
function isDisplayP3(bytes: Uint8Array): boolean {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200_000));

  return (
    head.includes("Display P3") ||
    head.includes("\0D\0i\0s\0p\0l\0a\0y\0 \0P\x003") ||
    head.includes("colrnclx\0\x0c")
  );
}

serve<{ file: Blob }>(async ({ file }) => {
  libheif ??= createLibheif() as Libheif;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const decoder = new libheif.HeifDecoder();
  let images: HeifImage[] = [];

  try {
    images = decoder.decode(bytes);
    const image = images[0];

    if (!image) {
      throw new Error("No picture found in this file");
    }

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
    const colorSpace = isDisplayP3(bytes) ? "display-p3" : "srgb";
    const bitmap = await createImageBitmap(
      new ImageData(pixels.data, width, height, { colorSpace }),
    );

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
