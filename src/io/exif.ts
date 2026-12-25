/** Carries date, place and camera over from the original photo to the exported JPEG. */
import { heifExif, text } from "./heif";

interface Entry {
  tag: number;
  type: number;
  count: number;
  data: Uint8Array;
}

export interface CameraInfo {
  /** Byte order of the values, which are copied as they are. */
  little: boolean;
  image: Entry[];
  photo: Entry[];
  place: Entry[];
}

const PHOTO_POINTER = 0x8769;
const PLACE_POINTER = 0x8825;
/** Bytes per value for each TIFF number type. */
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const [SHORT, LONG, UNDEFINED] = [3, 4, 7] as const;
/** No value that is worth keeping is longer than this. */
const VALUE_LIMIT = 2000;

// Everything else is left out on purpose: the old thumbnail, size, rotation and colour space describe the
// original picture, and maker notes are private data in unknown formats.
/** Description, maker, model, date, artist, copyright. */
const IMAGE_TAGS = new Set([0x010e, 0x010f, 0x0110, 0x0132, 0x013b, 0x8298]);
/** Exposure, dates and time zones, lens. */
const PHOTO_TAGS = new Set([
  0x829a, 0x829d, 0x8822, 0x8827, 0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9201, 0x9202, 0x9204,
  0x9205, 0x9207, 0x9208, 0x9209, 0x920a, 0x9290, 0x9291, 0x9292, 0xa405, 0xa432, 0xa433, 0xa434,
]);

function fromJpeg(view: DataView): DataView | undefined {
  let offset = 2;

  while (offset + 4 <= view.byteLength && view.getUint8(offset) === 0xff) {
    const marker = view.getUint8(offset + 1);
    const length = view.getUint16(offset + 2);

    if (marker === 0xda) {
      return undefined;
    }

    if (marker === 0xe1 && length > 8 && text(view, offset + 4, 6) === "Exif\0\0") {
      return new DataView(view.buffer, view.byteOffset + offset + 10, length - 8);
    }

    offset += 2 + length;
  }

  return undefined;
}

/** Some apps write the header that only JPEG needs into PNG and WebP too. */
function withoutHeader(block: DataView): DataView {
  return text(block, 0, 6) === "Exif\0\0"
    ? new DataView(block.buffer, block.byteOffset + 6, block.byteLength - 6)
    : block;
}

/** In PNG, with a checksum of 4 bytes behind each chunk. */
function fromPng(view: DataView): DataView | undefined {
  let offset = 8;

  while (offset + 8 <= view.byteLength) {
    const length = view.getUint32(offset);
    const type = text(view, offset + 4, 4);

    if (type === "eXIf") {
      return withoutHeader(new DataView(view.buffer, view.byteOffset + offset + 8, length));
    }

    if (type === "IEND") {
      return undefined;
    }

    offset += 12 + length;
  }

  return undefined;
}

/** In WebP, where chunks have an even length. */
function fromWebp(view: DataView): DataView | undefined {
  const end = Math.min(view.byteLength, 8 + view.getUint32(4, true));
  let offset = 12;

  while (offset + 8 <= end) {
    const length = view.getUint32(offset + 4, true);

    // What lies behind the picture does not belong to it.
    if (offset + 8 + length > end) {
      return undefined;
    }

    if (text(view, offset, 4) === "EXIF") {
      return withoutHeader(new DataView(view.buffer, view.byteOffset + offset + 8, length));
    }

    offset += 8 + length + (length % 2);
  }

  return undefined;
}

function findBlock(view: DataView): DataView | undefined {
  if (view.getUint16(0) === 0xffd8) {
    return fromJpeg(view);
  }

  if (text(view, 0, 4) === "\x89PNG") {
    return fromPng(view);
  }

  if (text(view, 0, 4) === "RIFF" && text(view, 8, 4) === "WEBP") {
    return fromWebp(view);
  }

  return text(view, 4, 4) === "ftyp" ? heifExif(view) : view;
}

function readDirectory(view: DataView, start: number, little: boolean): Entry[] {
  const count = view.getUint16(start, little);

  return Array.from({ length: count }, (_, i) => {
    const at = start + 2 + i * 12;
    const type = view.getUint16(at + 2, little);
    const values = view.getUint32(at + 4, little);
    const length = values * (TYPE_SIZE[type] ?? 0);
    const from = length <= 4 ? at + 8 : view.getUint32(at + 8, little);
    const readable = length <= VALUE_LIMIT && from + length <= view.byteLength;

    return {
      tag: view.getUint16(at, little),
      type,
      count: values,
      data: new Uint8Array(view.buffer, view.byteOffset + from, readable ? length : 0),
    };
  }).filter((entry) => entry.data.length > 0);
}

function readTiff(view: DataView): CameraInfo | undefined {
  const order = text(view, 0, 2);

  if (order !== "II" && order !== "MM") {
    return undefined;
  }

  const little = order === "II";
  const image = readDirectory(view, view.getUint32(4, little), little);
  const linked = (pointer: number) => {
    const link = image.find((entry) => entry.tag === pointer && entry.type === LONG);

    if (!link) {
      return [];
    }

    const { data } = link;

    return readDirectory(
      view,
      new DataView(data.buffer, data.byteOffset).getUint32(0, little),
      little,
    );
  };
  const info = {
    little,
    image: image.filter((entry) => IMAGE_TAGS.has(entry.tag)),
    // Some RAW files keep these in the first directory.
    photo: [...linked(PHOTO_POINTER), ...image].filter(
      (entry, i, all) =>
        PHOTO_TAGS.has(entry.tag) && all.findIndex((other) => other.tag === entry.tag) === i,
    ),
    place: linked(PLACE_POINTER),
  };

  return info.image.length + info.photo.length + info.place.length > 0 ? info : undefined;
}

