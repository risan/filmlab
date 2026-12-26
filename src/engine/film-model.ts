/**
 * The film simulation as plain math: scene light -> film layers -> dyes -> print -> screen colour.
 *
 * The model follows spektrafilm by Andrea Volpato (https://github.com/andreavolpato/spektrafilm, GPL-3.0).
 * Only the parts that work on single colours live here. They are baked into small tables; the GPU applies
 * the tables to every pixel and adds what happens between pixels (blur, halation, grain).
 */
import { tableColor } from "./camera-table";
import {
  adaptation,
  apply,
  chromaLimiter,
  D65_XY,
  decodeSrgb,
  encodeSrgb,
  knee,
  multiply,
  oklabMatrices,
  RGB_TO_XYZ,
  sceneWhite,
  xyToXyz,
  type SourceSpace,
} from "./color";
import { AUTO_PAPER, FORMATS, MIXER_KEYS, type NumericKey, type Settings } from "./settings";
import { EXPOSURE_STEPS, filmInfo, GRAIN_SAMPLES, LAB_SCAN, PAPERS, WAVELENGTHS } from "./stocks";
import type {
  CoreData,
  FilmData,
  FilmInfo,
  Mat3,
  PaperData,
  PaperInfo,
  Tables,
  Vec3,
} from "./types";

/** Reflectance of a gray card. The film data is scaled so that a card in normal light exposes each layer to 1. */
export const MIDDLE_GRAY = 0.184;
export const CURVE_SIZE = 1024;
export const LOG_EXPOSURE_MIN = -4;
export const LOG_EXPOSURE_MAX = 5;

/** Log exposure range of the film data. */
const DATA_MIN = -3;
const DATA_MAX = 4;
/** Room above the densest film value, so grain is not cut off there. */
export const DENSITY_HEADROOM = 1.06;
const PRINT_STEPS = 2048;
const PRINT_LOG_MIN = -4;
const PRINT_LOG_MAX = 4;
const PAPER_STEPS = 4096;

interface Traits {
  halation: Halation;
  /**
   * How much brighter than white lamps are, in stops, where the phone lost their light. With zero, the glow takes
   * them for white things.
   */
  lamps: number;
  /** How far light and dyes spread, compared with other films. */
  spread: number;
}

/** Light that goes through the film, bounces off its back and returns. */
export interface Halation {
  /** Share of the light that returns to each layer. */
  amount: Vec3;
  /** The spread, as two bell curves with their widths in micrometres. */
  narrow: number;
  wide: number;
  /** Share of the wide curve. Above 1, the narrow one is taken away from it, which leaves a ring. */
  wideShare: number;
}

/** Three bounces between film base and emulsion, each half as strong as the last. */
const bounces = (amount: Vec3, sigma: number): Halation => ({
  amount,
  narrow: sigma,
  wide: 1.55 * sigma,
  wideShare: 0.43,
});

/**
 * Film without a layer that swallows this light, such as CineStill. The back of a film reflects nearly nothing
 * straight back, but all light that hits it at more than 42.5 degrees. Through a base of 0.125 mm that light
 * returns at least 0.23 mm away: around each lamp lies a wide red disc with an edge. In scans of CineStill 800T,
 * the discs of street lamps reach half of their brightness 0.4 to 0.9 mm from the lamp, larger lamps only have a thin
 * edge, and a window by day has none. The strength and the light of lamps are matched to that.
 */
const NO_BACKING: Traits = {
  halation: { amount: [0.03, 0.0035, 0.00035], narrow: 150, wide: 200, wideShare: 2.2 },
  lamps: 9,
  spread: 1,
};

const NO_HALATION = bounces([0, 0, 0], 65);
/** Fujifilm gives 12 lines per millimetre for Instax. With this spread, a tenth of their contrast is left. */
const INSTANT_SPREAD = 3.6;
/** Long side of an Instax Mini picture in millimetres. The print is the film itself, so it has no other sizes. */
const INSTANT_WIDTH = 62;

export function filmTraits(film: FilmInfo): Traits {
  if (film.antihalation === "no") {
    return NO_BACKING;
  }

  if (film.type === "digital" || film.use === "instant") {
    const spread = film.use === "instant" ? INSTANT_SPREAD : 1;

    return { halation: NO_HALATION, lamps: 0, spread };
  }

  const amount: Vec3 = film.antihalation === "strong" ? [0.015, 0.005, 0] : [0.08, 0.02, 0];

  if (film.mono) {
    amount.fill(0.01);
  }

  return { halation: bounces(amount, film.use === "cine" ? 50 : 65), lamps: 0, spread: 1 };
}

/** Films come in several sizes. Instant film has one, and a digital camera has nothing that depends on it. */
export const hasFormats = (film: FilmInfo): boolean =>
  film.type !== "digital" && film.use !== "instant";

