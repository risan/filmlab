import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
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
import { apply, decodeSrgb, encodeSrgb, oklabMatrices, RGB_TO_XYZ } from "../../src/engine/color";
import { DEFAULTS, RANGES, type Settings } from "../../src/engine/settings";
import {
  FILMS,
  filmInfo,
  PAPERS,
  parseCore,
  parseFilm,
  STOCK_VERSION,
} from "../../src/engine/stocks";
import type { Tables, Vec3 } from "../../src/engine/types";

interface ReferenceCase {
  film: string;
  paper: string | null;
  change: { film_ev?: number; magenta?: number; yellow?: number; couplers?: number };
  srgb: Vec3[];
}

const reference = JSON.parse(readFileSync("tests/fixtures/reference.json", "utf8")) as {
  input: Vec3[];
  cases: ReferenceCase[];
};
const core = parseCore(readBinary("core"));

function readBinary(name: string): ArrayBuffer {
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

function simulate(colors: Vec3[], settings: Settings, size = 33): Vec3[] {
  const film = parseFilm(filmInfo(settings.film), readBinary(settings.film));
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

describe("film model against spektrafilm", () => {
  for (const item of reference.cases) {
    const label = `${item.film} on ${item.paper ?? "slide"} ${JSON.stringify(item.change)}`;

    it(label, () => {
      // The reference develops CineStill like the cine film it is made from, so undo our stronger development.
      const development = item.film === "cinestill_800t" ? 1 / 1.1 : 1;
      const result = simulate(reference.input, {
        ...DEFAULTS,
        film: item.film,
        paper: item.paper ?? "auto",
        levels: 0,
        filmExposure: item.change.film_ev ?? 0,
        filterMagenta: item.change.magenta ?? 0,
        filterYellow: item.change.yellow ?? 0,
        couplers: (item.change.couplers ?? 1) * 100,
        development: development * 100,
      });
      const errors = result.flatMap((color, i) =>
        color.map((value, k) => Math.abs(value - item.srgb[i]![k]!) * 255),
      );
      const mean = errors.reduce((sum, value) => sum + value, 0) / errors.length;
      const worst = Math.max(...errors);
      console.info(`${label}: mean ${mean.toFixed(2)}, worst ${worst.toFixed(2)} of 255`);
      expect(mean).toBeLessThan(1);
      expect(worst).toBeLessThan(6);
    });
  }
});

describe("film model behaviour", () => {
  it("is compared with spektrafilm for every film", () => {
    expect(new Set(reference.cases.map((item) => item.film))).toEqual(
      new Set(FILMS.map((film) => film.id)),
    );
  });

  it("gives the same colours no matter which settings were used before", () => {
    const film = parseFilm(filmInfo("kodak_portra_400"), readBinary("kodak_portra_400"));
    const flat = { contrast: -100, shadowContrast: -100, highlightContrast: -100 };
    const strong = { contrast: 100, shadowContrast: 100, highlightContrast: 100 };

    for (const paper of PAPERS.map((item) => item.id)) {
      const settings = { ...DEFAULTS, paper };
      const fresh = buildTables(film, parseCore(readBinary("core")), settings, 17).lut;
      const used = parseCore(readBinary("core"));
      buildTables(film, used, { ...settings, ...flat }, 17);
      buildTables(film, used, { ...settings, ...strong }, 17);
      const { lut } = buildTables(film, used, settings, 17);
      expect(lut.every(Number.isFinite), paper).toBe(true);
      expect(lut, paper).toEqual(fresh);
    }
  });

  it("refuses film data of the wrong size", () => {
    const info = filmInfo("kodak_portra_400");
    expect(() => parseFilm(info, readBinary("kodak_portra_400").slice(0, -4))).toThrow(
      "wrong size",
    );
  });

  const gray: Vec3 = [0.184, 0.184, 0.184];

  it("keeps middle gray neutral and in place on every film, with and without scan levels", () => {
    for (const film of new Set(reference.cases.map((item) => item.film))) {
      for (const levels of [0, 100]) {
        const [result] = simulate([gray], { ...DEFAULTS, film, levels });
        const spread = Math.max(...result!) - Math.min(...result!);
        expect(spread, `${film} levels ${levels}`).toBeLessThan(0.025);
        expect(Math.abs(result![1] - encodeSrgb(0.184)), `${film} levels ${levels}`).toBeLessThan(
          0.03,
        );
      }
    }
  });

  it("brightens by about one stop per step of the brightness slider", () => {
    for (const film of ["kodak_portra_400", "fujifilm_velvia_50"]) {
      const [plain, bright] = [0, 1].map(
        (brightness) => simulate([gray], { ...DEFAULTS, film, brightness })[0]![1],
      );
      const [stop] = simulate([[0.368, 0.368, 0.368]], { ...DEFAULTS, film });
      expect(bright!).toBeGreaterThan(plain!);
      expect(Math.abs(bright! - stop![1])).toBeLessThan(0.03);
    }
  });

  it("never makes a lighter gray darker, also with the strongest couplers and development", () => {
    const ramp = Array.from({ length: 40 }, (_, i): Vec3 => {
      const value = 0.002 * 1.17 ** i;

      return [value, value, value];
    });

    for (const { id } of FILMS) {
      const settings = {
        ...DEFAULTS,
        film: id,
        couplers: 200,
        development: RANGES.development.max,
      };
      const light = simulate(ramp, settings, 17).map((color) => color[1]);

      for (let i = 1; i < light.length; i++) {
        expect(light[i]! - light[i - 1]!, `${id} step ${i}`).toBeGreaterThan(-0.004);
      }
    }
  });

  it("gives Velvia 50 the strong leaves and skies of Velvia 100", () => {
    const { toLms, toLab } = oklabMatrices();
    const strength = (film: string, color: Vec3) => {
      const [result] = simulate([color], { ...DEFAULTS, film });
      const lms = apply(toLms, apply(RGB_TO_XYZ.srgb, result!.map(decodeSrgb) as Vec3));
      const lab = apply(toLab, lms.map(Math.cbrt) as Vec3);

      return Math.hypot(lab[1], lab[2]);
    };
    const leaves: Vec3 = [0.095, 0.15, 0.056];
    const sky: Vec3 = [0.122, 0.195, 0.337];

    for (const color of [leaves, sky]) {
      const velvia50 = strength("fujifilm_velvia_50", color);
      expect(velvia50 / strength("fujifilm_velvia_100", color)).toBeGreaterThan(0.95);
      expect(velvia50 / strength("fujifilm_provia_100f", color)).toBeGreaterThan(1.25);
    }
  });

  it("removes all colour at zero saturation", () => {
    for (const color of simulate(reference.input, { ...DEFAULTS, saturation: -100 })) {
      expect(Math.max(...color) - Math.min(...color)).toBeLessThan(0.01);
    }
  });
});
