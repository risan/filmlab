import { expect, it } from "vitest";
import type { Mat3, Vec3 } from "../../src/engine/types";
import { lab, simulate } from "./simulate";

/** From linear sRGB to XYZ for D50, the light that slides and prints are measured in (Bradford adaptation). */
const TO_D50: Mat3 = [
  0.4360747, 0.3850649, 0.1430804, 0.2225045, 0.7168786, 0.0606169, 0.0139322, 0.0971045, 0.7141733,
];

/** Strong colours of the ColorChecker chart, in linear sRGB. */
const CHART = {
  yellow: [0.842, 0.574, 0.005],
  red: [0.446, 0.036, 0.041],
  magenta: [0.522, 0.078, 0.289],
  blue: [0.021, 0.048, 0.284],
  cyan: [-0.044, 0.234, 0.377],
  green: [0.046, 0.292, 0.061],
} satisfies Record<string, Vec3>;

type Colors = Record<keyof typeof CHART, [a: number, b: number]>;

/**
 * a* and b* of that chart on real film, read from Fujifilm's own graphs in FUJIFILM RESEARCH & DEVELOPMENT: slides
 * from No. 49 (2004), figure 2, except Provia 400X, and Super 400, which X-TRA 400 followed, from No. 44 (1999),
 * figure 6. No. 49 does not name its chart, but the colours fit.
 * https://www.fujifilm.com/jp/ja/about/rd/report/049
 */
const MEASURED: { film: string; paper?: string; limit: number; colors: Colors }[] = [
  {
    film: "fujifilm_velvia_100",
    limit: 6,
    colors: {
      yellow: [2.7, 78.5],
      red: [63.5, 44],
      magenta: [53.9, -16],
      blue: [30, -59],
      cyan: [-19, -37],
      green: [-45, 33.5],
    },
  },
  {
    film: "fujifilm_velvia_100f",
    limit: 6.5,
    colors: {
      yellow: [2.7, 76],
      red: [59.3, 42.5],
      magenta: [52.6, -15.6],
      blue: [22.4, -57.8],
      cyan: [-18.5, -37],
      green: [-40, 37],
    },
  },
  {
    // Not measured but derived. Provia 400F in No. 46 (2001), figure 16, yellow to green: 1.9 69.5, 55.8 42.8, 44.4 -8,
    // 20.8 -52.4, -14.3 -32.8, -31.3 27.3. Then turned and scaled as 400X differs at that hue from the two older films
    // in No. 52 (2007), figure 3; mean of the two.
    film: "fujifilm_provia_400x",
    limit: 4.5,
    colors: {
      yellow: [4, 74.1],
      red: [55.4, 40.8],
      magenta: [45.5, -13.7],
      blue: [25.8, -57.9],
      cyan: [-16.1, -32.2],
      green: [-34, 38.2],
    },
  },
  {
    film: "fujifilm_provia_100f",
    limit: 6.5,
    colors: {
      yellow: [3.3, 70],
      red: [54.8, 40.5],
      magenta: [45.7, -10],
      blue: [18.8, -47],
      cyan: [-15, -34],
      green: [-32.7, 29.4],
    },
  },
  {
    film: "fujifilm_astia_100f",
    limit: 5.3,
    colors: {
      yellow: [2.7, 62],
      red: [51.7, 36.3],
      magenta: [41.5, -7],
      blue: [15.4, -41.5],
      cyan: [-14, -28],
      green: [-30.5, 27],
    },
  },
  {
    film: "fujifilm_xtra_400",
    paper: "fujifilm_crystal_archive_typeii",
    limit: 8,
    colors: {
      yellow: [3.4, 71],
      red: [55.5, 36.3],
      magenta: [46.4, -12.3],
      blue: [15.6, -52],
      cyan: [-28, -31],
      green: [-34, 31],
    },
  },
];

const NAMES = Object.keys(CHART) as (keyof typeof CHART)[];

/** a* and b* of the chart as we show it. */
function shown(film: string, paper = "auto"): [a: number, b: number][] {
  const change = { film, paper, levels: 0 };

  return simulate(Object.values(CHART) as Vec3[], change).map((color) => {
    const [, a, b] = lab(color, TO_D50);

    return [a, b];
  });
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const strength = (colors: [a: number, b: number][]) =>
  mean(colors.map(([a, b]) => Math.hypot(a, b)));

it.each(MEASURED)("shows a colour chart like $film", ({ film, paper, limit, colors }) => {
  const errors = shown(film, paper).map(([a, b], i) => {
    const real = colors[NAMES[i]!];

    return Math.hypot(a - real[0], b - real[1]);
  });
  expect(mean(errors)).toBeLessThan(limit);
  expect(Math.max(...errors)).toBeLessThan(13);
});

it("keeps the slides as strong as measured, from Velvia 100 down to Astia 100F", () => {
  // Provia 400X comes from other figures, so its order among these four was not measured.
  const slides = MEASURED.filter(({ film, paper }) => !paper && film !== "fujifilm_provia_400x");
  const ours = slides.map(({ film }) => strength(shown(film)));

  for (const [i, { colors }] of slides.entries()) {
    const real = strength(NAMES.map((name) => colors[name]));
    expect(Math.abs(ours[i]! / real - 1)).toBeLessThan(0.09);
  }

  expect(ours).toEqual(ours.toSorted((a, b) => b - a));
  // Fujifilm measured 10 %.
  expect(ours[2]! / ours[3]!).toBeGreaterThan(1.05);
});