/** Long side of the picture on the film, in millimetres. */
export const filmWidth = (settings: Settings): number =>
  filmInfo(settings.film).use === "instant" ? INSTANT_WIDTH : FORMATS[settings.format]!.width;

/** What a lab does with this film when nobody asks for anything else. */
export function usualPaper(film: FilmInfo): string {
  if (film.mono) {
    return "ilford_mgrc_deluxe_grade2";
  }

  return film.use === "cine" ? "kodak_2383" : LAB_SCAN;
}

/** Papers this film can be printed on. Colour paper needs three colours, black and white paper has one layer. */
export function papersFor(film: FilmInfo): PaperInfo[] {
  return PAPERS.filter((paper) => paper.mono === film.mono);
}

/** The paper in use, LAB_SCAN when the negative is scanned instead, or null for what needs neither. */
export function paperFor(film: FilmInfo, settings: Settings): string | null {
  if (film.type !== "negative") {
    return null;
  }

  const fits =
    settings.paper === LAB_SCAN || papersFor(film).some((paper) => paper.id === settings.paper);

  return fits ? settings.paper : usualPaper(film);
}

const COLOR_CONTROLS = [
  "saturation",
  "redSpeed",
  "greenSpeed",
  "blueSpeed",
  "couplers",
  "couplerRadius",
  "grainColor",
  "halationWarmth",
] as const satisfies NumericKey[];
/** Instant film shows no grain, and its data says nothing about couplers and halation. */
const FILM_ROLL_CONTROLS = [
  "grain",
  "grainSize",
  "grainColor",
  "development",
  "couplers",
  "couplerRadius",
  "halation",
  "halationSize",
  "halationWarmth",
] as const satisfies NumericKey[];
/** What only happens to film. */
const ANALOG_CONTROLS = [
  "redSpeed",
  "greenSpeed",
  "blueSpeed",
  "softness",
  "levels",
  "leak",
  "leakPlace",
  "dust",
] as const satisfies NumericKey[];
const FILTERS = ["filterCyan", "filterMagenta", "filterYellow"] as const satisfies NumericKey[];

/** Controls without a meaning for this film and what is made of it. */
export function unusedControls(settings: Settings): Set<NumericKey> {
  const film = filmInfo(settings.film);
  const paper = paperFor(film, settings);
  const unused = new Set<NumericKey>();

  if (film.mono) {
    [...COLOR_CONTROLS, ...FILTERS, ...MIXER_KEYS].forEach((key) => unused.add(key));
  }

  if (!hasFormats(film)) {
    FILM_ROLL_CONTROLS.forEach((key) => unused.add(key));
  }

  if (film.type === "digital") {
    ANALOG_CONTROLS.forEach((key) => unused.add(key));
  }

  if (paper === null || paper === LAB_SCAN) {
    unused.add("preflash");
  }

  if (paper === null) {
    (["shadowContrast", "highlightContrast", ...FILTERS] as const).forEach((key) =>
      unused.add(key),
    );
  }

  return unused;
}

/**
 * The settings as the film sees them. What was set for another film and has no meaning now is neutral, so it
 * changes nothing and costs nothing.
 */
export function usedSettings(settings: Settings): Settings {
  const used = {
    ...settings,
    paper: paperFor(filmInfo(settings.film), settings) ?? AUTO_PAPER,
  };

  for (const key of unusedControls(settings)) {
    // This one is a share of the usual development.
    used[key] = key === "development" ? 100 : 0;
  }

  return used;
}

/** Linear source RGB to XYZ, balanced so that white stays white on every film. */
export function sceneMatrix(space: SourceSpace, settings: Settings): Mat3 {
  const white = xyToXyz(sceneWhite(settings.warmth, settings.tint));

  return multiply(adaptation(white, xyToXyz(D65_XY), "cat16"), RGB_TO_XYZ[space]);
}

/** Exposure of each layer in stops, before the film's own response. */
export function layerExposure(settings: Settings, grayOffsetEv: number): Vec3 {
  const base = settings.filmExposure + grayOffsetEv;

  return [base + settings.redSpeed, base + settings.greenSpeed, base + settings.blueSpeed];
}

/**
 * With this much inhibition per unit of exposure, a layer still gets denser with more light. At 1, it would
 * be held back as fast as light builds it up, and dark tones would turn over.
 */
const COUPLER_LIMIT = 0.85;

export function couplerMatrix(film: FilmData, settings: Settings): Mat3 {
  const wanted = film.info.couplers.map((value) => (value * settings.couplers) / 100) as Mat3;
  const steps = film.density.length / 3 - 1;
  let steepest = 0;

  for (let i = 0; i < steps; i++) {
    for (let layer = 0; layer < 3; layer++) {
      let rise = 0;

      for (let k = 0; k < 3; k++) {
        const change = film.density[(i + 1) * 3 + k]! - film.density[i * 3 + k]!;
        rise += Math.abs(change) * wanted[k * 3 + layer]!;
      }

      steepest = Math.max(steepest, rise);
    }
  }

  const slope = ((steepest * steps) / (DATA_MAX - DATA_MIN)) * filmGamma(film.info, settings);
  const scale = Math.min(1, COUPLER_LIMIT / Math.max(slope, 1e-6));

  return wanted.map((value) => value * scale) as Mat3;
}

