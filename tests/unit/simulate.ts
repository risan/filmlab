import { readFileSync } from "node:fs";
import { apply } from "../../src/engine/color";
import {
  buildTables,
  couplerMatrix,
  developLayers,
  exposeLayers,
  filmCurves,
  filmGamma,
  layerExposure,
  sceneMatrix,
} from "../../src/engine/film-model";
import { DEFAULTS, type Settings } from "../../src/engine/settings";
import { FILMS, parseCore, parseFilm, STOCK_VERSION } from "../../src/engine/stocks";
import type { Tables, Vec3 } from "../../src/engine/types";

export const core = parseCore(readBinary("core"));
export const films = new Map(FILMS.map((film) => [film.id, parseFilm(film, readBinary(film.id))]));
/** Colour tables of the size that is used while a slider moves. */
export const SMALL = 17;

export function readBinary(name: string): ArrayBuffer {
  const file = readFileSync(`public/stocks/${STOCK_VERSION}/${name}.bin`);

  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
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
  const settings = { ...DEFAULTS, ...change };
  const film = films.get(settings.film)!;
  const matrix = couplerMatrix(film, settings);
  const curves = filmCurves(film, matrix, filmGamma(film.info, settings));
  const tables = buildTables(film, core, settings, size);
  const toXyz = sceneMatrix("srgb", film.info, settings);
  const ev = layerExposure(settings, tables.grayOffsetEv);

  return colors.map((color) => {
    const exposure = exposeLayers(film, apply(toXyz, color)).map(
      (value, k) => value * 2 ** ev[k]!,
    ) as Vec3;

    return lookup(tables, developLayers(film, curves, matrix, exposure));
  });
}
