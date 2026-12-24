import { describe, expect, it } from "vitest";
import { curveFunction, formatCurve, MAX_POINTS, parseCurve } from "../../src/engine/curves";
import { EDIT_CURVE_SIZE, editCurves, mixColorOf } from "../../src/engine/edit";
import { DEFAULTS, sanitizeSettings } from "../../src/engine/settings";
import { FILM_IDS, PAPER_IDS } from "../../src/engine/stocks";

const STRAIGHT = [
  { x: 0, y: 0 },
  { x: 255, y: 255 },
];
const samples = Array.from({ length: 256 }, (_, i) => i / 255);

describe("tone curves", () => {
  it("keeps what is a curve, and makes everything else a straight line", () => {
    expect(formatCurve(parseCurve("0,10 128,140 255,250"))).toBe("0,10 128,140 255,250");
    expect(formatCurve(STRAIGHT)).toBe("");
    const tooMany = Array.from({ length: MAX_POINTS + 1 }, (_, i) => `${i},${i}`).join(" ");
    const damaged = ["", "0,0", "0,0 0,9", "9,0 3,9", "0,0 255,256", "0,0 9,1.5", "a,b 9,9"];
    const missing = ["0,70 255,", ",80 255,255", "0,70  255,255", "0,1e2 255,255", "0,0x9 255,9"];

    for (const text of [
      ...damaged,
      ...missing,
      "0,9 ".repeat(1e6),
      "0,0,0 255,255",
      "-1,0 255,255",
      "0, 255,255",
      tooMany,
    ]) {
      expect(parseCurve(text), text).toEqual(STRAIGHT);
    }
  });

  it("goes through its points and never turns tones around", () => {
    const points = parseCurve("10,0 60,30 70,180 200,190 255,240");
    const curve = curveFunction(points);

    for (const { x, y } of points) {
      expect(curve(x / 255)).toBeCloseTo(y / 255, 6);
    }

    const values = samples.map(curve);
    expect(values.every((value, i) => i === 0 || value >= values[i - 1]! - 1e-9)).toBe(true);
    expect(Math.max(...values)).toBeLessThanOrEqual(240 / 255);
    expect(
      samples.map(curveFunction(STRAIGHT)).every((y, i) => Math.abs(y - samples[i]!) < 1e-9),
    ).toBe(true);
  });

  it("moves only the ends with whites and blacks, and stays in range", () => {
    const row = (change: object) => editCurves({ ...DEFAULTS, ...change });
    const at = (values: Float32Array, share: number) =>
      values[Math.round(share * (EDIT_CURVE_SIZE - 1)) * 4]!;
    expect(at(row({}), 0.5)).toBeCloseTo(0.5, 2);
    expect(at(row({ blacks: 100 }), 0)).toBeCloseTo(0.2, 3);
    expect(at(row({ blacks: 100 }), 0.9)).toBeCloseTo(0.9, 2);
    expect(at(row({ whites: -100 }), 1)).toBeCloseTo(0.8, 3);

    for (const [blacks, whites] of [
      [100, 100],
      [-100, 100],
      [100, -100],
      [-100, -100],
    ]) {
      const values = row({ blacks, whites });
      const rises = samples.every(
        (share, i) => i === 0 || at(values, share) >= at(values, samples[i - 1]!),
      );
      expect(rises, `${blacks} ${whites}`).toBe(true);
      expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...values)).toBeLessThanOrEqual(1);
    }

    // A channel comes after the curve for all of them.
    const red = row({ curve: "0,0 255,128", curveRed: "0,0 128,255" });
    expect(red.at(-4)).toBeCloseTo(1, 2);
    expect(red.at(-3)).toBeCloseTo(128 / 255, 2);
  });

  it("are part of a look, and a damaged one is left out", () => {
    const read = (curve: unknown) =>
      sanitizeSettings({ ...DEFAULTS, curve }, FILM_IDS, PAPER_IDS).curve;
    expect(read("0,10 255,255")).toBe("0,10 255,255");
    expect(read("0,10 <script>")).toBe("");
    expect(read(5)).toBe("");
    expect(read("0,0 255,255")).toBe("");
  });
});

it("knows which colour of the mixer a place in the photo belongs to", () => {
  const colors = {
    Red: [0.8, 0.15, 0.15],
    Orange: [0.85, 0.5, 0.2],
    Yellow: [0.9, 0.85, 0.2],
    Green: [0.25, 0.65, 0.25],
    Aqua: [0.2, 0.7, 0.7],
    Blue: [0.25, 0.5, 0.85],
    Purple: [0.55, 0.3, 0.8],
    Magenta: [0.85, 0.25, 0.7],
  } as const;

  for (const [name, [r, g, b]] of Object.entries(colors)) {
    expect(mixColorOf([r, g, b]), name).toBe(name);
  }

  expect(mixColorOf([0.5, 0.5, 0.5])).toBeUndefined();
});
