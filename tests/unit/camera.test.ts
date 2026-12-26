import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { apply, encodeSrgb } from "../../src/engine/color";
import { DEFAULTS } from "../../src/engine/settings";
import type { Mat3, Vec3 } from "../../src/engine/types";
import { type FilmChart, filmCharts } from "../../src/film-charts";
import { films, simulate } from "./simulate";

/** All from ARRI's papers. See tools/export_web_data.py and tools/digitize_arri.py. */
const tones = JSON.parse(readFileSync("tools/data/arri_tone_curve.json", "utf8")) as {
  log_c: number[];
  video: number[];
};
/** From linear Rec. 709 to ALEXA wide gamut: the inverse of the exact matrix that ARRI gives for the way back. */
const TO_WIDE_GAMUT: Mat3 = [
  0.631321, 0.270801, 0.097878, 0.03682, 0.793037, 0.170143, 0.01737, 0.148789, 0.833841,
];
const TO_SCREEN: Mat3 = [
  1.485007, -0.401216, -0.083791, -0.033732, 1.282887, -0.249155, 0.010776, -0.122018, 1.111242,
];

const logC = (light: number) =>
  light > 0.010591
    ? 0.24719 * Math.log10(5.555556 * light + 0.052272) + 0.385537
    : 5.367655 * light + 0.092809;

function toned(light: number): number {
  const position = Math.min(1, logC(light)) * (tones.video.length - 1);
  const low = Math.min(tones.video.length - 2, Math.floor(position));

  return tones.video[low]! + (position - low) * (tones.video[low + 1]! - tones.video[low]!);
}

/** The picture of ARRI's camera, calculated in the order that its paper describes. */
function camera(color: Vec3, exposure: number): Vec3 {
  const light = apply(TO_WIDE_GAMUT, color).map((value) => toned(value * exposure) ** 2.4) as Vec3;

  return apply(TO_SCREEN, light).map((value) => Math.max(value, 0) ** (1 / 2.4)) as Vec3;
}

/** Makes a gray card as bright as on a slide. */
const EXPOSURE = (() => {
  let exposure = 1;

  while (toned(0.184 * exposure) < encodeSrgb(0.184)) {
    exposure *= 1.001;
  }

  return exposure;
})();

it("puts a gray card at 40 % of the signal, as ARRI does, before the exposure is raised", () => {
  expect(toned(0.18)).toBeCloseTo(0.4, 2);
  expect(Math.log2(EXPOSURE)).toBeGreaterThan(0.4);
  expect(Math.log2(EXPOSURE)).toBeLessThan(0.8);
});

it("shows grays and colours like ARRI's own formulas", () => {
  const colors: Vec3[] = [
    ...[0.01, 0.05, 0.184, 0.5, 0.9, 3].map((value): Vec3 => [value, value, value]),
    [0.4, 0.21, 0.14],
    [0.11, 0.19, 0.34],
    [0.1, 0.15, 0.05],
    [0.6, 0.45, 0.2],
    [0.35, 0.2, 0.25],
  ];
  const result = simulate(colors, { film: "arri_alexa" }, 33);

  for (const [i, color] of colors.entries()) {
    const expected = camera(color, EXPOSURE);

    for (const k of [0, 1, 2]) {
      expect(result[i]![k], `${color} ${k}`).toBeCloseTo(expected[k]!, 1.7);
    }
  }
});

/**
 * Light in a scene (a gray card is 0.184), and the colour that Hasselblad's program makes of it. One area for each kind of
 * hue and four grays, picked at random from the measurements of Thomas Hammoudi (CC BY 4.0). See tools/fit_hasselblad.py.
 */
