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
 * a* and b* of that chart on real film, read from Fujifilm's own graphs in FUJIFILM RESEARCH & DEVELOPMENT:
 * slides from No. 49 (2004), figure 2, and Super 400, which X-TRA 400 followed, from No. 44 (1999), figure 6.
 * https://www.fujifilm.com/jp/ja/about/rd/report/049
 */
const MEASURED: { film: string; paper?: string; limit: number; colors: Colors }[] = [
  {
    film: "fujifilm_velvia_100",
    limit: 6.5,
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
    limit: 6.5,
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

it.each(MEASURED)("shows a colour chart as measured on $film", ({ film, paper, limit, colors }) => {
  const names = Object.keys(CHART) as (keyof typeof CHART)[];
  const ours = simulate(
    names.map((name) => CHART[name] as Vec3),
    { film, paper: paper ?? "auto", levels: 0 },
  );
  const errors = names.map((name, i) => {
    const [, a, b] = lab(ours[i]!, TO_D50);

    return Math.hypot(a - colors[name][0], b - colors[name][1]);
  });
  expect(errors.reduce((sum, error) => sum + error, 0) / errors.length).toBeLessThan(limit);
});
