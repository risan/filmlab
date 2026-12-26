import { adaptation, apply, D65_XY, RGB_TO_XYZ, xyToXyz } from "./color";
import type { Mat3, Vec3 } from "./types";

/** The grid of the measured tables: lightness from 0 to 100, then a* and b*, for a white of D50. */
const LIGHTNESS_STEPS = 17;
const COLOR_STEPS = 29;
const COLOR_LIMIT = 168;
export const TABLE_VALUES = LIGHTNESS_STEPS * COLOR_STEPS ** 2 * 3;
/** How numbers of 16 bits stand for values between -4 and 4. */
const VALUE_OFFSET = -4;
const VALUE_STEP = 1 / 8192;
const D50: Vec3 = [0.96422, 1, 0.82521];
const ADOBE_GAMMA = 563 / 256;
const ADOBE_TO_RGB: Mat3 = [1.398357, -0.398357, 0, 0, 1, 0, 0, -0.042929, 1.042929];
const TO_D50 = adaptation(xyToXyz(D65_XY), D50, "cat02");

function toLab(light: Vec3): Vec3 {
  const xyz = apply(TO_D50, apply(RGB_TO_XYZ.srgb, light));
  const [x, y, z] = xyz.map((value, k) => {
    const share = value / D50[k]!;

    return share > 216 / 24389 ? Math.cbrt(share) : ((24389 / 27) * share + 16) / 116;
  }) as Vec3;

  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** The colour that the camera shows for a colour of the scene, both in linear Rec. 709. */
export function tableColor(table: Uint16Array, light: Vec3): Vec3 {
  const [l, a, b] = toLab(light);
  const position = [
    (l / 100) * (LIGHTNESS_STEPS - 1),
    ...[a, b].map((value) => ((value / COLOR_LIMIT + 1) / 2) * (COLOR_STEPS - 1)),
  ].map((value, axis) =>
    Math.min(Math.max(value, 0), (axis === 0 ? LIGHTNESS_STEPS : COLOR_STEPS) - 1.0001),
  );
  const low = position.map(Math.floor);
  const shown: Vec3 = [0, 0, 0];

  for (let corner = 0; corner < 8; corner++) {
    const bits = [corner & 1, (corner >> 1) & 1, corner >> 2];
    const [row, column, layer] = bits.map((bit, axis) => low[axis]! + bit) as Vec3;
    const weight = bits.reduce((total, bit, axis) => {
      const part = position[axis]! - low[axis]!;

      return total * (bit ? part : 1 - part);
    }, 1);
    const node = ((row * COLOR_STEPS + column) * COLOR_STEPS + layer) * 3;

    for (const k of [0, 1, 2]) {
      shown[k]! += weight * (table[node + k]! * VALUE_STEP + VALUE_OFFSET);
    }
  }

  // The tables give Adobe RGB. Cut off what a normal screen cannot show, as the camera does.
  const adobe = shown.map((value) => Math.min(Math.max(value, 0), 1) ** ADOBE_GAMMA) as Vec3;

  return apply(ADOBE_TO_RGB, adobe).map((value) => Math.min(Math.max(value, 0), 1)) as Vec3;
}