const HASSELBLAD: [light: Vec3, shown: Vec3][] = [
  [
    [0.6258, 0.032, 0.0596],
    [217, 14, 63],
  ],
  [
    [0.1266, 0.0672, 0.0601],
    [100, 65, 54],
  ],
  [
    [0.1482, 0.0927, 0.0331],
    [100, 70, 32],
  ],
  [
    [0.1529, 0.1659, 0.1137],
    [105, 110, 82],
  ],
  [
    [0.0741, 0.1071, 0.0429],
    [62, 83, 36],
  ],
  [
    [0.1241, 0.4528, 0.3599],
    [86, 193, 147],
  ],
  [
    [0.0916, 0.1715, 0.1823],
    [50, 119, 116],
  ],
  [
    [0.0705, 0.4695, 1.0126],
    [0, 196, 237],
  ],
  [
    [0.087, 0.1989, 0.482],
    [62, 133, 196],
  ],
  [
    [0.0519, 0.0661, 0.1147],
    [47, 66, 91],
  ],
  [
    [0.0206, 0.0079, 0.0785],
    [20, 17, 67],
  ],
  [
    [0.2937, 0.0699, 0.1436],
    [168, 64, 107],
  ],
  [
    [0.0241, 0.0149, 0.0085],
    [23, 14, 7],
  ],
  [
    [0.0812, 0.0863, 0.0997],
    [67, 75, 81],
  ],
  [
    [0.3414, 0.3499, 0.3847],
    [155, 161, 165],
  ],
  [
    [0.561, 0.5269, 0.5587],
    [205, 204, 205],
  ],
];

it("shows grays and colours of the Hasselblad as they were fitted", () => {
  const fitted = JSON.parse(readFileSync("tools/data/hasselblad_x2d.json", "utf8")) as {
    rgb_to_camera: number[][];
    camera_to_rgb: number[][];
    stops_from_gray: number[];
    video: number[];
  };
  const { stops_from_gray: stops, video } = fitted;
  const curve = (light: number) => {
    const wanted = Math.log2(Math.max(light, 1e-6) / 0.184);
    const next = Math.max(
      1,
      stops.findIndex((stop) => stop >= wanted),
    );
    const part = (wanted - stops[next - 1]!) / (stops[next]! - stops[next - 1]!);

    return video[next - 1]! + part * (video[next]! - video[next - 1]!);
  };
  const colors: Vec3[] = [
    ...[0, 0.01, 0.05, 0.184, 0.5, 0.9].map((value): Vec3 => [value, value, value]),
    [0.4, 0.21, 0.14],
    [0.11, 0.19, 0.34],
    [0.1, 0.15, 0.05],
    [0.6, 0.45, 0.2],
    [0.35, 0.2, 0.25],
  ];
  const result = simulate(colors, { film: "hasselblad_x2d" }, 33);

  for (const [i, color] of colors.entries()) {
    const light = apply(fitted.rgb_to_camera.flat() as Mat3, color).map(
      (value) => curve(value) ** 2.4,
    ) as Vec3;
    const expected = apply(fitted.camera_to_rgb.flat() as Mat3, light);

    for (const k of [0, 1, 2]) {
      const difference = result[i]![k]! - Math.max(expected[k]!, 0) ** (1 / 2.4);
      expect(Math.abs(difference), `${color} ${k}`).toBeLessThan(0.008);
    }
  }
});

it.each(["arri_alexa", "hasselblad_x2d"])("keeps deep blue light blue on %s", (film) => {
  const light = [0.03, 0.1, 0.244, 0.5, 1].map((value): Vec3 => [0, 0, value]);
  let last = 0;

  for (const [red, green, blue] of simulate(light, { film }, 33)) {
    expect(blue).toBeGreaterThan(last + 0.1);
    expect(Math.max(red, green)).toBeLessThan(0.4 * blue);
    last = blue;
  }
});

it("shows colours close to those measured on Hasselblad's own pictures", () => {
  const typical = (film: string) => {
    const result = simulate(
      HASSELBLAD.map(([light]) => light),
      { film },
      33,
    );
    const errors = HASSELBLAD.map(([, shown], i) =>
      Math.hypot(...shown.map((value, k) => value - result[i]![k]! * 255)),
    );

    return errors.toSorted((a, b) => a - b)[errors.length / 2]!;
  };

  expect(typical("hasselblad_x2d")).toBeLessThan(9);
  // Other neutral looks are much further away.
  for (const other of ["arri_alexa", "fujifilm_provia_100f"]) {
    expect(typical(other), other).toBeGreaterThan(15);
  }
});

