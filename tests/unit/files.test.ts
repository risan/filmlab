import { sourceLink } from "../../vite.config";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { addExif, dayTaken, readExif, type CameraInfo } from "../../src/io/exif";
import { Batch, exportName } from "../../src/io/export";
import { heifColorSpace, p3ToSrgb, UNSUPPORTED_COLORS } from "../../src/io/heif";
import { ZipWriter } from "../../src/io/zip";

function readFixture(name: string): ArrayBuffer {
  const file = readFileSync(`tests/fixtures/${name}`);

  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
}

const JPEG = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])]);

/** Writes the information into an empty JPEG and reads the result back as numbers and text. */
async function rewritten(info: CameraInfo, width: number, height: number) {
  const file = await addExif(JPEG, info, width, height).arrayBuffer();
  const view = new DataView(file, 12);
  const little = view.getUint16(0) === 0x4949;
  const values = new Map<number, number>();
  const read = (start: number) => {
    for (let i = 0; i < view.getUint16(start, little); i++) {
      const entry = start + 2 + i * 12;
      const long = view.getUint16(entry + 2, little) === 4;
      const value = long ? view.getUint32(entry + 8, little) : view.getUint16(entry + 8, little);
      values.set(view.getUint16(entry, little), value);
    }
  };
  read(view.getUint32(4, little));
  read(values.get(0x8769)!);

  return { file, values, text: Buffer.from(file).toString("latin1") };
}

