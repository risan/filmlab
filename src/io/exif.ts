/** Reads the camera information out of a photo, so exported files keep their date, place and camera. */

const ORIENTATION = 0x0112;

function text(view: DataView, offset: number, length: number): string {
  let result = "";

  for (let i = 0; i < length; i++) {
    result += String.fromCharCode(view.getUint8(offset + i));
  }

  return result;
}

function fromJpeg(view: DataView): Uint8Array | undefined {
  let offset = 2;

  while (offset + 4 <= view.byteLength && view.getUint8(offset) === 0xff) {
    const marker = view.getUint8(offset + 1);
    const length = view.getUint16(offset + 2);

    if (marker === 0xda) {
      return undefined;
    }

    if (marker === 0xe1 && length > 8 && text(view, offset + 4, 6) === "Exif\0\0") {
      return new Uint8Array(view.buffer, view.byteOffset + offset + 10, length - 8);
    }

    offset += 2 + length;
  }

  return undefined;
}

interface Box {
  type: string;
  start: number;
  end: number;
}

function* boxes(view: DataView, start: number, end: number): Generator<Box> {
  let offset = start;

  while (offset + 8 <= end) {
    let size = view.getUint32(offset);
    let header = 8;

    if (size === 1) {
      size = Number(view.getBigUint64(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }

    if (size < header) {
      return;
    }

    yield {
      type: text(view, offset + 4, 4),
      start: offset + header,
      end: Math.min(end, offset + size),
    };
    offset += size;
  }
}

function findBox(view: DataView, start: number, end: number, type: string): Box | undefined {
  for (const box of boxes(view, start, end)) {
    if (box.type === type) {
      return box;
    }
  }

  return undefined;
}

function readSized(view: DataView, offset: number, size: number): number {
  if (size === 8) {
    return Number(view.getBigUint64(offset));
  }

  return size === 4 ? view.getUint32(offset) : 0;
}

/** HEIC files list their parts in one box (iinf) and the position of each part in another (iloc). */
function fromHeic(view: DataView): Uint8Array | undefined {
  const meta = findBox(view, 0, view.byteLength, "meta");
  const list = meta && findBox(view, meta.start + 4, meta.end, "iinf");
  const places = meta && findBox(view, meta.start + 4, meta.end, "iloc");

  if (!list || !places) {
    return undefined;
  }

  let wanted: number | undefined;

  for (const box of boxes(view, list.start + (view.getUint8(list.start) === 0 ? 6 : 8), list.end)) {
    const version = view.getUint8(box.start);
    const wide = version === 3;

    if (
      box.type === "infe" &&
      version >= 2 &&
      text(view, box.start + (wide ? 10 : 8), 4) === "Exif"
    ) {
      wanted = wide ? view.getUint32(box.start + 4) : view.getUint16(box.start + 4);
    }
  }

  if (wanted === undefined) {
    return undefined;
  }

  const version = view.getUint8(places.start);
  const sizes = view.getUint16(places.start + 4);
  const [offsetSize, lengthSize, baseSize] = [
    sizes >> 12,
    (sizes >> 8) & 15,
    (sizes >> 4) & 15,
  ] as const;
  const indexSize = version > 0 ? sizes & 15 : 0;
  let at = places.start + 6;
  const count = version < 2 ? view.getUint16(at) : view.getUint32(at);
  at += version < 2 ? 2 : 4;

  for (let i = 0; i < count; i++) {
    const id = version < 2 ? view.getUint16(at) : view.getUint32(at);
    at += (version < 2 ? 2 : 4) + (version > 0 ? 2 : 0) + 2;
    const base = readSized(view, at, baseSize);
    const extents = view.getUint16(at + baseSize);
    at += baseSize + 2;

    if (id === wanted) {
      const start = base + readSized(view, at + indexSize, offsetSize);
      const length = readSized(view, at + indexSize + offsetSize, lengthSize);
      const skip = 4 + view.getUint32(start);

      return new Uint8Array(view.buffer, view.byteOffset + start + skip, length - skip);
    }

    at += extents * (indexSize + offsetSize + lengthSize);
  }

  return undefined;
}

/** The new file is already upright and has a new look, so the old rotation and thumbnail must go. */
function clean(source: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
  const data = new Uint8Array(source);
  const view = new DataView(data.buffer);
  const order = text(view, 0, 2);

  if (order !== "II" && order !== "MM") {
    return undefined;
  }

  const little = order === "II";
  const directory = view.getUint32(4, little);
  const entries = view.getUint16(directory, little);

  for (let i = 0; i < entries; i++) {
    const entry = directory + 2 + i * 12;

    if (view.getUint16(entry, little) === ORIENTATION) {
      view.setUint16(entry + 8, 1, little);
    }
  }

  view.setUint32(directory + 2 + entries * 12, 0, little);

  return data;
}

/** Returns the camera information as a TIFF block, or nothing when it is missing or damaged. */
export function readExif(file: ArrayBuffer): Uint8Array<ArrayBuffer> | undefined {
  const view = new DataView(file);

  try {
    const found =
      view.getUint16(0) === 0xffd8
        ? fromJpeg(view)
        : text(view, 4, 4) === "ftyp"
          ? fromHeic(view)
          : undefined;

    return found && clean(found);
  } catch (error) {
    if (error instanceof RangeError) {
      return undefined;
    }

    throw error;
  }
}

/** Largest block that fits into one JPEG segment. */
const SEGMENT_LIMIT = 65535 - 8;

export function addExif(jpeg: Blob, exif: Uint8Array<ArrayBuffer>): Blob {
  if (exif.length > SEGMENT_LIMIT) {
    return jpeg;
  }

  const header = new Uint8Array(12);
  const view = new DataView(header.buffer);
  view.setUint16(0, 0xffd8);
  view.setUint16(2, 0xffe1);
  view.setUint16(4, exif.length + 8);
  header.set([0x45, 0x78, 0x69, 0x66, 0, 0], 6);

  return new Blob([header, exif, jpeg.slice(2)], { type: "image/jpeg" });
}
