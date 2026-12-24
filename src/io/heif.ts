import { decodeSrgb, encodeSrgb, multiply, RGB_TO_XYZ, XYZ_TO_SRGB } from "../engine/color";

/** Reads the parts of a HEIC container that the decoder does not hand out: colours and camera information. */

export function text(view: DataView, offset: number, length: number): string {
  let result = "";

  for (let i = 0; i < length; i++) {
    result += String.fromCharCode(view.getUint8(offset + i));
  }

  return result;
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

function findBox(view: DataView, parent: Box, skip: number, type: string): Box | undefined {
  for (const box of boxes(view, parent.start + skip, parent.end)) {
    if (box.type === type) {
      return box;
    }
  }

  return undefined;
}

/** Reads numbers one after the other. */
class Cursor {
  constructor(
    private readonly view: DataView,
    public at: number,
  ) {}

  read(size: number): number {
    const { view, at } = this;
    this.at += size;

    switch (size) {
      case 0:
        return 0;
      case 1:
        return view.getUint8(at);
      case 2:
        return view.getUint16(at);
      case 4:
        return view.getUint32(at);
      default:
        return Number(view.getBigUint64(at));
    }
  }
}

/** The "meta" box, and the number of the picture that viewers should show. */
function openFile(view: DataView): { meta: Box; primary: number } | undefined {
  const meta = findBox(view, { type: "", start: 0, end: view.byteLength }, 0, "meta");
  const main = meta && findBox(view, meta, 4, "pitm");

  if (!meta || !main) {
    return undefined;
  }

  const wide = view.getUint8(main.start) > 0;

  return {
    meta,
    primary: wide ? view.getUint32(main.start + 4) : view.getUint16(main.start + 4),
  };
}

function exifItems(view: DataView, meta: Box): number[] {
  const list = findBox(view, meta, 4, "iinf");
  const found: number[] = [];

  if (!list) {
    return found;
  }

  for (const box of boxes(view, list.start + (view.getUint8(list.start) === 0 ? 6 : 8), list.end)) {
    const version = view.getUint8(box.start);
    const wide = version === 3;

    if (
      box.type === "infe" &&
      version >= 2 &&
      text(view, box.start + (wide ? 10 : 8), 4) === "Exif"
    ) {
      found.push(wide ? view.getUint32(box.start + 4) : view.getUint16(box.start + 4));
    }
  }

  return found;
}

/** Items that describe the given picture. */
function describing(view: DataView, meta: Box, picture: number): Set<number> {
  const references = findBox(view, meta, 4, "iref");
  const found = new Set<number>();

  if (!references) {
    return found;
  }

  const size = view.getUint8(references.start) === 0 ? 2 : 4;

  for (const box of boxes(view, references.start + 4, references.end)) {
    const cursor = new Cursor(view, box.start);
    const from = cursor.read(size);
    const count = cursor.read(2);

    for (let i = 0; i < count; i++) {
      if (cursor.read(size) === picture && box.type === "cdsc") {
        found.add(from);
      }
    }
  }

  return found;
}

function place(
  view: DataView,
  meta: Box,
  item: number,
): { start: number; length: number } | undefined {
  const places = findBox(view, meta, 4, "iloc");

  if (!places) {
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
  const idSize = version < 2 ? 2 : 4;
  const cursor = new Cursor(view, places.start + 6);
  const count = cursor.read(idSize);

  for (let i = 0; i < count; i++) {
    const id = cursor.read(idSize);
    cursor.at += (version > 0 ? 2 : 0) + 2;
    const base = cursor.read(baseSize);
    const extents = cursor.read(2);

    if (id === item) {
      cursor.at += indexSize;

      return { start: base + cursor.read(offsetSize), length: cursor.read(lengthSize) };
    }

    cursor.at += extents * (indexSize + offsetSize + lengthSize);
  }

  return undefined;
}

/** Camera information of the main picture, as a TIFF block. What belongs to other pictures is left alone. */
export function heifExif(view: DataView): DataView | undefined {
  const file = openFile(view);

  if (!file) {
    return undefined;
  }

  const own = describing(view, file.meta, file.primary);
  const item = exifItems(view, file.meta).find((id) => own.has(id));
  const found = item === undefined ? undefined : place(view, file.meta, item);

  if (!found) {
    return undefined;
  }

  const skip = 4 + view.getUint32(found.start);

  return new DataView(view.buffer, view.byteOffset + found.start + skip, found.length - skip);
}

/** Boxes with the properties of one picture: its size, rotation, colours and so on. */
function properties(view: DataView, meta: Box, picture: number): Box[] {
  const holder = findBox(view, meta, 4, "iprp");
  const store = holder && findBox(view, holder, 0, "ipco");

  if (!store) {
    return [];
  }

  const all = [...boxes(view, store.start, store.end)];
  const found: Box[] = [];

  for (const links of boxes(view, holder.start, holder.end)) {
    if (links.type !== "ipma") {
      continue;
    }

    const idSize = view.getUint8(links.start) === 0 ? 2 : 4;
    const wide = (view.getUint8(links.start + 3) & 1) === 1;
    const cursor = new Cursor(view, links.start + 4);
    const count = cursor.read(4);

    for (let i = 0; i < count; i++) {
      const id = cursor.read(idSize);
      const linked = cursor.read(1);

      for (let k = 0; k < linked; k++) {
        const index = wide ? cursor.read(2) & 0x7fff : cursor.read(1) & 0x7f;
        const box = all[index - 1];

        if (id === picture && box) {
          found.push(box);
        }
      }
    }
  }

  return found;
}

/** The message of the error for photos whose colours cannot be shown right. */
export const UNSUPPORTED_COLORS = "unsupported colours";

/** Positions of red, green and blue in colour profiles, which are always given for the same white (D50). */
const PRIMARIES: Record<PredefinedColorSpace, number[]> = {
  srgb: [0.4361, 0.2225, 0.0139, 0.3851, 0.7169, 0.0971, 0.1431, 0.0606, 0.7141],
  "display-p3": [0.5151, 0.2412, -0.0011, 0.292, 0.6922, 0.0419, 0.1571, 0.0666, 0.7841],
};
/** Numbers from the video standard H.273. 2 means "not specified", which stands for sRGB. */
const NCLX_PRIMARIES: Record<number, PredefinedColorSpace> = {
  1: "srgb",
  2: "srgb",
  12: "display-p3",
};
/**
 * The curves of BT.709, BT.601, sRGB and BT.2020. Chromium, Safari and Firefox show all of them exactly like
 * sRGB in the formats they read themselves, so photos look the same here.
 */
const NCLX_CURVES = [1, 2, 6, 13, 14, 15];

/** Light that a profile gives for half of the largest value, from 0 to 1. */
function middleOfCurve(view: DataView, start: number): number | undefined {
  const type = text(view, start, 4);
  const fixed = (index: number) => view.getInt32(start + 12 + index * 4) / 65536;

  if (type === "para") {
    const kind = view.getUint16(start + 8);
    const gamma = fixed(0);

    // The straight part near black does not reach the middle, so only the power matters.
    return kind === 0 ? 0.5 ** gamma : (fixed(1) * 0.5 + fixed(2)) ** gamma;
  }

  if (type === "curv") {
    const count = view.getUint32(start + 8);

    if (count === 0) {
      return 0.5;
    }

    return count === 1
      ? 0.5 ** (view.getUint16(start + 12) / 256)
      : view.getUint16(start + 12 + Math.floor(count / 2) * 2) / 65535;
  }

  return undefined;
}

/** Colour space of a profile, or undefined when it is none of the two that a canvas can hold. */
function profileSpace(view: DataView, start: number): PredefinedColorSpace | undefined {
  const tags = new Map<string, number>();
  const count = view.getUint32(start + 128);

  for (let i = 0; i < count; i++) {
    const entry = start + 132 + i * 12;
    tags.set(text(view, entry, 4), start + view.getUint32(entry + 4));
  }

  const points = ["rXYZ", "gXYZ", "bXYZ"].map((name) => tags.get(name));
  const gray = text(view, start + 16, 4) === "GRAY";
  const curves = (gray ? ["kTRC"] : ["rTRC", "gTRC", "bTRC"]).map((name) => tags.get(name));
  // The sRGB curve gives 0.214. Anything far away is another kind of curve, for example for HDR.
  const usual = curves.every((at) => {
    const middle = at === undefined ? undefined : middleOfCurve(view, at);

    return middle !== undefined && Math.abs(middle - 0.214) < 0.03;
  });

  if (!usual || (!gray && points.includes(undefined))) {
    return undefined;
  }

  if (gray) {
    return "srgb";
  }

  const measured = points.flatMap((at) =>
    [8, 12, 16].map((offset) => view.getInt32(at! + offset) / 65536),
  );

  return (["srgb", "display-p3"] as const).find((space) =>
    PRIMARIES[space].every((value, i) => Math.abs(value - measured[i]!) < 0.02),
  );
}

/**
 * Colour space of the main picture. The decoder returns the numbers of the file as they are, so photos in
 * any other colour space, above all HDR, would get wrong colours. They are refused.
 */
export function heifColorSpace(view: DataView): PredefinedColorSpace {
  const file = openFile(view);
  const colors = file
    ? properties(view, file.meta, file.primary).filter((box) => box.type === "colr")
    : [];
  const kind = (box: Box) => text(view, box.start, 4);
  const profile = colors.find((box) => kind(box) !== "nclx");
  const numbers = colors.find((box) => kind(box) === "nclx");
  const plain = !numbers || NCLX_CURVES.includes(view.getUint16(numbers.start + 6));
  let space: PredefinedColorSpace | undefined = "srgb";

  // A profile is more exact than the numbers, but it often does not mention HDR.
  if (!plain) {
    space = undefined;
  } else if (profile) {
    space = profileSpace(view, profile.start + 4);
  } else if (numbers) {
    space = NCLX_PRIMARIES[view.getUint16(numbers.start + 4)];
  }

  if (!space) {
    throw new Error(UNSUPPORTED_COLORS);
  }

  return space;
}

const LIGHT_STEPS = 16384;

/** Writes Display P3 pixels as sRGB. Stronger colours than sRGB can hold move to its edge. */
export function p3ToSrgb(pixels: Uint8ClampedArray): void {
  const matrix = multiply(XYZ_TO_SRGB, RGB_TO_XYZ.p3);
  // Tables, because a photo has millions of pixels.
  const light = Float32Array.from({ length: 256 }, (_, i) => decodeSrgb(i / 255));
  const numbers = Uint8ClampedArray.from(
    { length: LIGHT_STEPS + 1 },
    (_, i) => encodeSrgb(i / LIGHT_STEPS) * 255,
  );
  const encode = (value: number) =>
    numbers[Math.round(Math.min(1, Math.max(0, value)) * LIGHT_STEPS)]!;

  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [light[pixels[i]!]!, light[pixels[i + 1]!]!, light[pixels[i + 2]!]!];
    pixels[i] = encode(matrix[0] * r + matrix[1] * g + matrix[2] * b);
    pixels[i + 1] = encode(matrix[3] * r + matrix[4] * g + matrix[5] * b);
    pixels[i + 2] = encode(matrix[6] * r + matrix[7] * g + matrix[8] * b);
  }
}
