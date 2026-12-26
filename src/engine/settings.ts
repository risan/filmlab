import { formatCurve, parseCurve } from "./curves";

/** Colours that the mixer changes one by one. */
export const MIX_COLORS = [
  "Red",
  "Orange",
  "Yellow",
  "Green",
  "Aqua",
  "Blue",
  "Purple",
  "Magenta",
] as const;
export type MixColor = (typeof MIX_COLORS)[number];
type MixKey = `mix${MixColor}${"Hue" | "Saturation" | "Lightness"}`;

/** Parts of the picture that can get a colour of their own. */
export const TONES = ["Shadows", "Midtones", "Highlights"] as const;
export type Tone = (typeof TONES)[number];
type ToneKey = `tone${Tone}${"Hue" | "Amount" | "Lightness"}`;

export const CURVE_KEYS = ["curve", "curveRed", "curveGreen", "curveBlue"] as const;
export type CurveKey = (typeof CURVE_KEYS)[number];

/** The whole look of a photo. Every value is a plain number or string, so a preset is just JSON. */
export interface Settings
  extends Record<MixKey, number>, Record<ToneKey, number>, Record<CurveKey, string> {
  film: string;
  strength: number;
  brightness: number;
  contrast: number;
  highlights: number;
  shadows: number;
  saturation: number;
  warmth: number;
  grain: number;

  flatten: number;
  tint: number;
  lights: number;

  filmExposure: number;
  development: number;
  redSpeed: number;
  greenSpeed: number;
  blueSpeed: number;
  couplers: number;
  couplerRadius: number;

  paper: string;
  shadowContrast: number;
  highlightContrast: number;
  filterCyan: number;
  filterMagenta: number;
  filterYellow: number;
  preflash: number;

  grainSize: number;
  grainColor: number;
  halation: number;
  halationSize: number;
  halationWarmth: number;
  /** Light spread inside the film. Below zero it sharpens instead. */
  softness: number;
  format: string;

  levels: number;

  whites: number;
  blacks: number;
  vibrance: number;
  /** Positive gives the highlights more room, negative the shadows. */
  toneBalance: number;
  clarity: number;
  /** Below zero the corners get darker, above it lighter. */
  vignette: number;
  vignetteSize: number;
  /** Light that got into the camera. */
  leak: number;
  /** Where it comes in: a share of the way around the picture, from the right side on, clockwise. */
  leakPlace: number;
  /** Specks, hairs and scratches on the film while it is scanned. */
  dust: number;
}

/** The same value for a list of settings. */
const all = <K extends string, V>(keys: K[], value: V): Record<K, V> =>
  Object.fromEntries(keys.map((key) => [key, value])) as Record<K, V>;
const MIX_KEYS = MIX_COLORS.flatMap((color) => [
  `mix${color}Hue` as const,
  `mix${color}Saturation` as const,
  `mix${color}Lightness` as const,
]);
/** What only makes sense for a picture with colours. */
export const MIXER_KEYS: NumericKey[] = [...MIX_KEYS, "vibrance"];

export type NumericKey = {
  [K in keyof Settings]: Settings[K] extends number ? K : never;
}[keyof Settings];

export const AUTO_PAPER = "auto";

export const DEFAULTS: Settings = {
  film: "kodak_portra_400",
  strength: 100,
  brightness: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  saturation: 0,
  warmth: 0,
  grain: 100,

  flatten: 100,
  tint: 0,
  lights: 0,

  filmExposure: 0,
  development: 100,
  redSpeed: 0,
  greenSpeed: 0,
  blueSpeed: 0,
  couplers: 100,
  couplerRadius: 20,

  paper: AUTO_PAPER,
  shadowContrast: 0,
  highlightContrast: 0,
  filterCyan: 0,
  filterMagenta: 0,
  filterYellow: 0,
  preflash: 0,

  grainSize: 100,
  grainColor: 50,
  halation: 100,
  halationSize: 100,
  halationWarmth: 0,
  softness: 100,
  format: "35mm",

  levels: 50,

  whites: 0,
  blacks: 0,
  ...all([...CURVE_KEYS], ""),
  vibrance: 0,
  ...all(MIX_KEYS, 0),
  ...all(
    TONES.map((tone) => `tone${tone}Hue` as const),
    0,
  ),
  ...all(
    TONES.map((tone) => `tone${tone}Amount` as const),
    0,
  ),
  ...all(
    TONES.map((tone) => `tone${tone}Lightness` as const),
    0,
  ),
  toneBalance: 0,
  clarity: 0,
  vignette: 0,
  vignetteSize: 50,
  leak: 0,
  leakPlace: 0,
  dust: 0,
};

/** Frame width in millimetres along the long edge of the photo. */
export const FORMATS: Record<string, { width: number }> = {
  half: { width: 24 },
  "35mm": { width: 36 },
  "645": { width: 56 },
  "67": { width: 70 },
  "4x5": { width: 120 },
  super16: { width: 12.5 },
};

