/**
 * The film simulation as plain math: scene light -> film layers -> dyes -> print -> screen colour.
 *
 * The model follows spektrafilm by Andrea Volpato (https://github.com/andreavolpato/spektrafilm, GPL-3.0).
 * Only the parts that work on single colours live here. They are baked into small tables; the GPU applies
 * the tables to every pixel and adds what happens between pixels (blur, halation, grain).
 */
import {
  adaptation,
  apply,
  chromaLimiter,
  D65_XY,
  encodeSrgb,
  knee,
  multiply,
  oklabMatrices,
  RGB_TO_XYZ,
  sceneWhite,
  xyToXyz,
  type SourceSpace,
} from "./color";
import { AUTO_PAPER, type Settings } from "./settings";
import { EXPOSURE_STEPS, filmInfo, GRAIN_SAMPLES, TC_SIZE, WAVELENGTHS } from "./stocks";
import type { CoreData, FilmData, FilmInfo, Mat3, PaperData, Tables, Vec3 } from "./types";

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
const TRANSMITTANCE_STEPS = 4096;

interface Traits {
  /** How strongly developed layers hold back their neighbours: rows give, columns receive. */
  couplers: Mat3;
  halation: Vec3;
  /** Sigma of the first reflection from the film base, in micrometres. */
  halationSigma: number;
  /** Contrast change from a development other than the one in the data sheet. */
  development: number;
  /** Extra exposure of light sources that the phone clipped, in stops. */
  lights: number;
}

const NEGATIVE_COUPLERS: Mat3 = [0.336, 0.353, 0.302, 0.154, 0.319, 0.353, 0.168, 0.226, 0.273];
const POSITIVE_COUPLERS: Mat3 = [0.12, 0.12, 0.06, 0.08, 0.08, 0.06, 0.06, 0.06, 0.06];
/**
 * Data sheets do not say how strong couplers are. With the values for other slide films, Velvia 50 came out
 * paler than Portra. Doubling the effect between layers gives skies and leaves the strength of Velvia 100.
 */
const VELVIA_50_COUPLERS: Mat3 = [0, 0.24, 0.12, 0.16, 0, 0.12, 0.12, 0.12, 0];
const COUPLER_SCALE: Record<string, number> = {
  fujifilm_velvia_100: 0.9,
  fujifilm_provia_100f: 1.3,
};

const HALATION: Record<FilmInfo["antihalation"], Vec3> = {
  strong: [0.015, 0.005, 0],
  weak: [0.08, 0.02, 0],
  no: [0.3, 0.1, 0.015],
};

/** Matched by eye to the red glow that CineStill is known for. */
const CINESTILL_HALATION: Vec3 = [0.42, 0.07, 0.01];

export function filmTraits(film: FilmInfo): Traits {
  const usual = film.type === "positive" ? POSITIVE_COUPLERS : NEGATIVE_COUPLERS;
  const couplers = film.id === "fujifilm_velvia_50" ? VELVIA_50_COUPLERS : usual;
  const scale = COUPLER_SCALE[film.id] ?? 1;
  const isCinestill = film.id === "cinestill_800t";

  return {
    couplers: couplers.map((value) => value * scale) as Mat3,
    halation: isCinestill ? CINESTILL_HALATION : HALATION[film.antihalation],
    // Without its black backing layer, CineStill lets light travel through the base and back.
    halationSigma: isCinestill ? 80 : film.use === "cine" ? 50 : 65,
    // CineStill sells cine film for C-41 chemistry, which develops it to a higher contrast.
    development: isCinestill ? 1.1 : 1,
    lights: isCinestill ? 3 : 0,
  };
}

export function paperFor(film: FilmInfo, settings: Settings): string | null {
  if (film.type === "positive") {
    return null;
  }

  return settings.paper === AUTO_PAPER ? film.paper : settings.paper;
}