/** Linear interpolation over rising positions; values outside the range keep the nearest end. */
function interpolate(
  x: number,
  positions: ArrayLike<number>,
  valueAt: (index: number) => number,
): number {
  const last = positions.length - 1;

  if (x <= positions[0]!) {
    return valueAt(0);
  }

  if (x >= positions[last]!) {
    return valueAt(last);
  }

  let low = 0;
  let high = last;

  while (high - low > 1) {
    const middle = (low + high) >> 1;

    if (positions[middle]! <= x) {
      low = middle;
    } else {
      high = middle;
    }
  }

  const span = positions[high]! - positions[low]!;
  const t = span > 0 ? (x - positions[low]!) / span : 0;

  return valueAt(low) * (1 - t) + valueAt(high) * t;
}

const DATA_EXPOSURE = Float64Array.from(
  { length: EXPOSURE_STEPS },
  (_, i) => DATA_MIN + ((DATA_MAX - DATA_MIN) * i) / (EXPOSURE_STEPS - 1),
);

export function densityMaximum(film: FilmData): Vec3 {
  const top: Vec3 = [0, 0, 0];

  for (let i = 0; i < film.density.length; i++) {
    top[i % 3] = Math.max(top[i % 3]!, film.density[i]!);
  }

  return top;
}

export interface FilmCurves {
  /** Density of a gray scale, layer by layer: what the data sheet shows. */
  final: Float32Array;
  /** The same film without coupler inhibition. */
  uninhibited: Float32Array;
}

/**
 * Published curves already include the effect of the couplers on a gray scale. To apply couplers per pixel,
 * first find the curves the film would have without them. Gamma scales the published gray scale, so gray
 * stays gray at every development.
 */
export function filmCurves(film: FilmData, matrix: Mat3, gamma: number): FilmCurves {
  const top = densityMaximum(film);
  const positive = film.info.type === "positive";
  const final = new Float32Array(CURVE_SIZE * 3);
  const uninhibited = new Float32Array(CURVE_SIZE * 3);
  const silver = (i: number, k: number) =>
    positive ? top[k]! - film.density[i * 3 + k]! : film.density[i * 3 + k]!;
  const shifted = new Float64Array(EXPOSURE_STEPS);

  for (let layer = 0; layer < 3; layer++) {
    for (let i = 0; i < EXPOSURE_STEPS; i++) {
      const inhibition =
        silver(i, 0) * matrix[layer]! +
        silver(i, 1) * matrix[3 + layer]! +
        silver(i, 2) * matrix[6 + layer]!;
      shifted[i] = DATA_EXPOSURE[i]! / gamma - inhibition;
    }

    for (let i = 0; i < CURVE_SIZE; i++) {
      const exposure =
        LOG_EXPOSURE_MIN + ((LOG_EXPOSURE_MAX - LOG_EXPOSURE_MIN) * i) / (CURVE_SIZE - 1);
      final[i * 3 + layer] = interpolate(
        exposure * gamma,
        DATA_EXPOSURE,
        (j) => film.density[j * 3 + layer]!,
      );
      uninhibited[i * 3 + layer] = interpolate(
        exposure,
        shifted,
        (j) => film.density[j * 3 + layer]!,
      );
    }
  }

  return { final, uninhibited };
}

export function sampleCurve(curve: Float32Array, logExposure: number, layer: number): number {
  const position =
    ((logExposure - LOG_EXPOSURE_MIN) / (LOG_EXPOSURE_MAX - LOG_EXPOSURE_MIN)) * (CURVE_SIZE - 1);
  const clamped = Math.min(CURVE_SIZE - 1.0001, Math.max(0, position));
  const index = Math.floor(clamped);
  const t = clamped - index;

  return curve[index * 3 + layer]! * (1 - t) + curve[(index + 1) * 3 + layer]! * t;
}

