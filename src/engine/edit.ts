/** The changes that are made to the finished picture, prepared for the graphics card. */
import { decodeSrgb, oklabMatrices, RGB_TO_XYZ, apply, multiply } from "./color";
import { curveFunction, parseCurve } from "./curves";
import {
  CURVE_KEYS,
  MIX_COLORS,
  MIXER_KEYS,
  TONES,
  type MixColor,
  type NumericKey,
  type Settings,
} from "./settings";
import type { Vec3 } from "./types";

export const EDIT_CURVE_SIZE = 1024;

const TONE_KEYS: NumericKey[] = TONES.flatMap(
  (tone) => [`tone${tone}Amount`, `tone${tone}Lightness`] as const,
);
const CURVE_INPUTS = ["whites", "blacks", ...CURVE_KEYS] as const;

/** Settings that only change this last step. */
export const EDIT_KEYS: (keyof Settings)[] = [
  ...CURVE_INPUTS,
  ...MIXER_KEYS,
  ...TONES.map((tone) => `tone${tone}Hue` as const),
  ...TONE_KEYS,
  "toneBalance",
  "clarity",
  "vignette",
  "vignetteSize",
  "dust",
];

export const usesCurves = (settings: Settings): boolean =>
  CURVE_INPUTS.some((key) => settings[key]);
export const usesMixer = (settings: Settings): boolean => MIXER_KEYS.some((key) => settings[key]);
export const usesTones = (settings: Settings): boolean => TONE_KEYS.some((key) => settings[key]);

export const curvesKey = (settings: Settings): string =>
  CURVE_INPUTS.map((key) => settings[key]).join("|");

/** One row of RGBA values: what each channel becomes. */
export function editCurves(settings: Settings): Float32Array<ArrayBuffer> {
  const [all, ...channels] = CURVE_KEYS.map((key) => curveFunction(parseCurve(settings[key])));
  const blacks = settings.blacks / 100;
  const whites = settings.whites / 100;
  const row = new Float32Array(EDIT_CURVE_SIZE * 4);

  for (let i = 0; i < EDIT_CURVE_SIZE; i++) {
    const x = i / (EDIT_CURVE_SIZE - 1);
    // With a fifth at the ends, both curves still rise everywhere.
    const ends = x + 0.2 * (blacks * (1 - x) ** 4 + whites * x ** 4);
    const value = all!(Math.min(1, Math.max(0, ends)));
    channels.forEach((channel, k) => {
      row[i * 4 + k] = channel(value);
    });
  }

  return row;
}

/** Hues of the mixer colours in OkLab, in degrees: where people see that colour at its purest. */
export const MIX_HUES: Record<MixColor, number> = {
  Red: 27,
  Orange: 58,
  Yellow: 105,
  Green: 142,
  Aqua: 195,
  Blue: 255,
  Purple: 300,
  Magenta: 345,
};
/** Degrees that a colour turns at the end of its hue slider. */
const HUE_REACH = 30;

/** Three values for each colour: hue in radians, saturation and lightness from -1 to 1. */
export function mixerValues(settings: Settings): Float32Array {
  return Float32Array.from(
    MIX_COLORS.flatMap((color) => [
      (settings[`mix${color}Hue`] / 100) * ((HUE_REACH * Math.PI) / 180),
      settings[`mix${color}Saturation`] / 100,
      settings[`mix${color}Lightness`] / 100,
    ]),
  );
}

/** Strongest tint in OkLab. */
const TONE_REACH = 0.12;
const TONE_LIGHT = 0.15;

/** For shadows, middle tones and highlights: how much to add to a, b and the lightness in OkLab. */
export function toneValues(settings: Settings): Float32Array {
  return Float32Array.from(
    TONES.flatMap((tone) => {
      const hue = (settings[`tone${tone}Hue`] * Math.PI) / 180;
      const amount = (settings[`tone${tone}Amount`] / 100) * TONE_REACH;

      return [
        amount * Math.cos(hue),
        amount * Math.sin(hue),
        (settings[`tone${tone}Lightness`] / 100) * TONE_LIGHT,
      ];
    }),
  );
}

/** Below this strength in OkLab nobody can say which colour it is. */
const COLORLESS = 0.02;

/** The mixer colour that changes a screen colour (0 to 1) the most, or nothing for a gray. */
export function mixColorOf(rgb: Vec3): MixColor | undefined {
  const { toLms, toLab } = oklabMatrices();
  const lms = apply(multiply(toLms, RGB_TO_XYZ.srgb), rgb.map(decodeSrgb) as Vec3);
  const [, a, b] = apply(toLab, lms.map(Math.cbrt) as Vec3);

  if (Math.hypot(a, b) < COLORLESS) {
    return undefined;
  }

  const hue = (Math.atan2(b, a) * 180) / Math.PI;
  const away = (color: MixColor) => Math.abs(((hue - MIX_HUES[color] + 540) % 360) - 180);

  return MIX_COLORS.toSorted((first, second) => away(first) - away(second))[0];
}
