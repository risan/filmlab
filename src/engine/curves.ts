/** A tone curve goes through its points. Both values run from 0 to 255, `x` is what comes in. */
export interface CurvePoint {
  x: number;
  y: number;
}

export const CURVE_TOP = 255;
export const MAX_POINTS = 12;
const STRAIGHT: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: CURVE_TOP, y: CURVE_TOP },
];

/** The longest curve that makes sense. Imported files can hold anything. */
const MAX_LENGTH = MAX_POINTS * "255,255 ".length;
const isValue = (value: number) => value <= CURVE_TOP;

/** Reads a curve like "0,10 128,140 255,255". Anything that is not a curve is a straight one. */
export function parseCurve(text: string): CurvePoint[] {
  const points = (text.length > MAX_LENGTH ? "" : text).split(" ").map((pair) => {
    const [, x, y] = /^(\d+),(\d+)$/.exec(pair) ?? [];

    // Without a match, this is not a number.
    return { x: Number(x), y: Number(y) };
  });
  const fits =
    points.length >= 2 &&
    points.length <= MAX_POINTS &&
    points.every(({ x, y }, i) => isValue(x) && isValue(y) && (i === 0 || x > points[i - 1]!.x));

  return fits ? points : STRAIGHT.map((point) => ({ ...point }));
}

/** Settings hold curves as text, so a look is still a flat list of plain values. A straight curve is empty. */
export function formatCurve(points: CurvePoint[]): string {
  const text = points.map(({ x, y }) => `${x},${y}`).join(" ");

  return text === "0,0 255,255" ? "" : text;
}

/**
 * The curve as a function from 0 to 1. Between its points it never goes higher or lower than they are (Fritsch and
 * Carlson 1980), so a steep part cannot turn tones around. Outside of them it stays level.
 */
export function curveFunction(points: CurvePoint[]): (value: number) => number {
  const xs = points.map((point) => point.x / CURVE_TOP);
  const ys = points.map((point) => point.y / CURVE_TOP);
  const last = points.length - 1;
  const slopes = Array.from(
    { length: last },
    (_, i) => (ys[i + 1]! - ys[i]!) / (xs[i + 1]! - xs[i]!),
  );
  const tangents = ys.map((_, i) => {
    const [before, after] = [slopes[i - 1], slopes[i]];

    if (before === undefined || after === undefined) {
      return (before ?? after)!;
    }

    // The harmonic mean keeps the curve inside its points, also when they are not evenly spread.
    return before * after > 0 ? (2 * before * after) / (before + after) : 0;
  });

  return (value) => {
    if (value <= xs[0]!) {
      return ys[0]!;
    }

    if (value >= xs[last]!) {
      return ys[last]!;
    }

    let i = 0;

    while (value > xs[i + 1]!) {
      i++;
    }

    const step = xs[i + 1]! - xs[i]!;
    const t = (value - xs[i]!) / step;
    const [t2, t3] = [t * t, t * t * t];

    return (
      ys[i]! * (2 * t3 - 3 * t2 + 1) +
      tangents[i]! * step * (t3 - 2 * t2 + t) +
      ys[i + 1]! * (3 * t2 - 2 * t3) +
      tangents[i + 1]! * step * (t3 - t2)
    );
  };
}