/** Standard normal distribution function, accurate to about 1e-7. */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.5 * Math.abs(z / Math.SQRT2));
  const x = z / Math.SQRT2;
  const poly =
    -x * x -
    1.26551223 +
    t *
      (1.00002368 +
        t *
          (0.37409196 +
            t *
              (0.09678418 +
                t *
                  (-0.18628806 +
                    t *
                      (0.27886807 +
                        t *
                          (-1.13520398 +
                            t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))));
  const tail = 0.5 * t * Math.exp(poly);

  return z >= 0 ? 1 - tail : tail;
}

/** Slider value of -100 to 100 as a contrast factor. */
function contrastFactor(value: number): number {
  return 2 ** (value / 125);
}

/** Paper density over log exposure. Contrast turns the curve around middle gray, like a paper grade. */
function printCurve(paper: PaperData, settings: Settings): Float32Array {
  const table = new Float32Array(PRINT_STEPS * 3);
  const overall = contrastFactor(settings.contrast);

  for (let layer = 0; layer < 3; layer++) {
    const centers = Array.from(paper.centers.subarray(layer * 3, layer * 3 + 3));
    const fastest = centers.indexOf(Math.min(...centers));

    for (let s = 0; s < 3; s++) {
      // The most sensitive grains of a paper draw the highlights; the others draw middle tones and shadows.
      const part = s === fastest ? settings.highlightContrast : settings.shadowContrast;
      const gamma = overall * contrastFactor(part);
      const center = centers[s]! / gamma;
      const sigma = Math.max(paper.sigmas[layer * 3 + s]! / gamma, 0.05);
      const amplitude = paper.amplitudes[layer * 3 + s]!;

      for (let i = 0; i < PRINT_STEPS; i++) {
        const exposure = PRINT_LOG_MIN + ((PRINT_LOG_MAX - PRINT_LOG_MIN) * i) / (PRINT_STEPS - 1);
        table[i * 3 + layer]! += amplitude * normalCdf((exposure - center) / sigma);
      }
    }
  }

  return table;
}

/**
 * Light that passes each of the three dyes, for `size` rising amounts and every wavelength. Powers of ten are
 * the slow part of a print, so they are looked up.
 */
function dyeTables(dyes: Float32Array, steps: Vec3, size: number): Float32Array[] {
  return steps.map((step, dye) => {
    const table = new Float32Array(size * WAVELENGTHS);

    for (let w = 0; w < WAVELENGTHS; w++) {
      const factor = 10 ** (-dyes[w * 3 + dye]! * step);
      let light = 1;

      for (let i = 0; i < size; i++) {
        table[i * WAVELENGTHS + w] = light;
        light *= factor;
      }
    }

    return table;
  });
}

const knownPapers = new WeakMap<PaperData, { tables: Float32Array[]; step: number }>();

/** The tables of a paper stay the same for all films and settings, so they are only made once. */
function paperTables(paper: PaperData): { tables: Float32Array[]; step: number } {
  let known = knownPapers.get(paper);

  if (!known) {
    const layers = [0, 1, 2].map((layer) =>
      paper.amplitudes.subarray(layer * 3, layer * 3 + 3).reduce((sum, value) => sum + value, 0),
    );
    // No contrast setting can make the paper darker than this.
    const step = (Math.max(...layers) + 0.01) / (PAPER_STEPS - 1);
    known = { tables: dyeTables(paper.dyes, [step, step, step], PAPER_STEPS), step };
    knownPapers.set(paper, known);
  }

  return known;
}

/** Light of the enlarger behind its cyan, magenta and yellow filters, in Kodak CC units. */
function enlargerLight(core: CoreData, cc: Vec3): Float32Array {
  const passed = cc.map((value) => 10 ** (-value / 100));

  return core.lights["TH-KG3"].map((light, w) => {
    let total = light;

    for (let k = 0; k < 3; k++) {
      total *= 1 - (1 - core.enlargerFilters[w * 3 + k]!) * (1 - passed[k]!);
    }

    return total;
  });
}

/** One viewed medium, a paper print or a slide: from dye amounts to XYZ relative to the viewing light. */
class Viewer {
  private readonly weights: Float32Array;
  readonly white: Vec3;

  constructor(
    core: CoreData,
    light: Float32Array,
    base: Float32Array,
    private readonly dyes: Float32Array,
  ) {
    let brightness = 0;

    for (let w = 0; w < WAVELENGTHS; w++) {
      brightness += light[w]! * core.cmfs[w * 3 + 1]!;
    }

    this.weights = new Float32Array(WAVELENGTHS * 3);
    this.white = [0, 0, 0];

    for (let w = 0; w < WAVELENGTHS; w++) {
      for (let k = 0; k < 3; k++) {
        const share = (light[w]! * core.cmfs[w * 3 + k]!) / brightness;
        this.white[k]! += share;
        this.weights[w * 3 + k] = share * 10 ** -base[w]!;
      }
    }
  }

  xyz(amounts: ArrayLike<number>): Vec3 {
    const out: Vec3 = [0, 0, 0];

    for (let w = 0; w < WAVELENGTHS; w++) {
      const density =
        amounts[0]! * this.dyes[w * 3]! +
        amounts[1]! * this.dyes[w * 3 + 1]! +
        amounts[2]! * this.dyes[w * 3 + 2]!;
      const light = 10 ** -density;
      out[0] += light * this.weights[w * 3]!;
      out[1] += light * this.weights[w * 3 + 1]!;
      out[2] += light * this.weights[w * 3 + 2]!;
    }

    return out;
  }

  /** Same as xyz(), for steps in the given tables instead of dye amounts. */
  lookup(tables: Float32Array[]): (c: number, m: number, y: number, out: Float64Array) => void {
    const [cyan, magenta, yellow] = tables as [Float32Array, Float32Array, Float32Array];
    const { weights } = this;

    return (c, m, y, out) => {
      let x = 0;
      let luminance = 0;
      let z = 0;

      for (let w = 0; w < WAVELENGTHS; w++) {
        const light =
          cyan[c * WAVELENGTHS + w]! * magenta[m * WAVELENGTHS + w]! * yellow[y * WAVELENGTHS + w]!;
        x += light * weights[w * 3]!;
        luminance += light * weights[w * 3 + 1]!;
        z += light * weights[w * 3 + 2]!;
      }

      out[0] = x;
      out[1] = luminance;
      out[2] = z;
    };
  }
}

/** Finds where a rising or falling function reaches a value. */
function solve(target: number, low: number, high: number, f: (x: number) => number): number {
  const rising = f(high) > f(low);

  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;

    if (f(middle) < target === rising) {
      low = middle;
    } else {
      high = middle;
    }
  }

  return (low + high) / 2;
}

