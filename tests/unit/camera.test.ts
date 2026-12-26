import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { apply, encodeSrgb } from "../../src/engine/color";
import type { Mat3, Vec3 } from "../../src/engine/types";
import { simulate } from "./simulate";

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
