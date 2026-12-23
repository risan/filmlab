import { expect, it } from "vitest";
import { apply, decodeSrgb, RGB_TO_XYZ } from "../../src/engine/color";
import type { Vec3 } from "../../src/engine/types";
import { simulate } from "./simulate";

/**
 * Patches of a colour chart in linear sRGB, and what a Noritsu lab scanner made of them on Portra 400 at one stop
 * under, normal, and one stop over. Measured in scans from
 * https://discuss.pixls.us/t/spectral-film-simulations-from-scratch/48209/898
 */
const PATCHES: [name: string, light: Vec3, under: Vec3, normal: Vec3, over: Vec3][] = [
  ["dark skin", [0.167, 0.096, 0.079], [152, 113, 83], [171, 123, 97], [153, 112, 91]],
  ["light skin", [0.488, 0.269, 0.234], [227, 184, 166], [230, 197, 180], [230, 193, 174]],
  ["blue sky", [0.142, 0.198, 0.313], [138, 170, 185], [160, 185, 197], [145, 176, 189]],
  ["foliage", [0.133, 0.157, 0.081], [111, 133, 82], [138, 152, 100], [124, 143, 90]],
  ["blue", [0.038, 0.071, 0.28], [59, 110, 168], [74, 126, 188], [70, 117, 179]],
  ["green", [0.136, 0.286, 0.114], [96, 182, 100], [123, 199, 115], [110, 191, 108]],
  ["red", [0.35, 0.06, 0.065], [227, 106, 80], [236, 108, 91], [231, 96, 81]],
  ["yellow", [0.712, 0.504, 0.031], [243, 222, 99], [246, 232, 123], [249, 231, 111]],
  ["white", [0.789, 0.774, 0.753], [235, 234, 229], [240, 239, 235], [239, 238, 233]],
  ["gray", [0.192, 0.19, 0.187], [158, 158, 145], [175, 173, 163], [160, 164, 152]],
];

/** CIE Lab for D65. */
function lab(color: Vec3): Vec3 {
  const xyz = apply(RGB_TO_XYZ.srgb, color.map(decodeSrgb) as Vec3);
  const white = apply(RGB_TO_XYZ.srgb, [1, 1, 1]);
  const [x, y, z] = xyz.map((value, k) => {
    const share = value / white[k]!;

    return share > 216 / 24389 ? Math.cbrt(share) : ((24389 / 27) * share + 16) / 116;
  }) as Vec3;

  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

// The filters are the brightness and colour balance that the lab chose for each scan.
it.each([
  { scan: 2, filmExposure: -1, filterCyan: 7, filterMagenta: 9, filterYellow: 4, limit: 6 },
  { scan: 3, filmExposure: 0, filterCyan: 14, filterMagenta: 14, filterYellow: 9, limit: 4 },
  { scan: 4, filmExposure: 1, filterCyan: 8, filterMagenta: 10, filterYellow: 5, limit: 4 },
])("scans a colour chart like a real lab, at $filmExposure EV", ({ scan, limit, ...change }) => {
  const ours = simulate(
    PATCHES.map((patch) => patch[1]),
    { film: "kodak_portra_400", ...change },
  );
  const errors = PATCHES.map((patch, i) => {
    const real = lab((patch[scan] as Vec3).map((value) => value / 255) as Vec3);

    return Math.hypot(...lab(ours[i]!).map((value, k) => value - real[k]!));
  });
  expect(errors.reduce((sum, error) => sum + error, 0) / errors.length).toBeLessThan(limit);
});
