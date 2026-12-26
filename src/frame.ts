import { dayTaken, readExif } from "./io/exif";
import type { Frame } from "./io/export";

/** What can be around a saved picture. */
export type Border = "none" | "white" | "wide" | "instant" | "instax";
/** What a date can look like. */
export type DateLook = "digits" | "dots" | "border";
/** Year, month and day, in the orders that cameras offered. */
export type DateOrder = "ymd" | "mdy" | "dmy";

export interface FrameChoice {
  border: Border;
  /** The day to print, such as 2026-12-24. */
  date?: string;
  look: DateLook;
  order: DateOrder;
  /** Black and white film cannot show an orange date. */
  mono: boolean;
  /** Leaves the border empty, to draw the date on top of it later. */
  onlyDate?: boolean;
}

/** All sizes are in parts of 1/24 of the short side, which is a millimetre on 35mm film. */
const PARTS = 24;
const SIDES: Record<Border, { x: number; top: number; bottom: number }> = {
  none: { x: 0, top: 0, bottom: 0 },
  // 3 mm on a print of 10 x 15 cm.
  white: { x: 0.75, top: 0.75, bottom: 0.75 },
  wide: { x: 2.25, top: 2.25, bottom: 2.25 },
  // Polaroid 600 film: 88 x 107 mm around a picture of 79 x 77 mm.
  instant: { x: 1.45, top: 1.6, bottom: 7.8 },
  // Instax Mini: 54 x 86 mm around a picture of 46 x 62 mm.
  instax: { x: 2.1, top: 3.65, bottom: 8.85 },
};

const PAPER = "#ffffff";
/** Small letters next to the picture. They stay small on a border with much space. */
const PRINT = { color: "#454545", ofBorder: 0.8, max: 0.7 };
const STAMP = {
  color: { core: "#ffa257", glow: "#ff3d00" },
  mono: { core: "#ffffff", glow: "#ffffff" },
};

const fontOf = (size: number) => `600 semi-condensed ${size}px "Archivo Variable", sans-serif`;

/** Without this, the first picture would get the letters of another font. */
export async function loadFrameFont(): Promise<void> {
  await document.fonts.load(fontOf(16)).catch(() => {});
}

/** Which of the seven bars each digit has: top, right two, bottom, left two (from below), middle. */
const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
/** From and to, on a digit that is 1 wide and 2 high. */
const BARS = [
  [0, 0, 1, 0],
  [1, 0, 1, 1],
  [1, 1, 1, 2],
  [0, 2, 1, 2],
  [0, 1, 0, 2],
  [0, 0, 0, 1],
  [0, 1, 1, 1],
] as const;
/** The space at each end of a bar, so that they do not touch. */
const NOTCH = 0.25;
/**
 * Measured on photos from a Canon Prima BF-80 Date: digits of 0.85 mm on the film, which lean a little. The gap is
 * between year, month and day.
 */
const DIGIT = { width: 0.37, advance: 0.68, bar: 0.11, point: 0.095, right: 3, bottom: 2.1 };
const APOSTROPHE_ADVANCE = 0.42;
const GAP = "\u2009";
const GAP_ADVANCE = 0.3;
const LEAN = 0.12;

/** Seven rows of five points for each digit. The highest of the five bits is on the left. */
const POINTS = [
  [14, 17, 17, 17, 17, 17, 14],
  [4, 12, 4, 4, 4, 4, 14],
  [14, 17, 1, 2, 4, 8, 31],
  [31, 2, 4, 2, 1, 17, 14],
  [2, 6, 10, 18, 31, 2, 2],
  [31, 16, 30, 1, 1, 17, 14],
  [6, 8, 16, 30, 17, 17, 14],
  [31, 1, 2, 4, 8, 8, 8],
  [14, 17, 17, 14, 17, 17, 14],
  [14, 17, 17, 15, 1, 2, 12],
];
const APOSTROPHE = [4, 4];

/** As 35mm cameras print it: without zeros in front of the month and the day. */
export function stampText(date: string, order: DateOrder): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const two = (value: number) => String(value).padStart(2, " ");
  const parts = { y: `'${String(year % 100).padStart(2, "0")}`, m: two(month), d: two(day) };

  return [...order].map((part) => parts[part as keyof typeof parts]).join(GAP);
}

const MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");

/** As photo labs printed it on the paper. */
export function printText(date: string): string {
  const [year, month] = date.split("-") as [string, string];

  return `${MONTHS[Number(month) - 1]} ${year}`;
}