describe("camera information", () => {
  for (const name of ["rotated.jpg", "photo.heic", "photo.dng"]) {
    it(`goes from ${name} into an exported JPEG with the new size, upright`, async () => {
      const info = readExif(readFixture(name))!;
      const { file, values, text } = await rewritten(info, 640, 480);
      expect(text).toContain("Test Phone");
      expect(values.get(0x0112)).toBe(1);
      expect(values.get(0xa001)).toBe(1);
      expect([values.get(0xa002), values.get(0xa003)]).toEqual([640, 480]);
      expect([...new Uint8Array(file).slice(-2)]).toEqual([0xff, 0xd9]);
      expect(readExif(file)!.image.find((entry) => entry.tag === 0x0110)!.data).toEqual(
        info.image.find((entry) => entry.tag === 0x0110)!.data,
      );
    });
  }

  it("keeps the date and the place, and drops the old thumbnail and maker notes", async () => {
    const block = new DataView(new ArrayBuffer(400));
    const put = (at: number, value: string) =>
      new Uint8Array(block.buffer).set(new TextEncoder().encode(value), at);
    const directory = (at: number, entries: [number, number, number, number][], next = 0) => {
      block.setUint16(at, entries.length);
      entries.forEach(([tag, type, count, value], i) => {
        block.setUint16(at + 2 + i * 12, tag);
        block.setUint16(at + 4 + i * 12, type);
        block.setUint32(at + 6 + i * 12, count);
        block.setUint32(at + 10 + i * 12, value);
      });
      block.setUint32(at + 2 + entries.length * 12, next);
    };
    put(0, "MM\0*");
    block.setUint32(4, 8);
    const [long, ascii, other] = [4, 2, 7];
    directory(
      8,
      [
        [0x8769, long, 1, 60],
        [0x8825, long, 1, 120],
      ],
      160,
    );
    directory(60, [
      [0x9003, ascii, 20, 200],
      [0x927c, other, 9, 230],
    ]);
    directory(120, [[0x001d, ascii, 11, 250]]);
    directory(160, [
      [0x0201, long, 1, 280],
      [0x0202, long, 1, 9],
    ]);
    put(200, "2026:01:02 03:04:05");
    put(230, "makernote");
    put(250, "2026:01:02");
    put(280, "thumbnail");
    const header = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 1, 152, 0x45, 0x78, 0x69, 0x66, 0, 0]);
    const photo = await new Blob([header, block.buffer]).arrayBuffer();
    const { text } = await rewritten(readExif(photo)!, 10, 10);
    expect(text).toContain("2026:01:02 03:04:05");
    expect(text).toMatch(/2026:01:02\0/);
    expect(text).not.toContain("thumbnail");
    expect(text).not.toContain("makernote");
  });

  /** Camera information with a day, a later change and a place, as it is inside a PNG or WebP file. */
  const block = async () => {
    const bytes = (value: string) => new TextEncoder().encode(value);
    const info: CameraInfo = {
      little: false,
      image: [{ tag: 0x0132, type: 2, count: 20, data: bytes("2026:05:06 07:08:09\0") }],
      photo: [{ tag: 0x9003, type: 2, count: 20, data: bytes("2025:03:04 05:06:07\0") }],
      place: [{ tag: 1, type: 2, count: 2, data: bytes("N\0") }],
    };
    const photo = Buffer.from(await addExif(JPEG, info, 10, 10).arrayBuffer());

    // Between the header and the end of the empty JPEG.
    return photo.subarray(12, -2);
  };
  const fileOf = (...parts: (Buffer | string)[]) => {
    const file = Buffer.concat(
      parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : part)),
    );

    return new Uint8Array(file).buffer;
  };
  const number = (value: number, little = false) => {
    const bytes = Buffer.alloc(4);

    return little ? (bytes.writeUInt32LE(value), bytes) : (bytes.writeUInt32BE(value), bytes);
  };
  const png = (...chunks: [string, Buffer][]) =>
    fileOf(
      "\x89PNG\r\n\x1a\n",
      ...chunks.flatMap(([type, data]) => [
        number(data.length),
        type,
        data,
        number(crc32(Buffer.concat([Buffer.from(type), data]))),
      ]),
    );
  const webp = (...chunks: [string, Buffer][]) => {
    const body = chunks.flatMap(([type, data]) => [
      type,
      number(data.length, true),
      data,
      Buffer.alloc(data.length % 2),
    ]);

    const size = body.reduce((sum, part) => sum + part.length, 4);

    return fileOf("RIFF", number(size, true), "WEBP", ...body);
  };
  const header = Buffer.from("Exif\0\0");
  const odd = Buffer.alloc(13);

  const end = Buffer.alloc(0);

  it.each([
    ["PNG", (exif: Buffer) => png(["IHDR", odd], ["IDAT", odd], ["eXIf", exif], ["IEND", end])],
    ["WebP", (exif: Buffer) => webp(["VP8X", odd], ["VP8 ", odd], ["EXIF", exif])],
  ])("is found in %s, also behind a header that does not belong there", async (_, make) => {
    const exif = await block();

    for (const file of [make(exif), make(Buffer.concat([header, exif]))]) {
      const info = readExif(file)!;
      expect(dayTaken(info)).toBe("2025-03-04");
      expect(info.place).toHaveLength(1);

      for (let length = 0; length < file.byteLength; length++) {
        expect(() => readExif(file.slice(0, length))).not.toThrow();
      }
    }
  });

  it("is not taken from behind the end of a PNG or WebP", async () => {
    const exif = await block();
    const whole = webp(["VP8 ", odd], ["EXIF", exif]);
    const picture = webp(["VP8 ", odd]);
    new Uint8Array(whole).set(new Uint8Array(picture, 0, 8));
    expect(readExif(whole)).toBeUndefined();
    // The picture ends right after the name and length of the block.
    const cut = webp(["VP8 ", odd], ["EXIF", exif]);
    new DataView(cut).setUint32(4, picture.byteLength, true);
    expect(readExif(cut)).toBeUndefined();
    expect(readExif(png(["IHDR", odd], ["IEND", end], ["eXIf", exif]))).toBeUndefined();
  });

  it("is never taken from another picture in the same file", () => {
    expect(Buffer.from(readFixture("neighbour.heic")).toString("latin1")).toContain("Test Phone");
    expect(readExif(readFixture("neighbour.heic"))).toBeUndefined();
  });

  it("is skipped when a file has none or is damaged", () => {
    expect(readExif(readFixture("photo.webp"))).toBeUndefined();
    expect(readExif(readFixture("collection.heic"))).toBeUndefined();
    expect(readExif(new ArrayBuffer(3))).toBeUndefined();

    for (const name of ["rotated.jpg", "photo.heic", "photo.dng"]) {
      const file = readFixture(name);

      for (let length = 0; length < 2000; length += 13) {
        expect(() => readExif(file.slice(0, length))).not.toThrow();
      }
    }
  });
});

