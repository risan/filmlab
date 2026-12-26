import { readFileSync } from "node:fs";
import { apply, decodeSrgb, RGB_TO_XYZ } from "../../src/engine/color";
import {
  buildTables,
  couplerMatrix,
  densityMaximum,
  filmCurves,
  filmGamma,
  layerExposure,
  sampleCurve,
  type FilmCurves,
  sceneMatrix,
  usedSettings,
} from "../../src/engine/film-model";
import { DEFAULTS, type Settings } from "../../src/engine/settings";
import { FILMS, parseCore, parseFilm, STOCK_VERSION, TC_SIZE } from "../../src/engine/stocks";
import type { FilmData, Mat3, Tables, Vec3 } from "../../src/engine/types";

export const core = parseCore(readBinary("core"));
export const films = new Map(FILMS.map((film) => [film.id, parseFilm(film, readBinary(film.id))]));
/** Colour tables of the size that is used while a slider moves. */
export const SMALL = 17;

export function readBinary(name: string): ArrayBuffer {
  const file = readFileSync(`public/stocks/${STOCK_VERSION}/${name}.bin`);

  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
}

function halfToFloat(half: number): number {
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;
  const sign = half & 0x8000 ? -1 : 1;

  if (exponent === 0) {
    return sign * 2 ** -14 * (fraction / 1024);
  }

  return exponent === 31 ? sign * Infinity : sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

/** Exposure of the three layers for one colour in XYZ, as the exposure shader looks it up. */
function exposeLayers(film: FilmData, xyz: Vec3): Vec3 {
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

/** Film density for one colour, couplers included but without blur or grain. */
function developLayers(film: FilmData, curves: FilmCurves, matrix: Mat3, exposure: Vec3): Vec3 {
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

function lookup(tables: Tables, density: Vec3): Vec3 {
  const size = tables.lutSize;
  const position = density.map((value, k) =>
    Math.min(size - 1.0001, Math.max(0, (value / tables.densityMax[k]!) * (size - 1))),
  );
  const low = position.map(Math.floor) as Vec3;
  const part = position.map((value, k) => value - low[k]!) as Vec3;

  return [0, 1, 2].map((channel) => {
    let sum = 0;

    for (let corner = 0; corner < 8; corner++) {
      const bits = [corner & 1, (corner >> 1) & 1, corner >> 2] as Vec3;
      const weight = bits.reduce((total, bit, k) => total * (bit ? part[k]! : 1 - part[k]!), 1);
      const index = ((low[2] + bits[2]) * size + low[1] + bits[1]) * size + low[0] + bits[0];
      sum += weight * tables.lut[index * 4 + channel]!;
    }

    return sum;
  }) as Vec3;
}

export function simulate(colors: Vec3[], change: Partial<Settings>, size = SMALL): Vec3[] {
  const settings = usedSettings({ ...DEFAULTS, ...change });
  const film = films.get(settings.film)!;
  const matrix = couplerMatrix(film, settings);
  const curves = filmCurves(film, matrix, filmGamma(film.info, settings));
  const tables = buildTables(film, core, settings, size);
  const toXyz = sceneMatrix("srgb", settings);
  const ev = layerExposure(settings, tables.grayOffsetEv);

  return colors.map((color) => {
    const exposure = exposeLayers(film, apply(toXyz, color)).map(
      (value, k) => value * 2 ** ev[k]!,
    ) as Vec3;

    return lookup(tables, developLayers(film, curves, matrix, exposure));
  });
}

/** CIE Lab of an sRGB colour, for the white of the given matrix. */
export function lab(color: Vec3, toXyz = RGB_TO_XYZ.srgb): Vec3 {
  const xyz = apply(toXyz, color.map(decodeSrgb) as Vec3);
  const white = apply(toXyz, [1, 1, 1]);
  const [x, y, z] = xyz.map((value, k) => {
    const share = value / white[k]!;

    return share > 216 / 24389 ? Math.cbrt(share) : ((24389 / 27) * share + 16) / 116;
  }) as Vec3;

  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
