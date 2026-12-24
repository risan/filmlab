import type { Mat3, Vec3 } from "./types";

export const D65_XY: [number, number] = [0.3127, 0.329];
export const D50_XY: [number, number] = [0.3457, 0.3585];

const CAT16: Mat3 = [
  0.401288, 0.650173, -0.051461, -0.250268, 1.204414, 0.045854, -0.002079, 0.048952, 0.953127,
];
const CAT02: Mat3 = [0.7328, 0.4296, -0.1624, -0.7036, 1.6975, 0.0061, 0.003, 0.0136, 0.9834];

export type SourceSpace = "srgb" | "p3" | "rec2020";

export const RGB_TO_XYZ: Record<SourceSpace, Mat3> = {
  srgb: primaries([0.64, 0.33], [0.3, 0.6], [0.15, 0.06]),
  p3: primaries([0.68, 0.32], [0.265, 0.69], [0.15, 0.06]),
  rec2020: primaries([0.708, 0.292], [0.17, 0.797], [0.131, 0.046]),
};

export const XYZ_TO_SRGB = invert(RGB_TO_XYZ.srgb);
export const SRGB_TO_P3 = multiply(invert(RGB_TO_XYZ.p3), RGB_TO_XYZ.srgb);

type Chromaticity = readonly [number, number];

function primaries(r: Chromaticity, g: Chromaticity, b: Chromaticity): Mat3 {
  const [xr, xg, xb] = [r, g, b].map((c) => xyToXyz(c)) as [Vec3, Vec3, Vec3];
  const columns: Mat3 = [xr[0], xg[0], xb[0], xr[1], xg[1], xb[1], xr[2], xg[2], xb[2]];
  const scale = apply(invert(columns), xyToXyz(D65_XY));

  return columns.map((value, i) => value * scale[i % 3]!) as Mat3;
}

export function xyToXyz([x, y]: Chromaticity): Vec3 {
  return [x / y, 1, (1 - x - y) / y];
}

export function apply(m: Mat3, [x, y, z]: Vec3): Vec3 {
  return [
    m[0] * x + m[1] * y + m[2] * z,
    m[3] * x + m[4] * y + m[5] * z,
    m[6] * x + m[7] * y + m[8] * z,
  ];
}

export function multiply(a: Mat3, b: Mat3): Mat3 {
  const out = Array.from({ length: 9 }, (_, i) => {
    const row = Math.floor(i / 3) * 3;
    const column = i % 3;

    return a[row]! * b[column]! + a[row + 1]! * b[column + 3]! + a[row + 2]! * b[column + 6]!;
  });

  return out as Mat3;
}

export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);

  return [
    (e * i - f * h) / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    (f * g - d * i) / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
}

/** Von Kries adaptation: what a colour under one white looks like under another. */
export function adaptation(from: Vec3, to: Vec3, transform: "cat16" | "cat02"): Mat3 {
  const cone = transform === "cat16" ? CAT16 : CAT02;
  const a = apply(cone, from);
  const b = apply(cone, to);
  const scale: Mat3 = [b[0] / a[0], 0, 0, 0, b[1] / a[1], 0, 0, 0, b[2] / a[2]];

  return multiply(invert(cone), multiply(scale, cone));
}

/** Chromaticity of a black body, Kang et al. 2002, valid from 1667 K to 25000 K. */
function blackBodyXy(kelvin: number): [number, number] {
  const t = 1000 / Math.min(25000, Math.max(1667, kelvin));
  const x =
    kelvin <= 4000
      ? -0.2661239 * t ** 3 - 0.234358 * t ** 2 + 0.8776956 * t + 0.17991
      : -3.0258469 * t ** 3 + 2.1070379 * t ** 2 + 0.2226347 * t + 0.24039;
  let y = 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;

  if (kelvin <= 2222) {
    y = -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683;
  } else if (kelvin <= 4000) {
    y = -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867;
  }

  return [x, y];
}

const NEUTRAL_MIRED = 1e6 / 6504;

/**
 * White point the photo is assumed to have been balanced for. Calling the light bluer than it was makes the
 * picture warmer, so positive warmth moves towards blue.
 */