interface Levels {
  black: number;
  white: number;
}

/** At 100% the darkest and lightest value of the medium become pure black and white. */
function scanLevels(settings: Settings, darkest: number, lightest: number): Levels {
  const amount = settings.levels / 100;

  return { black: amount * darkest, white: 1 + amount * (lightest - 1) };
}

type ColorWriter = (xyz: Float64Array, target: Float32Array, index: number) => void;

/** Last step for one colour: scan levels, tone and saturation sliders, fit into the display's colour space. */
function displayWriter(
  paperWhite: Vec3,
  levels: Levels,
  settings: Settings,
  /** Colour of the darkest tone, for a brightness of 1. */
  black = paperWhite,
  /** Of colours that already fit a screen. The strongest ones then stay as they are. */
  fits = false,
): ColorWriter {
  const { toLms, toLab, fromLab, toRgb } = oklabMatrices();
  const toDisplayLms = multiply(toLms, adaptation(paperWhite, xyToXyz(D65_XY), "cat02"));
  const limit = chromaLimiter();
  const saturation = 1 + settings.saturation / 100;
  const shadows = settings.shadows / 100;
  const highlights = settings.highlights / 100;
  const range = levels.white - levels.black;

  return (xyz, target, index) => {
    const corrected = [0, 1, 2].map((k) => (xyz[k]! - levels.black * black[k]!) / range) as Vec3;
    const lms = apply(toDisplayLms, corrected);
    const lab = apply(toLab, [Math.cbrt(lms[0]), Math.cbrt(lms[1]), Math.cbrt(lms[2])]);
    const before = Math.max(lab[0], 0);
    const inverse = 1 - before;
    const lightness =
      before + 0.9 * (shadows * before * inverse ** 3 + highlights * before ** 3 * inverse);
    const chroma = (Math.hypot(lab[1], lab[2]) * saturation * lightness) / Math.max(before, 1e-6);
    const hue = Math.atan2(lab[2], lab[1]);
    const most = Math.max(limit(lightness, hue), 1e-9);
    const fitted = fits ? Math.min(chroma, most) : knee(chroma / most, 0, 6) * most;
    const cone = apply(fromLab, [lightness, fitted * Math.cos(hue), fitted * Math.sin(hue)]);
    const rgb = apply(toRgb, [cone[0] ** 3, cone[1] ** 3, cone[2] ** 3]);
    target[index] = encodeSrgb(rgb[0]);
    target[index + 1] = encodeSrgb(rgb[1]);
    target[index + 2] = encodeSrgb(rgb[2]);
    target[index + 3] = 1;
  };
}

/** Density of a gray card, `ev` stops from normal exposure. */
function grayDensity(curves: FilmCurves, ev: number): Vec3 {
  return [0, 1, 2].map((layer) => sampleCurve(curves.final, ev * Math.log10(2), layer)) as Vec3;
}

interface LutResult {
  lut: Float32Array<ArrayBuffer>;
  grayOffsetEv: number;
}

function slideLut(
  film: FilmData,
  core: CoreData,
  curves: FilmCurves,
  settings: Settings,
  size: number,
): LutResult {
  const top = densityMaximum(film);
  const viewer = new Viewer(core, core.lights.D50, film.base, film.dyes);
  const darkest = viewer.xyz(top);
  const levels = scanLevels(settings, darkest[1], viewer.xyz([0, 0, 0])[1]);
  const grayAt = (ev: number) => viewer.xyz(grayDensity(curves, ev))[1];
  const target = levels.black + grayAt(0) * (levels.white - levels.black);
  const grayOffsetEv = solve(target, -3, 3, grayAt) + settings.brightness;
  // The black of an instant print is purple. Taking away gray there would make it stronger. Slides have a black so close
  // to gray that they keep the simpler way.
  const black =
    film.info.use === "instant"
      ? (darkest.map((value) => value / darkest[1]) as Vec3)
      : viewer.white;
  const write = displayWriter(viewer.white, levels, settings, black);
  const steps = top.map((value) => (value * DENSITY_HEADROOM) / (size - 1)) as Vec3;
  const view = viewer.lookup(dyeTables(film.dyes, steps, size));
  const lut = new Float32Array(size ** 3 * 4);
  const xyz = new Float64Array(3);

  for (let y = 0, index = 0; y < size; y++) {
    for (let m = 0; m < size; m++) {
      for (let c = 0; c < size; c++, index += 4) {
        view(c, m, y, xyz);
        write(xyz, lut, index);
      }
    }
  }

  return { lut, grayOffsetEv };
}