/** What the tables of the X-T4 give for these colours, calculated by a separate program from tools/data/fujifilm_xt4.json. */
const XT4_COLORS: Vec3[] = [
  [0.02, 0.02, 0.02],
  [0.184, 0.184, 0.184],
  [0.6, 0.6, 0.6],
  [0.4, 0.21, 0.14],
  [0.11, 0.19, 0.34],
  [0.1, 0.15, 0.05],
  [0.6, 0.45, 0.2],
  [0.35, 0.1, 0.2],
];

it.each([
  [
    "standard",
    [
      [18, 19, 18],
      [119, 119, 119],
      [204, 204, 204],
      [178, 125, 97],
      [91, 130, 171],
      [73, 95, 38],
      [205, 178, 119],
      [169, 92, 129],
    ],
  ],
  [
    "vivid",
    [
      [4, 4, 4],
      [119, 119, 119],
      [199, 199, 200],
      [179, 125, 85],
      [90, 128, 180],
      [67, 103, 0],
      [202, 174, 101],
      [174, 83, 137],
    ],
  ],
  [
    "muted",
    [
      [10, 11, 10],
      [119, 119, 119],
      [207, 208, 208],
      [177, 129, 107],
      [89, 132, 161],
      [75, 89, 47],
      [206, 182, 139],
      [163, 98, 125],
    ],
  ],
  [
    "cinema",
    [
      [29, 30, 30],
      [119, 119, 119],
      [200, 200, 200],
      [165, 126, 104],
      [101, 132, 159],
      [80, 93, 57],
      [195, 176, 132],
      [153, 96, 124],
    ],
  ],
  [
    "snapshot",
    [
      [16, 18, 16],
      [119, 119, 117],
      [231, 220, 217],
      [190, 130, 97],
      [103, 138, 171],
      [55, 80, 54],
      [222, 191, 147],
      [177, 98, 104],
    ],
  ],
])("shows the colours of the X-T4's table: %s", (look, expected) => {
  const result = simulate(XT4_COLORS, { film: `fujifilm_xt4_${look}` }, 33);

  for (const [i, color] of XT4_COLORS.entries()) {
    for (const k of [0, 1, 2]) {
      const difference = result[i]![k]! * 255 - expected[i]![k]!;
      expect(Math.abs(difference), `${color} ${k}`).toBeLessThan(4);
    }
  }
});

it("gives each look of the X-T4 the table of its film simulation, with middle gray at zero", () => {
  const { looks } = JSON.parse(readFileSync("tools/data/fujifilm_xt4.json", "utf8")) as {
    looks: { id: string; nodes: string }[];
  };
  const names = {
    provia: "standard",
    velvia: "vivid",
    astia: "soft",
    "classic-chrome": "muted",
    "pro-neg-hi": "strong_portrait",
    "pro-neg-std": "portrait",
    eterna: "cinema",
    "classic-neg": "snapshot",
    "eterna-bleach-bypass": "bleach_bypass",
  };
  expect(looks.map(({ id }) => id).toSorted()).toEqual(Object.keys(names).toSorted());

  for (const { id, nodes } of looks) {
    const film = films.get(`fujifilm_xt4_${names[id as keyof typeof names]}`)!;
    const table = Buffer.from(nodes, "hex").swap16();
    expect(Buffer.from(film.table!.buffer).equals(table), id).toBe(true);

    const [{ x, series }] = filmCharts(film, { ...DEFAULTS, film: film.info.id }) as [FilmChart];
    const next = x.findIndex((exposure) => exposure > 0);
    const [before, after] = [series[0]!.values[next - 1]!, series[0]!.values[next]!];
    const gray = before + ((after - before) * -x[next - 1]!) / (x[next]! - x[next - 1]!);
    expect(gray, id).toBeCloseTo(encodeSrgb(0.184), 1.7);
  }
});
