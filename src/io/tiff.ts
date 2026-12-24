/** Writes an uncompressed 16-bit RGB TIFF. Photo editors read it, and nothing is lost to compression. */
export class TiffWriter {
  private readonly pixels: Uint16Array<ArrayBuffer>;

  constructor(
    private readonly width: number,
    private readonly height: number,
  ) {
    this.pixels = new Uint16Array(width * height * 3);
  }

  /** Takes RGBA values from 0 to 1. */
  write(values: Float32Array, area: { x: number; y: number; width: number; height: number }): void {
    for (let y = 0; y < area.height; y++) {
      let to = ((area.y + y) * this.width + area.x) * 3;
      let from = y * area.width * 4;

      for (let x = 0; x < area.width; x++, from += 4) {
        for (let k = 0; k < 3; k++) {
          this.pixels[to++] = Math.round(Math.min(1, Math.max(0, values[from + k]!)) * 65535);
        }
      }
    }
  }

  /** Puts rows of a drawing, which can be transparent, over what is there. It is as wide as the picture. */
  cover({ data }: ImageData, top: number): void {
    let to = top * this.width * 3;

    for (let from = 0; from < data.length; from += 4, to += 3) {
      const share = data[from + 3]! / 255;

      if (share > 0) {
        for (let k = 0; k < 3; k++) {
          const below = this.pixels[to + k]!;
          this.pixels[to + k] = Math.round(below + (data[from + k]! * 257 - below) * share);
        }
      }
    }
  }

  finish(): Blob {
    const entries: [tag: number, type: 3 | 4 | 5, count: number, value: number][] = [
      [256, 4, 1, this.width],
      [257, 4, 1, this.height],
      [258, 3, 3, 0], // bits per sample, filled in below
      [259, 3, 1, 1], // no compression
      [262, 3, 1, 2], // RGB
      [273, 4, 1, 0], // where the pixels start, filled in below
      [274, 3, 1, 1], // upright
      [277, 3, 1, 3], // samples per pixel
      [278, 4, 1, this.height],
      [279, 4, 1, this.pixels.byteLength],
    ];
    const extra = 8 + 2 + entries.length * 12 + 4;
    const start = extra + 6 + 2;
    const header = new DataView(new ArrayBuffer(start));
    header.setUint16(0, 0x4949);
    header.setUint16(2, 42, true);
    header.setUint32(4, 8, true);
    header.setUint16(8, entries.length, true);
    entries.forEach(([tag, type, count, value], i) => {
      const at = 10 + i * 12;
      header.setUint16(at, tag, true);
      header.setUint16(at + 2, type, true);
      header.setUint32(at + 4, count, true);
      header.setUint32(at + 8, tag === 258 ? extra : tag === 273 ? start : value, true);
    });

    for (let k = 0; k < 3; k++) {
      header.setUint16(extra + k * 2, 16, true);
    }

    return new Blob([header.buffer, this.pixels], { type: "image/tiff" });
  }
}