/** One digit in bars, on lines that are drawn later. */
function addBars(context: Context, character: string, x: number, top: number, size: number): void {
  const line = (x1: number, y1: number, x2: number, y2: number) => {
    context.moveTo(x + (x1 + (2 - y1) * LEAN) * size, top + y1 * size);
    context.lineTo(x + (x2 + (2 - y2) * LEAN) * size, top + y2 * size);
  };

  if (character === "'") {
    line(0.2, 0, 0.1, 0.4);
  }

  BARS.forEach(([x1, y1, x2, y2], bar) => {
    if (/\d/.test(character) && DIGITS[Number(character)]! & (1 << bar)) {
      const [dx, dy] = [(x2 - x1) * NOTCH, (y2 - y1) * NOTCH];
      line(x1 + dx, y1 + dy, x2 - dx, y2 - dy);
    }
  });
}

/** One digit in points: the round ends of very short lines. Safari does not draw a line without any length. */
function addPoints(
  context: Context,
  character: string,
  x: number,
  top: number,
  size: number,
): void {
  const rows = character === "'" ? APOSTROPHE : (POINTS[Number.parseInt(character)] ?? []);
  const step = size / 3.1;

  rows.forEach((bits, row) => {
    for (let column = 0; column < 5; column++) {
      if (bits & (16 >> column)) {
        const [left, y] = [x + (column - 0.5) * step, top + row * step];
        context.moveTo(left, y);
        context.lineTo(left + step / 100, y);
      }
    }
  });
}

/** Glowing digits in the lower right corner of a picture that starts at 0, 0. */
function drawStamp(
  context: Context,
  width: number,
  height: number,
  unit: number,
  { date, look, order, mono }: FrameChoice & { date: string },
): void {
  const text = stampText(date, order);
  const { core, glow } = mono ? STAMP.mono : STAMP.color;
  const size = DIGIT.width * unit;
  const places: number[] = [];
  let end = 0;

  for (const character of text) {
    places.push(end);
    end += character === GAP ? GAP_ADVANCE : character === "'" ? APOSTROPHE_ADVANCE : DIGIT.advance;
  }

  const left = width - (DIGIT.right + end - DIGIT.advance + DIGIT.width) * unit;
  const top = height - DIGIT.bottom * unit - 2 * size;
  const [add, line] = look === "dots" ? [addPoints, DIGIT.point] : [addBars, DIGIT.bar];
  context.beginPath();

  [...text].forEach((character, i) => {
    add(context, character, left + places[i]! * unit, top, size);
  });

  context.strokeStyle = glow;
  context.shadowColor = glow;
  context.shadowBlur = 0.4 * unit;
  context.globalAlpha = 0.75;
  context.lineWidth = line * 1.5 * unit;
  context.lineCap = "round";
  context.stroke();
  context.shadowBlur = 0;
  context.globalAlpha = 1;
  context.strokeStyle = core;
  context.lineWidth = line * unit;
  context.stroke();
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A border around a saved picture, a date, or both. */
export function makeFrame(choice: FrameChoice): Frame | undefined {
  const { border, date, look, onlyDate } = choice;

  if (onlyDate ? !date : border === "none" && !date) {
    return undefined;
  }

  const unitOf = (width: number, height: number) => Math.min(width, height) / PARTS;

  const margins = (width: number, height: number) => {
    const unit = unitOf(width, height);
    const { x, top, bottom } = SIDES[border];

    return {
      x: Math.floor(x * unit),
      top: Math.floor(top * unit),
      bottom: Math.floor(bottom * unit),
    };
  };

  return {
    margins,
    draw(context, width, height) {
      const unit = unitOf(width, height);
      const { x, top, bottom } = margins(width, height);
      context.save();

      if (border !== "none" && !onlyDate) {
        context.beginPath();
        context.rect(0, 0, width + 2 * x, top + height + bottom);
        context.rect(x, top, width, height);
        context.fillStyle = PAPER;
        context.fill("evenodd");
      }

      context.translate(x, top);

      if (date && look === "border" && border !== "none") {
        context.font = fontOf(Math.min(PRINT.ofBorder * bottom, PRINT.max * unit));
        context.fillStyle = PRINT.color;
        context.textAlign = "right";
        context.textBaseline = "middle";
        context.fillText(printText(date), width, height + bottom / 2);
      } else if (date) {
        drawStamp(context, width, height, unit, { ...choice, date });
      }

      context.restore();
    },
  };
}

const days = new WeakMap<File, Promise<string | undefined>>();

/** The day a photo was taken. Missing when its file does not say. */
export function dayOf(file: File): Promise<string | undefined> {
  let day = days.get(file);

  if (!day) {
    day = file.arrayBuffer().then((data) => {
      const camera = readExif(data);

      return camera && dayTaken(camera);
    });
    // A file that cannot be read right now may be back later.
    day.catch(() => days.delete(file));
    days.set(file, day);
  }

  return day;
}