/** Linear source RGB to XYZ as the film sees it, balanced to the light the film was made for. */
export function sceneMatrix(space: SourceSpace, film: FilmInfo, settings: Settings): Mat3 {
  const white = xyToXyz(sceneWhite(settings.warmth, settings.tint));

  return multiply(adaptation(white, xyToXyz(film.referenceXy), "cat16"), RGB_TO_XYZ[space]);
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
  const wanted = filmTraits(film.info).couplers.map(
    (value) => (value * settings.couplers) / 100,
  ) as Mat3;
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

export function halfToFloat(half: number): number {
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;
  const sign = half & 0x8000 ? -1 : 1;

  if (exponent === 0) {
    return sign * 2 ** -14 * (fraction / 1024);
  }

  return exponent === 31 ? sign * Infinity : sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

/** Exposure of the three layers for one colour in XYZ. The GPU does the same lookup for every pixel. */
export function exposeLayers(film: FilmData, xyz: Vec3): Vec3 {
  const sum = xyz[0] + xyz[1] + xyz[2];
  const x = xyz[0] / Math.max(sum, 1e-10);
  const y = xyz[1] / Math.max(sum, 1e-10);
  const u = Math.min(1, Math.max(0, (1 - x) ** 2)) * (TC_SIZE - 1);
  const v = Math.min(1, Math.max(0, y / Math.max(1 - x, 1e-10))) * (TC_SIZE - 1);
  const u0 = Math.min(TC_SIZE - 2, Math.floor(u));
  const v0 = Math.min(TC_SIZE - 2, Math.floor(v));
  const at = (i: number, j: number, k: number) =>
    halfToFloat(film.exposure[(i * TC_SIZE + j) * 3 + k]!);
  const mix = (k: number) => {
    const top = at(u0, v0, k) * (1 - (v - v0)) + at(u0, v0 + 1, k) * (v - v0);
    const bottom = at(u0 + 1, v0, k) * (1 - (v - v0)) + at(u0 + 1, v0 + 1, k) * (v - v0);

    return (top * (1 - (u - u0)) + bottom * (u - u0)) * sum;
  };

  return [mix(0), mix(1), mix(2)];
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

/** Film density for one colour, couplers included but without blur or grain. */
export function developLayers(
  film: FilmData,
  curves: FilmCurves,
  matrix: Mat3,
  exposure: Vec3,
): Vec3 {
  const top = densityMaximum(film);
  const log = exposure.map((value) => Math.log10(Math.max(value, 0) + 1e-10)) as Vec3;
  const silver = log.map((value, k) => {
    const density = sampleCurve(curves.final, value, k);

    return film.info.type === "positive" ? top[k]! - density : density;
  });

  return log.map((value, k) => {
    const inhibition =
      silver[0]! * matrix[k]! + silver[1]! * matrix[3 + k]! + silver[2]! * matrix[6 + k]!;

    return sampleCurve(curves.uninhibited, value - inhibition, k);
  }) as Vec3;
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

/** No contrast setting can make the paper darker than this. */
function paperMaximum(paper: PaperData): number {
  const layers = [0, 1, 2].map((layer) =>
    paper.amplitudes.subarray(layer * 3, layer * 3 + 3).reduce((sum, value) => sum + value, 0),
  );

  return Math.max(...layers) + 0.01;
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

interface Transmittance {
  /** Light passed per dye amount and wavelength, for each of the three dyes. */
  tables: Float32Array[];
  scale: number;
}

const transmittanceCache = new WeakMap<Float32Array, Transmittance>();

/**
 * Powers of ten are the slow part of the print, so they are looked up. `top` must be the same on every call
 * for the same dyes, because the table is kept.
 */
function transmittance(dyes: Float32Array, top: number): Transmittance {
  const known = transmittanceCache.get(dyes);

  if (known) {
    return known;
  }

  const scale = (TRANSMITTANCE_STEPS - 1) / top;
  const tables = [0, 1, 2].map((dye) => {
    const table = new Float32Array(TRANSMITTANCE_STEPS * WAVELENGTHS);

    for (let w = 0; w < WAVELENGTHS; w++) {
      const step = 10 ** (-dyes[w * 3 + dye]! / scale);
      let value = 1;

      for (let i = 0; i < TRANSMITTANCE_STEPS; i++) {
        table[i * WAVELENGTHS + w] = value;
        value *= step;
      }
    }

    return table;
  });
  const result = { tables, scale };
  transmittanceCache.set(dyes, result);

  return result;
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

  /** Same as xyz(), with table lookups. `top` is the largest dye amount that can occur. */
  fast(top: number): (c: number, m: number, y: number, out: Float64Array) => void {
    const { tables, scale } = transmittance(this.dyes, top);
    const [cyan, magenta, yellow] = tables as [Float32Array, Float32Array, Float32Array];
    const weights = this.weights;

    return (c, m, y, out) => {
      const ci = Math.round(c * scale) * WAVELENGTHS;
      const mi = Math.round(m * scale) * WAVELENGTHS;
      const yi = Math.round(y * scale) * WAVELENGTHS;
      let x = 0;
      let luminance = 0;
      let z = 0;

      for (let w = 0; w < WAVELENGTHS; w++) {
        const light = cyan[ci + w]! * magenta[mi + w]! * yellow[yi + w]!;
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

/** Scanner levels: at 100% the darkest and lightest value of the medium become pure black and white. */
function scanLevels(settings: Settings, darkest: number, lightest: number): Levels {
  const amount = settings.levels / 100;

  return { black: amount * darkest, white: 1 + amount * (lightest - 1) };
}

type ColorWriter = (xyz: Float64Array, target: Float32Array, index: number) => void;

/** Last step for one colour: scan levels, tone and saturation sliders, fit into the display's colour space. */
function displayWriter(viewer: Viewer, levels: Levels, settings: Settings): ColorWriter {
  const { toLms, toLab, fromLab, toRgb } = oklabMatrices();
  const toDisplayLms = multiply(toLms, adaptation(viewer.white, xyToXyz(D65_XY), "cat02"));
  const limit = chromaLimiter();
  const saturation = 1 + settings.saturation / 100;
  const shadows = settings.shadows / 100;
  const highlights = settings.highlights / 100;
  const range = levels.white - levels.black;

  return (xyz, target, index) => {
    const corrected = [0, 1, 2].map(
      (k) => (xyz[k]! - levels.black * viewer.white[k]!) / range,
    ) as Vec3;
    const lms = apply(toDisplayLms, corrected);
    const lab = apply(toLab, [Math.cbrt(lms[0]), Math.cbrt(lms[1]), Math.cbrt(lms[2])]);
    const before = Math.max(knee(lab[0], 0.7, 2.2), 0);
    const inverse = 1 - before;
    const lightness =
      before + 0.9 * (shadows * before * inverse ** 3 + highlights * before ** 3 * inverse);
    const scale = lightness / Math.max(lab[0], 1e-6);
    const chroma =
      Math.hypot(lab[1], lab[2]) *
      saturation *
      (shadows || highlights ? scale / (before / Math.max(lab[0], 1e-6) || 1) : 1);
    const hue = Math.atan2(lab[2], lab[1]);
    const most = Math.max(limit(lightness, hue), 1e-9);
    const fitted = knee(chroma / most, 0, 6) * most;
    const cone = apply(fromLab, [lightness, fitted * Math.cos(hue), fitted * Math.sin(hue)]);
    const rgb = apply(toRgb, [cone[0] ** 3, cone[1] ** 3, cone[2] ** 3]);
    target[index] = encodeSrgb(rgb[0]);
    target[index + 1] = encodeSrgb(rgb[1]);
    target[index + 2] = encodeSrgb(rgb[2]);
    target[index + 3] = 1;
  };
}

/** Layer exposure of a gray card, `ev` stops from middle gray. */
function grayExposure(film: FilmData, ev: number): Vec3 {
  const [x, y] = film.info.referenceXy;
  const luminance = MIDDLE_GRAY * 2 ** ev;

  return exposeLayers(film, [(luminance * x) / y, luminance, (luminance * (1 - x - y)) / y]);
}

function grayDensity(film: FilmData, curves: FilmCurves, ev: number): Vec3 {
  return grayExposure(film, ev).map((value, k) =>
    sampleCurve(curves.final, Math.log10(value + 1e-10), k),
  ) as Vec3;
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
  const levels = scanLevels(settings, viewer.xyz(top)[1], viewer.xyz([0, 0, 0])[1]);
  const grayAt = (ev: number) => viewer.xyz(grayDensity(film, curves, ev))[1];
  const target = levels.black + grayAt(0) * (levels.white - levels.black);
  const grayOffsetEv = solve(target, -3, 3, grayAt) + settings.brightness;
  const write = displayWriter(viewer, levels, settings);
  const view = viewer.fast(Math.max(...top) * DENSITY_HEADROOM);
  const lut = new Float32Array(size ** 3 * 4);
  const xyz = new Float64Array(3);
  const steps = top.map((value) => (value * DENSITY_HEADROOM) / (size - 1)) as Vec3;

  for (let y = 0, index = 0; y < size; y++) {
    for (let m = 0; m < size; m++) {
      for (let c = 0; c < size; c++, index += 4) {
        view(c * steps[0], m * steps[1], y * steps[2], xyz);
        write(xyz, lut, index);
      }
    }
  }

  return { lut, grayOffsetEv };
}

function printLut(
  film: FilmData,
  paper: PaperData,
  core: CoreData,
  curves: FilmCurves,
  settings: Settings,
  size: number,
): LutResult {
  const top = densityMaximum(film);
  const neutral = film.info.filters[paper.info.id]!;
  const light = enlargerLight(core, [
    neutral[0] + settings.filterCyan,
    neutral[1] + settings.filterMagenta,
    neutral[2] + settings.filterYellow,
  ]);

  // Exposure of the paper through a film density.
  const seen = new Float64Array(WAVELENGTHS * 3);

  for (let w = 0; w < WAVELENGTHS; w++) {
    for (let k = 0; k < 3; k++) {
      seen[w * 3 + k] = light[w]! * 10 ** -film.base[w]! * paper.sensitivity[w * 3 + k]!;
    }
  }

  const exposePaper = (density: Vec3): Vec3 => {
    const out: Vec3 = [0, 0, 0];

    for (let w = 0; w < WAVELENGTHS; w++) {
      const passed =
        10 **
        -(
          density[0] * film.dyes[w * 3]! +
          density[1] * film.dyes[w * 3 + 1]! +
          density[2] * film.dyes[w * 3 + 2]!
        );
      out[0] += passed * seen[w * 3]!;
      out[1] += passed * seen[w * 3 + 1]!;
      out[2] += passed * seen[w * 3 + 2]!;
    }

    return out;
  };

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
  const gray = exposePaper(grayDensity(film, curves, settings.filmExposure - settings.brightness));
  const baseTime = 1 / Math.cbrt(gray[0] * gray[1] * gray[2]);
  const viewer = new Viewer(core, core.lights[paper.info.light], paper.base, paper.dyes);
  const deepest = [0, 1, 2].map((k) => curve[(PRINT_STEPS - 1) * 3 + k]!) as Vec3;
  const levels = scanLevels(settings, viewer.xyz(deepest)[1], viewer.xyz([0, 0, 0])[1]);
  const grayAt = (log: number) =>
    viewer.xyz(gray.map((value, k) => paperDensity(value * baseTime * 10 ** log, k)))[1];
  const target = levels.black + grayAt(0) * (levels.white - levels.black);
  const time = baseTime * 10 ** solve(target, -1, 1, grayAt);
  const flash = exposePaper([0, 0, 0]).map(
    (value) => (value * time * settings.preflash) / 1000,
  ) as Vec3;

  const write = displayWriter(viewer, levels, settings);
  const view = viewer.fast(paperMaximum(paper));
  const lut = new Float32Array(size ** 3 * 4);
  const xyz = new Float64Array(3);
  const steps = top.map((value) => (value * DENSITY_HEADROOM) / (size - 1)) as Vec3;
  const cyan = new Float64Array(size * WAVELENGTHS);
  const magenta = new Float64Array(size * WAVELENGTHS);
  const yellow = new Float64Array(size * WAVELENGTHS);

  for (let i = 0; i < size; i++) {
    for (let w = 0; w < WAVELENGTHS; w++) {
      cyan[i * WAVELENGTHS + w] = 10 ** (-i * steps[0] * film.dyes[w * 3]!);
      magenta[i * WAVELENGTHS + w] = 10 ** (-i * steps[1] * film.dyes[w * 3 + 1]!);
      yellow[i * WAVELENGTHS + w] = 10 ** (-i * steps[2] * film.dyes[w * 3 + 2]!);
    }
  }

  const partial = new Float64Array(WAVELENGTHS * 3);

  for (let y = 0; y < size; y++) {
    for (let m = 0; m < size; m++) {
      for (let w = 0; w < WAVELENGTHS; w++) {
        const passed = yellow[y * WAVELENGTHS + w]! * magenta[m * WAVELENGTHS + w]! * time;
        partial[w * 3] = passed * seen[w * 3]!;
        partial[w * 3 + 1] = passed * seen[w * 3 + 1]!;
        partial[w * 3 + 2] = passed * seen[w * 3 + 2]!;
      }

      for (let c = 0; c < size; c++) {
        let red = flash[0];
        let green = flash[1];
        let blue = flash[2];

        for (let w = 0; w < WAVELENGTHS; w++) {
          const passed = cyan[c * WAVELENGTHS + w]!;
          red += passed * partial[w * 3]!;
          green += passed * partial[w * 3 + 1]!;
          blue += passed * partial[w * 3 + 2]!;
        }

        view(paperDensity(red, 0), paperDensity(green, 1), paperDensity(blue, 2), xyz);
        write(xyz, lut, ((y * size + m) * size + c) * 4);
      }
    }
  }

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
      const variance =
        film.grain[low * 3 + k]! * (1 - (sample - low)) +
        film.grain[(low + 1) * 3 + k]! * (sample - low);
      rows[(CURVE_SIZE * 2 + i) * 4 + k] = Math.sqrt(Math.max(variance, 0));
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
  // Slides are not printed, so their contrast slider changes the development instead.
  const slideContrast = film.type === "positive" ? contrastFactor(settings.contrast) : 1;

  return filmTraits(film).development * (settings.development / 100) * slideContrast;
}

export function buildTables(
  film: FilmData,
  core: CoreData,
  settings: Settings,
  size: number,
): Tables {
  const couplers = couplerMatrix(film, settings);
  const curves = filmCurves(film, couplers, filmGamma(film.info, settings));
  const paper = paperFor(filmInfo(settings.film), settings);
  const { lut, grayOffsetEv } = paper
    ? printLut(film, core.papers[paper]!, core, curves, settings, size)
    : slideLut(film, core, curves, settings, size);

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
