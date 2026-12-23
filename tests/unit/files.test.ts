import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { addExif, readExif } from "../../src/io/exif";
import { ZipWriter } from "../../src/io/zip";

function readFixture(name: string): ArrayBuffer {
  const file = readFileSync(`tests/fixtures/${name}`);

  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
}

function orientation(exif: Uint8Array): number | undefined {
  const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  const little = view.getUint16(0) === 0x4949;
  const start = view.getUint32(4, little);

  for (let i = 0; i < view.getUint16(start, little); i++) {
    const entry = start + 2 + i * 12;

    if (view.getUint16(entry, little) === 0x0112) {
      return view.getUint16(entry + 8, little);
    }
  }

  return undefined;
}

describe("camera information", () => {
  for (const name of ["rotated.jpg", "photo.heic"]) {
    it(`is read from ${name} and marked as upright`, () => {
      const exif = readExif(readFixture(name))!;
      const text = Buffer.from(exif).toString("latin1");
      expect(text).toContain("Test Phone");
      expect(text).toContain("2026:01:02 03:04:05");
      expect(orientation(exif)).toBe(1);
    });
  }

  it("survives being written into a new JPEG", async () => {
    const exif = readExif(readFixture("rotated.jpg"))!;
    const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])]);
    const result = await addExif(jpeg, exif).arrayBuffer();
    expect(readExif(result)).toEqual(exif);
    expect([...new Uint8Array(result).slice(-2)]).toEqual([0xff, 0xd9]);
  });

  it("is skipped when a file has none or is damaged", () => {
    expect(readExif(readFixture("photo.dng"))).toBeUndefined();
    expect(readExif(new ArrayBuffer(3))).toBeUndefined();
    const cut = readFixture("rotated.jpg").slice(0, 60);
    expect(readExif(cut)).toBeUndefined();
    const heic = readFixture("photo.heic");
    expect(() => readExif(heic.slice(0, 300))).not.toThrow();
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
