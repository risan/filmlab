/** The whole look of a photo. Every value is a plain number or string, so a preset is just JSON. */
export interface Settings {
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
}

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
};

/** Frame width in millimetres along the long edge of the photo. */
export const FORMATS: Record<string, { name: string; width: number }> = {
  half: { name: "Half frame (24 mm)", width: 24 },
  "35mm": { name: "35mm (36 mm)", width: 36 },
  "645": { name: "120, 6×4.5 (56 mm)", width: 56 },
  "67": { name: "120, 6×7 (70 mm)", width: 70 },
  "4x5": { name: "Sheet, 4×5 (120 mm)", width: 120 },
  super16: { name: "Super 16 (12.5 mm)", width: 12.5 },
};

export interface Range {
  min: number;
  max: number;
  step: number;
}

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