export function sceneWhite(warmth: number, tint: number): [number, number] {
  const neutral = blackBodyXy(1e6 / NEUTRAL_MIRED);
  const shifted = blackBodyXy(1e6 / (NEUTRAL_MIRED - warmth * 0.7));

  return [
    D65_XY[0] + shifted[0] - neutral[0] - tint * 0.00012,
    D65_XY[1] + shifted[1] - neutral[1] + tint * 0.0003,
  ];
}

export function encodeSrgb(value: number): number {
  const v = Math.min(1, Math.max(0, value));

  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

export function decodeSrgb(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

const XYZ_TO_LMS: Mat3 = [
  0.8189330101, 0.3618667424, -0.1288597137, 0.0329845436, 0.9293118715, 0.0361456387, 0.0482003018,
  0.2643662691, 0.633851707,
];
const LMS_TO_XYZ = invert(XYZ_TO_LMS);
const LMS_TO_LAB: Mat3 = [
  0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371,
  0.7827717662, -0.808675766,
];
const LAB_TO_LMS = invert(LMS_TO_LAB);

/** Matrices from XYZ to OkLab's cone space and back to linear sRGB, merged for speed. */
export function oklabMatrices(): { toLms: Mat3; toLab: Mat3; fromLab: Mat3; toRgb: Mat3 } {
  return {
    toLms: XYZ_TO_LMS,
    toLab: LMS_TO_LAB,
    fromLab: LAB_TO_LMS,
    toRgb: multiply(XYZ_TO_SRGB, LMS_TO_XYZ),
  };
}

/** Soft limit: leaves small values alone and never lets the result pass 1. */
export function knee(value: number, threshold: number, power: number): number {
  if (value <= threshold) {
    return value;
  }

  const scale = 1 - threshold;
  const x = (value - threshold) / scale;

  return threshold + (scale * x) / (1 + x ** power) ** (1 / power);
}

const LIGHTNESS_STEPS = 64;
const HUE_STEPS = 360;
let chromaLimits: Float32Array | undefined;

/** Largest OkLab chroma that still fits sRGB, per lightness and hue. */
function chromaLimitTable(): Float32Array {
  const { fromLab, toRgb } = oklabMatrices();
  const table = new Float32Array(LIGHTNESS_STEPS * HUE_STEPS);

  for (let i = 0; i < LIGHTNESS_STEPS; i++) {
    const lightness = 0.02 + (0.98 * i) / (LIGHTNESS_STEPS - 1);

    for (let j = 0; j < HUE_STEPS; j++) {
      const hue = -Math.PI + (2 * Math.PI * j) / HUE_STEPS;
      const [ca, cb] = [Math.cos(hue), Math.sin(hue)];
      let low = 0;
      let high = 0.5;

      for (let step = 0; step < 14; step++) {
        const chroma = (low + high) / 2;
        const lms = apply(fromLab, [lightness, chroma * ca, chroma * cb]);
        const rgb = apply(toRgb, [lms[0] ** 3, lms[1] ** 3, lms[2] ** 3]);
        const fits = Math.min(...rgb) >= -1e-6 && Math.max(...rgb) <= 1 + 1e-6;

        if (fits) {
          low = chroma;
        } else {
          high = chroma;
        }
      }

      table[i * HUE_STEPS + j] = low;
    }
  }

  return table;
}

export function chromaLimiter(): (lightness: number, hue: number) => number {
  chromaLimits ??= chromaLimitTable();
  const table = chromaLimits;

  return (lightness, hue) => {
    const l = Math.min(
      LIGHTNESS_STEPS - 1.0001,
      Math.max(0, ((lightness - 0.02) / 0.98) * (LIGHTNESS_STEPS - 1)),
    );
    const h = ((hue + Math.PI) / (2 * Math.PI)) * HUE_STEPS;
    const l0 = Math.floor(l);
    const h0 = Math.floor(h);
    const lf = l - l0;
    const hf = h - h0;
    const left = h0 % HUE_STEPS;
    const right = (h0 + 1) % HUE_STEPS;
    const top = l0 * HUE_STEPS;
    const bottom = top + HUE_STEPS;

    return (
      (table[top + left]! * (1 - hf) + table[top + right]! * hf) * (1 - lf) +
      (table[bottom + left]! * (1 - hf) + table[bottom + right]! * hf) * lf
    );
  };
}
