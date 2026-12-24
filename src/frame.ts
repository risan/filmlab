import { dayTaken, readExif } from "./io/exif";
import type { Frame } from "./io/export";

/** What can be around a saved picture. */
export type Border = "none" | "white" | "film";

export interface FrameChoice {
  border: Border;
  /** The day to stamp into the corner, such as 2026-12-24. */
  date?: string;
  /** Full name of the film, for its edge. */
  film: string;
  /** Black and white film can show neither an orange date nor orange letters. */
  mono: boolean;
  /** One of the FORMATS in the engine's settings. */
  format: string;
  /** Number of the picture on the film. */
  number: number;
}

/**
 * All sizes are in parts of 1/24 of the short side, which is a millimetre on 35mm film: the picture there is 24 mm high
 * on a strip of 35 mm.
 */
const PARTS = 24;
/** Along the strip and across it. Next to each picture is half of the gap to the next one. */
const PERFORATED = { along: 1, across: 5.5 };
/** Roll film and sheet film have no holes, only a narrow edge. */
const PLAIN = { along: 2, across: 2 };
const WHITE = { along: 1.25, across: 1.25 };
/** The holes of 35mm film, as in ISO 1007. */
const HOLE = { width: 2.8, height: 1.98, pitch: 4.75, edge: 2, radius: 0.5 };
const WITH_HOLES = new Set(["35mm", "half"]);
/** The letters are in the middle of the strip outside of the holes. */
const LETTERS = { size: 1.55, middle: 1.05, margin: 3 };

/** A square photo is rarely square to the pixel. The strip must not turn around because of one of them. */
const isLying = (width: number, height: number) => width >= height * 0.98;

const BASE = "#0c0c0c";
const LIGHT = "#ffffff";
const EDGE_PRINT = { color: "#ff9d3c", mono: "#e4e4e4" };
const STAMP = {
  color: { core: "#ffa257", glow: "#ff3d00" },
  mono: { core: "#ffffff", glow: "#ffffff" },
};

const fontOf = (size: number) => `600 semi-condensed ${size}px "Archivo Variable", sans-serif`;

/** Without this, the first picture would get the letters of another font. */
export async function loadFrameFont(): Promise<void> {
  await document.fonts.load(fontOf(16)).catch(() => {});
}

function drawFilmEdge(
  context: Context,
  length: number,
  height: number,
  unit: number,
  { film, mono, format, number }: FrameChoice,
): void {
  const print = (text: string, x: number, y: number, align: CanvasTextAlign) => {
    context.textAlign = align;
    context.fillText(text, x, y, length - 2 * LETTERS.margin * unit);
  };
  const top = LETTERS.middle * unit;
  const bottom = height - top;
  const start = LETTERS.margin * unit;
  context.fillStyle = mono ? EDGE_PRINT.mono : EDGE_PRINT.color;
  context.font = fontOf(LETTERS.size * unit);
  context.textBaseline = "middle";
  print(film.toUpperCase(), start, top, "left");
  print(`${number} ▸`, start, bottom, "left");
  print("FILM LAB", length / 2, bottom, "center");
  print(`${number}A`, length - start, bottom, "right");

  if (!WITH_HOLES.has(format)) {
    return;
  }

  context.fillStyle = LIGHT;
  context.beginPath();
  const pitch = HOLE.pitch * unit;
  // Half of a pitch on both sides of the middle, until the holes are cut by the end of the strip.
  const each = Math.ceil(length / 2 / pitch) + 1;

  for (let i = -each; i < each; i++) {
    const x = length / 2 + (i + 0.5) * pitch - (HOLE.width * unit) / 2;

    for (const y of [HOLE.edge * unit, height - (HOLE.edge + HOLE.height) * unit]) {
      context.roundRect(x, y, HOLE.width * unit, HOLE.height * unit, HOLE.radius * unit);
    }
  }

  context.fill();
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
const NOTCH = 0.14;
const DIGIT = { width: 0.62, advance: 1.05, bar: 0.2, right: 1.8, bottom: 1.8 };

/** As 35mm cameras print it: year, month and day, without zeros in front. */
export function stampText(date: string): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const two = (value: number) => String(value).padStart(2, " ");

  return `'${String(year % 100).padStart(2, "0")} ${two(month)} ${two(day)}`;
}