describe("HEIC colours", () => {
  it("come from the main picture", () => {
    const color = (name: string) => heifColorSpace(new DataView(readFixture(name)));
    expect(color("collection.heic")).toBe("display-p3");
    expect(color("photo.heic")).toBe("srgb");
  });

  const box = (type: string, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8);
    head.write(type, 4, "latin1");

    return Buffer.concat([head, body]);
  };
  const file = (...colors: Buffer[]) => {
    const picture = 7;
    const links = colors.map((_, i) => i + 2);
    const { buffer, byteOffset, byteLength } = box(
      "meta",
      Buffer.alloc(4),
      box("pitm", Buffer.from([0, 0, 0, 0, 0, picture])),
      box(
        "iprp",
        box("ipco", box("ispe"), ...colors.map((color) => box("colr", color))),
        box("ipma", Buffer.from([0, 0, 0, 0, 0, 0, 0, 1, 0, picture, links.length, ...links])),
      ),
    );

    return new DataView(buffer, byteOffset, byteLength);
  };
  const numbers = (primaries: number, curve: number) =>
    Buffer.concat([Buffer.from("nclx"), Buffer.from([0, primaries, 0, curve, 0, 6, 128])]);
  const fixed = (values: number[]) => {
    const data = Buffer.alloc(values.length * 4);
    values.forEach((value, i) => data.writeInt32BE(Math.round(value * 65536), i * 4));

    return data;
  };
  /** A colour profile. One gamma value stands for all three curves, and without points it is a gray one. */
  const profile = (points: number[], ...gammas: number[]) => {
    const curves = points.length === 0 ? ["kTRC"] : ["rTRC", "gTRC", "bTRC"];
    const tags = [
      ...(points.length === 0 ? [] : ["rXYZ", "gXYZ", "bXYZ"]).map((name, i) => ({
        name,
        data: Buffer.concat([Buffer.from("XYZ \0\0\0\0"), fixed(points.slice(i * 3, i * 3 + 3))]),
      })),
      ...curves.map((name, i) => ({
        name,
        data: Buffer.concat([
          Buffer.from("para\0\0\0\0\0\0\0\0"),
          fixed([gammas[i] ?? gammas[0]!]),
        ]),
      })),
    ];
    const head = Buffer.alloc(132 + tags.length * 12);
    head.write(points.length === 0 ? "GRAY" : "RGB ", 16, "latin1");
    head.writeUInt32BE(tags.length, 128);
    let at = head.length;
    tags.forEach(({ name, data }, i) => {
      head.write(name, 132 + i * 12, "latin1");
      head.writeUInt32BE(at, 136 + i * 12);
      at += data.length;
    });

    return Buffer.concat([Buffer.from("prof"), head, ...tags.map((tag) => tag.data)]);
  };
  const P3 = [0.5151, 0.2412, -0.0011, 0.292, 0.6922, 0.0419, 0.1571, 0.0666, 0.7841];
  const SRGB = [0.4361, 0.2225, 0.0139, 0.3851, 0.7169, 0.0971, 0.1431, 0.0606, 0.7141];
  const ADOBE = [0.6097, 0.3111, 0.0195, 0.2053, 0.6257, 0.0609, 0.1492, 0.0632, 0.7446];

  it("are known for the two colour spaces that a canvas has", () => {
    expect(heifColorSpace(file())).toBe("srgb");
    expect(heifColorSpace(file(numbers(1, 13)))).toBe("srgb");
    expect(heifColorSpace(file(numbers(2, 2)))).toBe("srgb");
    expect(heifColorSpace(file(numbers(12, 13)))).toBe("display-p3");
    expect(heifColorSpace(file(profile(SRGB, 2.2)))).toBe("srgb");
    expect(heifColorSpace(file(profile(P3, 2.2)))).toBe("display-p3");
    expect(heifColorSpace(file(profile([], 2.2)))).toBe("srgb");
    // The BT.709 curve, which browsers show like sRGB.
    expect(heifColorSpace(file(numbers(1, 1)))).toBe("srgb");
    // The profile is the more exact one of the two.
    expect(heifColorSpace(file(numbers(1, 13), profile(P3, 2.2)))).toBe("display-p3");
  });

  it("are refused when they would come out wrong", () => {
    for (const colors of [
      [numbers(12, 16)],
      [numbers(12, 18)],
      [numbers(9, 14)],
      [numbers(11, 13)],
      [profile(ADOBE, 2.2)],
      [profile(P3, 1)],
      [profile(P3, 2.2, 2.2, 1)],
      [profile([], 1)],
      [profile(P3, 2.2), numbers(9, 16)],
    ]) {
      expect(() => heifColorSpace(file(...colors))).toThrow(UNSUPPORTED_COLORS);
    }

    expect(() => heifColorSpace(new DataView(readFixture("hdr.heic")))).toThrow(UNSUPPORTED_COLORS);
  });

  it("writes Display P3 as sRGB for browsers that need it", () => {
    // The numbers that a canvas of Chromium gives. Grays stay, and too strong a green moves to the edge.
    const pixels = [200, 60, 50, 255, 128, 128, 128, 7, 0, 255, 0, 255, 255, 255, 255, 255];
    const changed = Uint8ClampedArray.from(pixels);
    p3ToSrgb(changed);
    expect([...changed]).toEqual([
      217, 42, 39, 255, 128, 128, 128, 7, 0, 255, 0, 255, 255, 255, 255, 255,
    ]);
  });
});