/** Of a video screen, ITU-R BT.1886. */
const VIDEO_GAMMA = 2.4;

/**
 * What a digital camera shows for the signal of each colour, in linear Rec. 709. The film data holds the signal after the
 * camera's tone curve.
 */
export function cameraPicture({ info, table }: FilmData): (signal: Vec3) => Vec3 {
  return (signal) => {
    const light = apply(info.screen!, signal.map((value) => value ** VIDEO_GAMMA) as Vec3);

    if (table) {
      return tableColor(table, light);
    }

    // No signal goes below zero, or deep blue would have a negative brightness and turn black. Screens of computers get
    // the video signal as it is, so it is read as sRGB here.
    return light.map((value) => decodeSrgb(Math.max(value, 0) ** (1 / VIDEO_GAMMA))) as Vec3;
  };
}

function cameraLut(
  film: FilmData,
  curves: FilmCurves,
  settings: Settings,
  size: number,
): LutResult {
  const show = cameraPicture(film);
  const white = xyToXyz(D65_XY);
  const write = displayWriter(white, { black: 0, white: 1 }, settings, white, !!film.table);
  const lut = new Float32Array(size ** 3 * 4);
  const target = new Float64Array(3);
  const step = DENSITY_HEADROOM / (size - 1);

  for (let b = 0, index = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++, index += 4) {
        target.set(apply(RGB_TO_XYZ.srgb, show([r * step, g * step, b * step])));
        write(target, lut, index);
      }
    }
  }

  // ARRI shows a gray card at 40% of the signal, for dark rooms. Here it gets as bright as on a slide.
  const grayAt = (ev: number) => show(grayDensity(curves, ev))[1];

  return { lut, grayOffsetEv: solve(MIDDLE_GRAY, -3, 3, grayAt) + settings.brightness };
}

/** Film as three sensors behind it see it: for each wavelength, the light that reaches them through the base. */
function behindBase(film: FilmData, sensorAt: (w: number, sensor: number) => number): Float64Array {
  return Float64Array.from(
    { length: WAVELENGTHS * 3 },
    (_, i) => sensorAt(Math.floor(i / 3), i % 3) * 10 ** -film.base[Math.floor(i / 3)]!,
  );
}

/** What the sensors get through one film density. */
function lightThrough(film: FilmData, sensors: Float64Array, density: Vec3): Vec3 {
  const out: Vec3 = [0, 0, 0];

  for (let w = 0; w < WAVELENGTHS; w++) {
    const passed =
      10 **
      -(
        density[0] * film.dyes[w * 3]! +
        density[1] * film.dyes[w * 3 + 1]! +
        density[2] * film.dyes[w * 3 + 2]!
      );
    out[0] += passed * sensors[w * 3]!;
    out[1] += passed * sensors[w * 3 + 1]!;
    out[2] += passed * sensors[w * 3 + 2]!;
  }

  return out;
}

/** The same for every density in the colour table. `write` gets the index of the entry and three amounts of light. */
function lightThroughAll(
  film: FilmData,
  sensors: Float64Array,
  size: number,
  write: (index: number, red: number, green: number, blue: number) => void,
): void {
  const steps = densityMaximum(film).map(
    (value) => (value * DENSITY_HEADROOM) / (size - 1),
  ) as Vec3;
  const [cyan, magenta, yellow] = dyeTables(film.dyes, steps, size) as [
    Float32Array,
    Float32Array,
    Float32Array,
  ];
  const partial = new Float64Array(WAVELENGTHS * 3);

  for (let y = 0; y < size; y++) {
    for (let m = 0; m < size; m++) {
      for (let w = 0; w < WAVELENGTHS; w++) {
        const passed = yellow[y * WAVELENGTHS + w]! * magenta[m * WAVELENGTHS + w]!;
        partial[w * 3] = passed * sensors[w * 3]!;
        partial[w * 3 + 1] = passed * sensors[w * 3 + 1]!;
        partial[w * 3 + 2] = passed * sensors[w * 3 + 2]!;
      }

      for (let c = 0; c < size; c++) {
        let red = 0;
        let green = 0;
        let blue = 0;

        for (let w = 0; w < WAVELENGTHS; w++) {
          const passed = cyan[c * WAVELENGTHS + w]!;
          red += passed * partial[w * 3]!;
          green += passed * partial[w * 3 + 1]!;
          blue += passed * partial[w * 3 + 2]!;
        }

        write(((y * size + m) * size + c) * 4, red, green, blue);
      }
    }
  }
}