/** Reads JPEG, HEIC, AVIF, PNG, WebP and the many RAW formats that are built like TIFF. */
export function readExif(file: ArrayBuffer): CameraInfo | undefined {
  const view = new DataView(file);

  try {
    const block = findBlock(view);

    return block && readTiff(block);
  } catch (error) {
    if (error instanceof RangeError) {
      return undefined;
    }

    throw error;
  }
}

/** When the picture was taken or scanned, then when the file was changed. */
const DATE_TAGS = [0x9003, 0x9004, 0x0132];

/** Whether a text such as 2026-12-24 is a day. One that does not exist, such as 31 April, becomes another one. */
export function isDay(text: string): boolean {
  const time = Date.parse(text);

  return (
    /^\d{4}-\d\d-\d\d$/.test(text) &&
    Number.isFinite(time) &&
    new Date(time).toISOString().startsWith(text)
  );
}

/** The day a photo was taken, such as 2026-12-24. Missing when the file does not say. */
export function dayTaken({ photo, image }: CameraInfo): string | undefined {
  for (const tag of DATE_TAGS) {
    const entry = [...photo, ...image].find((item) => item.tag === tag);
    const [, year, month, day] =
      /^(\d{4}):(\d\d):(\d\d)/.exec(new TextDecoder("latin1").decode(entry?.data)) ?? [];
    const date = `${year}-${month}-${day}`;

    // Cameras without a clock write zeros.
    if (Number(year) > 0 && isDay(date)) {
      return date;
    }
  }

  return undefined;
}

/** Writes directories one after the other, each followed by its longer values. */
function writeTiff(info: CameraInfo, width: number, height: number): Uint8Array<ArrayBuffer> {
  const { little } = info;
  const number = (tag: number, type: 3 | 4, value: number): Entry => {
    const data = new Uint8Array(4);
    const view = new DataView(data.buffer);

    if (type === SHORT) {
      view.setUint16(0, value, little);
    } else {
      view.setUint32(0, value, little);
    }

    return { tag, type, count: 1, data };
  };
  const size = (entries: Entry[]) =>
    entries.reduce(
      (sum, { data }) => sum + 12 + (data.length > 4 ? data.length + (data.length % 2) : 0),
      6,
    );
  const photo = [
    ...info.photo,
    { tag: 0x9000, type: UNDEFINED, count: 4, data: new TextEncoder().encode("0232") },
    number(0xa001, SHORT, 1), // sRGB
    number(0xa002, LONG, width),
    number(0xa003, LONG, height),
  ];
  const image = [
    ...info.image,
    number(0x0112, SHORT, 1), // upright
    number(PHOTO_POINTER, LONG, 0),
    ...(info.place.length > 0 ? [number(PLACE_POINTER, LONG, 0)] : []),
  ];
  const photoStart = 8 + size(image);
  const placeStart = photoStart + size(photo);
  const out = new Uint8Array(placeStart + (info.place.length > 0 ? size(info.place) : 0));
  const view = new DataView(out.buffer);
  const write = (start: number, entries: Entry[]) => {
    const sorted = entries.toSorted((a, b) => a.tag - b.tag);
    let extra = start + 6 + sorted.length * 12;
    view.setUint16(start, sorted.length, little);
    sorted.forEach(({ tag, type, count, data }, i) => {
      const at = start + 2 + i * 12;
      view.setUint16(at, tag, little);
      view.setUint16(at + 2, type, little);
      view.setUint32(at + 4, count, little);

      if (tag === PHOTO_POINTER || tag === PLACE_POINTER) {
        view.setUint32(at + 8, tag === PHOTO_POINTER ? photoStart : placeStart, little);
      } else if (data.length <= 4) {
        out.set(data, at + 8);
      } else {
        view.setUint32(at + 8, extra, little);
        out.set(data, extra);
        extra += data.length + (data.length % 2);
      }
    });
  };
  out.set(new TextEncoder().encode(little ? "II" : "MM"));
  view.setUint16(2, 42, little);
  view.setUint32(4, 8, little);
  write(8, image);
  write(photoStart, photo);

  if (info.place.length > 0) {
    write(placeStart, info.place);
  }

  return out;
}

/** Largest block that fits into one JPEG segment. */
const SEGMENT_LIMIT = 65535 - 8;

export function addExif(jpeg: Blob, info: CameraInfo, width: number, height: number): Blob {
  const exif = writeTiff(info, width, height);

  if (exif.length > SEGMENT_LIMIT) {
    return jpeg;
  }

  const header = new Uint8Array(12);
  const view = new DataView(header.buffer);
  view.setUint16(0, 0xffd8);
  view.setUint16(2, 0xffe1);
  view.setUint16(4, exif.length + 8);
  header.set([0x45, 0x78, 0x69, 0x66], 6);

  return new Blob([header, exif, jpeg.slice(2)], { type: "image/jpeg" });
}