describe("saving a batch", () => {
  const photo = (name: string) => ({ id: "", seed: 1, file: new File([], name) });

  it("uses names that are safe on every system", () => {
    expect(exportName(photo("IMG_1.HEIC"), "Portra 400", "jpeg")).toBe("IMG_1 Portra 400.jpg");
    expect(exportName(photo("..\\..\\a/b:c\u0007.jpg"), "C200", "tiff")).toBe(
      ".._.._a_b_c_ C200.tif",
    );
  });

  it("splits large batches and keeps every name apart", async () => {
    const batch = new Batch(260);
    const names = [];

    for (const name of ["a.jpg", "A.jpg", "a.jpg", "b.jpg"]) {
      names.push(await batch.add(name, new Blob(["x".repeat(100)])));
    }

    expect(names).toEqual(["a.jpg", "A (2).jpg", "a (3).jpg", "b.jpg"]);
    const parts = batch.finish();
    expect(parts.map((part) => part.name)).toEqual(["filmlab-1.zip", "filmlab-2.zip"]);
    const contents = await Promise.all(parts.map(async ({ blob }) => blob.text()));
    expect(contents[0]).toContain("A (2).jpg");
    expect(contents[1]).toContain("b.jpg");
    expect(new Batch().finish()).toEqual([]);
  });
});

describe("ZIP files", () => {
  it("contain every file with the right name and checksum", async () => {
    const files = [
      ["Straße 1.jpg", "first file"],
      ["b.txt", "second"],
    ] as const;
    const writer = new ZipWriter();

    for (const [name, text] of files) {
      await writer.add(name, new Blob([text]), new Date(2026, 0, 2, 3, 4, 6));
    }

    const zip = Buffer.from(await writer.finish().arrayBuffer());
    const end = zip.length - 22;
    expect(zip.readUInt32LE(end)).toBe(0x06054b50);
    expect(zip.readUInt16LE(end + 10)).toBe(2);
    let entry = zip.readUInt32LE(end + 16);

    for (const [name, text] of files) {
      const length = zip.readUInt16LE(entry + 28);
      expect(zip.readUInt32LE(entry)).toBe(0x02014b50);
      expect(zip.readUInt32LE(entry + 16)).toBe(crc32(text));
      expect(zip.toString("utf8", entry + 46, entry + 46 + length)).toBe(name);
      const local = zip.readUInt32LE(entry + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26);
      expect(zip.toString("utf8", start, start + zip.readUInt32LE(local + 22))).toBe(text);
      entry += 46 + length;
    }

    expect(entry).toBe(end);
  });
});

it("a changed copy links to its own source code, also without the app", () => {
  const html = readFileSync("index.html", "utf8");
  const change = sourceLink("https://example.com/fork").transformIndexHtml as (
    html: string,
  ) => string;
  expect(html).toContain("https://github.com/risan/filmlab");
  expect(change(html)).toContain('href="https://example.com/fork"');
  expect(change(html)).not.toContain("github.com/risan");
});
