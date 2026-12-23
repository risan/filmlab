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

/** Camera information of the main picture, as a TIFF block. */
export function heifExif(view: DataView): DataView | undefined {
  const file = openFile(view);

  if (!file) {
    return undefined;
  }

  const items = exifItems(view, file.meta);
  const own = describing(view, file.meta, file.primary);
  const item = items.find((id) => own.has(id)) ?? (items.length === 1 ? items[0] : undefined);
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

/** Position of the red primary in a colour profile. It is 0.436 for sRGB and 0.515 for Display P3. */
function profileRed(view: DataView, start: number): number | undefined {
  const count = view.getUint32(start + 128);

  for (let i = 0; i < count; i++) {
    const entry = start + 132 + i * 12;

    if (text(view, entry, 4) === "rXYZ") {
      return view.getInt32(start + view.getUint32(entry + 4) + 8) / 65536;
    }
  }

  return undefined;
}

/**
 * Colour space of the main picture. Canvas pixels can only be marked as sRGB or Display P3, so any other
 * wide colour space is read as Display P3, the closer of the two.
 */
export function heifColorSpace(view: DataView): PredefinedColorSpace {
  try {
    const file = openFile(view);

    for (const box of file ? properties(view, file.meta, file.primary) : []) {
      if (box.type !== "colr") {
        continue;
      }

      const kind = text(view, box.start, 4);

      if (kind === "nclx") {
        const primaries = view.getUint16(box.start + 4);

        // Numbers from the video standard H.273: 9 is Rec. 2020, 11 and 12 are DCI and Display P3.
        return [9, 11, 12].includes(primaries) ? "display-p3" : "srgb";
      }

      return (profileRed(view, box.start + 4) ?? 0) > 0.48 ? "display-p3" : "srgb";
    }
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
  }

  return "srgb";
}