function printLut(
  film: FilmData,
  paper: PaperData,
  core: CoreData,
  curves: FilmCurves,
  settings: Settings,
  size: number,
): LutResult {
  const neutral = film.info.filters[paper.info.id] ?? [0, 0, 0];
  const light = enlargerLight(core, [
    neutral[0] + settings.filterCyan,
    neutral[1] + settings.filterMagenta,
    neutral[2] + settings.filterYellow,
  ]);
  const layers = behindBase(film, (w, k) => light[w]! * paper.sensitivity[w * 3 + k]!);
  const curve = printCurve(paper, settings);
  const toStep = (PRINT_STEPS - 1) / (PRINT_LOG_MAX - PRINT_LOG_MIN);
  const paperDensity = (exposure: number, layer: number) => {
    const position = Math.min(
      PRINT_STEPS - 1.0001,
      Math.max(0, (Math.log10(exposure + 1e-10) - PRINT_LOG_MIN) * toStep),
    );
    const index = Math.floor(position);
    const t = position - index;

    return curve[index * 3 + layer]! * (1 - t) + curve[(index + 1) * 3 + layer]! * t;
  };

  // A longer print exposure makes the print darker, so a brighter print is timed for a darker gray card.
  const gray = lightThrough(
    film,
    layers,
    grayDensity(curves, settings.filmExposure - settings.brightness),
  );
  const baseTime = 1 / Math.cbrt(gray[0] * gray[1] * gray[2]);
  const viewer = new Viewer(core, core.lights[paper.info.light], paper.base, paper.dyes);
  const deepest = [0, 1, 2].map((k) => curve[(PRINT_STEPS - 1) * 3 + k]!) as Vec3;
  const levels = scanLevels(settings, viewer.xyz(deepest)[1], viewer.xyz([0, 0, 0])[1]);
  const grayAt = (log: number) =>
    viewer.xyz(gray.map((value, k) => paperDensity(value * baseTime * 10 ** log, k)))[1];
  const target = levels.black + grayAt(0) * (levels.white - levels.black);
  const time = baseTime * 10 ** solve(target, -1, 1, grayAt);
  const flash = lightThrough(film, layers, [0, 0, 0]).map(
    (value) => (value * time * settings.preflash) / 1000,
  ) as Vec3;

  const write = displayWriter(viewer.white, levels, settings);
  const { tables, step } = paperTables(paper);
  const view = viewer.lookup(tables);
  const lut = new Float32Array(size ** 3 * 4);
  const xyz = new Float64Array(3);
  lightThroughAll(film, layers, size, (index, red, green, blue) => {
    view(
      Math.round(paperDensity(red * time + flash[0], 0) / step),
      Math.round(paperDensity(green * time + flash[1], 1) / step),
      Math.round(paperDensity(blue * time + flash[2], 2) / step),
      xyz,
    );
    write(xyz, lut, index);
  });

  return { lut, grayOffsetEv: 0 };
}

/**
 * What a photo lab does with most negatives today: scan them. The numbers come from a colour chart on
 * Portra 400, scanned on a Noritsu at three exposures.
 */
const SCANNER = {
  /** The narrow red, green and blue light that reads the film: middle and width in nanometres. */
  lights: [660, 540, 445],
  lightWidth: 12,
  /** Each dye also takes away some of the other colours. This separates them again. Rows add up to 1. */
  matrix: [1.281, -0.43, 0.149, 0.193, 0.68, 0.127, 0.127, -0.028, 0.901] as Mat3,
  /** From density above the gray card to screen value: an S-curve with a long, soft start. */
  black: 0.032,
  white: 1.013,
  center: 0.201,
  width: 0.15,
  start: 0.485,
  /** Screen value of a gray card. */
  gray: 0.5,
};
/** Densities over which the contrast changes from that of shadows to that of highlights. */
const SCAN_TONES = 0.3;

function scanValue(density: number): number {
  const { black, white, center, width, start } = SCANNER;

  return black + (white - black) / (1 + Math.exp((center - density) / width)) ** start;
}