/** Glowing digits of seven bars, in the lower right corner of a picture that starts at 0, 0. */
function drawStamp(context: Context, width: number, height: number, unit: number, choice: Stamp) {
  const text = stampText(choice.date);
  const { core, glow } = choice.mono ? STAMP.mono : STAMP.color;
  const size = DIGIT.width * unit;
  const left = width - DIGIT.right * unit - text.length * DIGIT.advance * unit;
  const top = height - DIGIT.bottom * unit - 2 * size;
  context.beginPath();

  [...text].forEach((character, i) => {
    const x = left + i * DIGIT.advance * unit;

    if (character === "'") {
      context.moveTo(x + size, top);
      context.lineTo(x + size, top + size * 0.6);
    }

    BARS.forEach(([x1, y1, x2, y2], bar) => {
      if (character >= "0" && DIGITS[Number(character)]! & (1 << bar)) {
        const [dx, dy] = [(x2 - x1) * NOTCH, (y2 - y1) * NOTCH];
        context.moveTo(x + (x1 + dx) * size, top + (y1 + dy) * size);
        context.lineTo(x + (x2 - dx) * size, top + (y2 - dy) * size);
      }
    });
  });

  context.strokeStyle = glow;
  context.shadowColor = glow;
  context.shadowBlur = 0.7 * unit;
  context.globalAlpha = 0.75;
  context.lineWidth = DIGIT.bar * 1.5 * unit;
  context.lineCap = "round";
  context.stroke();
  context.shadowBlur = 0;
  context.globalAlpha = 1;
  context.strokeStyle = core;
  context.lineWidth = DIGIT.bar * unit;
  context.stroke();
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Stamp = { date: string; mono: boolean };

/** A border around a saved picture, a date in its corner, or both. */
export function makeFrame(choice: FrameChoice): Frame | undefined {
  const { border, date, mono, format } = choice;

  if (border === "none" && !date) {
    return undefined;
  }

  const edge =
    border === "none"
      ? { along: 0, across: 0 }
      : border === "white"
        ? WHITE
        : WITH_HOLES.has(format)
          ? PERFORATED
          : PLAIN;
  const unitOf = (width: number, height: number) => Math.min(width, height) / PARTS;

  const margins = (width: number, height: number) => {
    const unit = unitOf(width, height);
    const [along, across] = [Math.floor(edge.along * unit), Math.floor(edge.across * unit)];

    // The strip runs along the long side of the picture.
    return isLying(width, height) ? { x: along, y: across } : { x: across, y: along };
  };

  return {
    margins,
    draw(context, width, height) {
      const unit = unitOf(width, height);
      const { x, y } = margins(width, height);
      const [fullWidth, fullHeight] = [width + 2 * x, height + 2 * y];

      if (border !== "none") {
        context.save();
        context.beginPath();
        context.rect(0, 0, fullWidth, fullHeight);
        context.rect(x, y, width, height);
        context.fillStyle = border === "white" ? LIGHT : BASE;
        context.fill("evenodd");

        if (border === "film") {
          const lies = isLying(width, height);

          if (!lies) {
            // Read from below, like a camera that was turned to the left.
            context.translate(0, fullHeight);
            context.rotate(-Math.PI / 2);
          }

          drawFilmEdge(
            context,
            lies ? fullWidth : fullHeight,
            lies ? fullHeight : fullWidth,
            unit,
            choice,
          );
        }

        context.restore();
      }

      if (date) {
        context.save();
        context.translate(x, y);
        drawStamp(context, width, height, unit, { date, mono });
        context.restore();
      }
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