export interface Range {
  min: number;
  max: number;
  step: number;
}

const BOTH_WAYS: Range = { min: -100, max: 100, step: 1 };

export const RANGES: Record<NumericKey, Range> = {
  strength: { min: 0, max: 100, step: 1 },
  brightness: { min: -2, max: 2, step: 0.05 },
  contrast: { min: -100, max: 100, step: 1 },
  highlights: { min: -100, max: 100, step: 1 },
  shadows: { min: -100, max: 100, step: 1 },
  saturation: { min: -100, max: 100, step: 1 },
  warmth: { min: -100, max: 100, step: 1 },
  grain: { min: 0, max: 300, step: 5 },
  flatten: { min: 0, max: 100, step: 1 },
  tint: { min: -100, max: 100, step: 1 },
  lights: { min: 0, max: 4, step: 0.1 },
  filmExposure: { min: -3, max: 5, step: 0.1 },
  development: { min: 60, max: 160, step: 1 },
  redSpeed: { min: -1, max: 1, step: 0.02 },
  greenSpeed: { min: -1, max: 1, step: 0.02 },
  blueSpeed: { min: -1, max: 1, step: 0.02 },
  couplers: { min: 0, max: 200, step: 1 },
  couplerRadius: { min: 0, max: 60, step: 1 },
  shadowContrast: { min: -100, max: 100, step: 1 },
  highlightContrast: { min: -100, max: 100, step: 1 },
  filterCyan: { min: -40, max: 40, step: 0.5 },
  filterMagenta: { min: -40, max: 40, step: 0.5 },
  filterYellow: { min: -40, max: 40, step: 0.5 },
  preflash: { min: 0, max: 100, step: 1 },
  grainSize: { min: 50, max: 300, step: 5 },
  grainColor: { min: 0, max: 100, step: 1 },
  halation: { min: 0, max: 400, step: 5 },
  halationSize: { min: 25, max: 400, step: 5 },
  halationWarmth: { min: -100, max: 100, step: 1 },
  softness: { min: -200, max: 400, step: 5 },
  levels: { min: 0, max: 100, step: 1 },
  whites: BOTH_WAYS,
  blacks: BOTH_WAYS,
  vibrance: BOTH_WAYS,
  ...all(MIX_KEYS, BOTH_WAYS),
  ...all(
    TONES.map((tone) => `tone${tone}Hue` as const),
    { min: 0, max: 360, step: 1 },
  ),
  ...all(
    TONES.map((tone) => `tone${tone}Amount` as const),
    { min: 0, max: 100, step: 1 },
  ),
  ...all(
    TONES.map((tone) => `tone${tone}Lightness` as const),
    BOTH_WAYS,
  ),
  toneBalance: BOTH_WAYS,
  clarity: BOTH_WAYS,
  vignette: BOTH_WAYS,
  vignetteSize: { min: 0, max: 100, step: 1 },
  leak: { min: 0, max: 100, step: 1 },
  leakPlace: { min: 0, max: 100, step: 1 },
  dust: { min: 0, max: 100, step: 1 },
};

/** Sliders that start lower than in the first version of Film Lab, where these positions looked weaker. */
const FIRST_DEFAULTS = { levels: 100, grainColor: 100 };

/** Settings saved by the first version. What nobody had changed follows the defaults of today. */
export function fromFirstVersion(settings: Settings): Settings {
  const result = { ...settings };

  for (const key of ["levels", "grainColor"] as const) {
    if (settings[key] === FIRST_DEFAULTS[key]) {
      result[key] = DEFAULTS[key];
    }
  }

  return result;
}

/** Reads settings from an untrusted source such as an imported file or old saved data. */
export function sanitizeSettings(
  input: unknown,
  films: ReadonlySet<string>,
  papers: ReadonlySet<string>,
): Settings {
  const result = { ...DEFAULTS };

  if (typeof input !== "object" || input === null) {
    return result;
  }

  const source = input as Record<string, unknown>;

  for (const key of Object.keys(RANGES) as NumericKey[]) {
    const value = source[key];

    if (typeof value === "number" && Number.isFinite(value)) {
      result[key] = Math.min(RANGES[key].max, Math.max(RANGES[key].min, value));
    }
  }

  for (const key of CURVE_KEYS) {
    const curve = source[key];

    if (typeof curve === "string") {
      result[key] = formatCurve(parseCurve(curve));
    }
  }

  if (typeof source.film === "string" && films.has(source.film)) {
    result.film = source.film;
  }

  if (typeof source.paper === "string" && papers.has(source.paper)) {
    result.paper = source.paper;
  }

  if (typeof source.format === "string" && Object.hasOwn(FORMATS, source.format)) {
    result.format = source.format;
  }

  return result;
}