function scanLut(film: FilmData, curves: FilmCurves, settings: Settings, size: number): LutResult {
  const lights = behindBase(film, (w, k) =>
    Math.exp(-0.5 * ((380 + w * 5 - SCANNER.lights[k]!) / SCANNER.lightWidth) ** 2),
  );
  // The scanner evens out how much light the film got, so a brighter scan is set for a darker gray card.
  const gray = lightThrough(
    film,
    lights,
    grayDensity(curves, settings.filmExposure - settings.brightness),
  );
  const contrast = contrastFactor(settings.contrast);
  const shadows = contrast * contrastFactor(settings.shadowContrast);
  const highlights = contrast * contrastFactor(settings.highlightContrast);
  const toned = (density: number) => {
    const t = Math.min(1, Math.max(0, density / (2 * SCAN_TONES) + 0.5));

    return density * (shadows + (highlights - shadows) * t * t * (3 - 2 * t));
  };
  const separate = (light: Vec3) =>
    apply(SCANNER.matrix, light.map((value, k) => Math.log10(gray[k]! / value)) as Vec3);
  const clear = separate(lightThrough(film, lights, [0, 0, 0]));
  // Each colour has its own darkest value. It goes down to black while the gray card stays where it is.
  const channels = clear.map((density) => {
    const levelsAt = (middle: number) =>
      scanLevels(settings, scanValue(middle + toned(density)), SCANNER.white);
    const middle = solve(SCANNER.gray, -1, 1, (value) => {
      const { black, white: top } = levelsAt(value);

      return (scanValue(value) - black) / (top - black);
    });

    return { middle, ...levelsAt(middle) };
  });
  const filters = [settings.filterCyan, settings.filterMagenta, settings.filterYellow];
  const white = xyToXyz(D65_XY);
  const write = displayWriter(white, { black: 0, white: 1 }, settings);
  const lut = new Float32Array(size ** 3 * 4);
  const target = new Float64Array(3);
  lightThroughAll(film, lights, size, (index, ...light) => {
    const rgb = separate(light).map((value, k) => {
      const { middle, black, white: top } = channels[k]!;
      const screen = scanValue(middle + toned(value + filters[k]! / 100));

      return decodeSrgb(Math.min(1, Math.max(0, (screen - black) / (top - black))));
    }) as Vec3;
    target.set(apply(RGB_TO_XYZ.srgb, rgb));
    write(target, lut, index);
  });

  return { lut, grayOffsetEv: 0 };
}

/** Curves and grain for the GPU, one row per kind. */
function curveRows(film: FilmData, curves: FilmCurves): Float32Array<ArrayBuffer> {
  const rows = new Float32Array(CURVE_SIZE * 4 * 3);

  for (let i = 0; i < CURVE_SIZE; i++) {
    const sample = (i / (CURVE_SIZE - 1)) * (GRAIN_SAMPLES - 1);
    const low = Math.min(GRAIN_SAMPLES - 2, Math.floor(sample));

    for (let k = 0; k < 3; k++) {
      rows[i * 4 + k] = curves.final[i * 3 + k]!;
      rows[(CURVE_SIZE + i) * 4 + k] = curves.uninhibited[i * 3 + k]!;
      rows[(CURVE_SIZE * 2 + i) * 4 + k] =
        film.grain[low * 3 + k]! * (1 - (sample - low)) +
        film.grain[(low + 1) * 3 + k]! * (sample - low);
    }
  }

  return rows;
}

/** Settings that change the tables. All others are applied by the GPU directly. */
const TABLE_KEYS = [
  "film",
  "brightness",
  "contrast",
  "highlights",
  "shadows",
  "saturation",
  "filmExposure",
  "development",
  "couplers",
  "paper",
  "shadowContrast",
  "highlightContrast",
  "filterCyan",
  "filterMagenta",
  "filterYellow",
  "preflash",
  "levels",
] as const satisfies readonly (keyof Settings)[];

export function tablesKey(settings: Settings, size: number): string {
  return [size, ...TABLE_KEYS.map((key) => settings[key])].join("|");
}

export function filmGamma(film: FilmInfo, settings: Settings): number {
  // Only negatives are printed. For all others, the contrast slider changes the development instead.
  const slideContrast = film.type !== "negative" ? contrastFactor(settings.contrast) : 1;

  return (settings.development / 100) * slideContrast;
}

function makeLut(
  film: FilmData,
  core: CoreData,
  curves: FilmCurves,
  settings: Settings,
  size: number,
): LutResult {
  const paper = paperFor(film.info, settings);

  if (film.info.type === "digital") {
    return cameraLut(film, curves, settings, size);
  }

  if (!paper) {
    return slideLut(film, core, curves, settings, size);
  }

  return paper === LAB_SCAN
    ? scanLut(film, curves, settings, size)
    : printLut(film, core.papers[paper]!, core, curves, settings, size);
}

export function buildTables(
  film: FilmData,
  core: CoreData,
  settings: Settings,
  size: number,
): Tables {
  const couplers = couplerMatrix(film, settings);
  const curves = filmCurves(film, couplers, filmGamma(film.info, settings));
  const { lut, grayOffsetEv } = makeLut(film, core, curves, settings, size);

  return {
    key: tablesKey(settings, size),
    filmId: film.info.id,
    exposure: film.exposure,
    curves: curveRows(film, curves),
    couplers,
    lut,
    lutSize: size,
    densityMax: densityMaximum(film).map((value) => value * DENSITY_HEADROOM) as Vec3,
    grayOffsetEv,
  };
}
