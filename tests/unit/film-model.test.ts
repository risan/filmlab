import { describe, expect, it } from "vitest";
import { apply, decodeSrgb, encodeSrgb, oklabMatrices, RGB_TO_XYZ } from "../../src/engine/color";
import { buildTables, filmTraits, filmWidth } from "../../src/engine/film-model";
import { tileMargin } from "../../src/engine/gl/renderer";
import { DEFAULTS, RANGES } from "../../src/engine/settings";
import { FILMS, LAB_SCAN, PAPERS, parseCore, parseFilm } from "../../src/engine/stocks";
import type { Vec3 } from "../../src/engine/types";
import { core, films, readBinary, simulate, SMALL } from "./simulate";

const PORTRA = films.get("kodak_portra_400")!;
const grays = (...values: number[]) => values.map((value): Vec3 => [value, value, value]);

describe("film model behaviour", () => {
  it.each(FILMS)("$name keeps gray neutral, in place and in order", ({ id }) => {
    const [middle] = simulate(grays(0.184), { film: id });
    expect(Math.max(...middle!) - Math.min(...middle!)).toBeLessThan(0.026);
    expect(Math.abs(middle![1] - encodeSrgb(0.184))).toBeLessThan(0.04);

    // Also with the strongest settings, more light never makes a gray darker.
    const ramp = grays(...Array.from({ length: 40 }, (_, i) => 0.002 * 1.17 ** i));
    const strongest = { film: id, couplers: 200, development: RANGES.development.max };
    const light = simulate(ramp, strongest).map((color) => color[1]);
    const steps = light.slice(1).map((value, i) => value - light[i]!);
    expect(Math.min(...steps)).toBeGreaterThan(-0.004);
  });

  it("gives the same colours no matter which settings were used before", () => {
    const flat = { contrast: -100, shadowContrast: -100, highlightContrast: -100 };
    const strong = { contrast: 100, shadowContrast: 100, highlightContrast: 100 };

    for (const { id: paper } of PAPERS) {
      const settings = { ...DEFAULTS, paper };
      const fresh = buildTables(PORTRA, parseCore(readBinary("core")), settings, SMALL).lut;
      buildTables(PORTRA, core, { ...settings, ...flat }, SMALL);
      buildTables(PORTRA, core, { ...settings, ...strong }, SMALL);
      const { lut } = buildTables(PORTRA, core, settings, SMALL);
      expect(lut.every(Number.isFinite), paper).toBe(true);
      expect(lut, paper).toEqual(fresh);
    }
  });

  it("refuses film data of the wrong size", () => {
    expect(() => parseFilm(PORTRA.info, readBinary(PORTRA.info.id).slice(0, -4))).toThrow(
      "wrong size",
    );
  });

  it("brightens by about one stop per step of the brightness slider", () => {
    for (const film of ["kodak_portra_400", "fujifilm_velvia_50"]) {
      const [plain, stop] = simulate(grays(0.184, 0.368), { film });
      const [bright] = simulate(grays(0.184), { film, brightness: 1 });
      expect(bright![1]).toBeGreaterThan(plain![1]);
      expect(Math.abs(bright![1] - stop![1])).toBeLessThan(0.03);
    }
  });

  it("keeps the darkest colours of slides", () => {
    const dark = [
      [0, 4, 47],
      [0, 60, 140],
      [70, 0, 90],
    ].map((color) => color.map((value) => decodeSrgb(value / 255)) as Vec3);
    const shown = (film: string, levels: number) =>
      simulate(dark, { film, levels }).map((color) =>
        color.map((value) => Math.round(value * 255)),
      );
    expect(shown("kodak_kodachrome_64", 50)).toEqual([
      [0, 4, 45],
      [1, 30, 96],
      [47, 5, 59],
    ]);
    expect(shown("kodak_kodachrome_64", 100)).toEqual([
      [0, 7, 30],
      [1, 27, 95],
      [46, 5, 62],
    ]);
    expect(shown("fujifilm_velvia_50", 100)).toEqual([
      [0, 4, 28],
      [1, 5, 78],
      [97, 6, 92],
    ]);
    expect(shown("fujifilm_sensia_100", 100)).toEqual([
      [0, 4, 8],
      [0, 40, 111],
      [22, 5, 68],
    ]);
  });

  it("gives instant prints one size, soft detail and no halation", () => {
    const frame = { frameWidth: 3000, frameHeight: 2000 };
    const instax = { ...DEFAULTS, film: "fujifilm_instax_mini" };
    const traits = filmTraits(films.get(instax.film)!.info);
    expect(traits.halation.amount).toEqual([0, 0, 0]);
    expect(filmTraits(films.get("arri_alexa")!.info).halation.amount).toEqual([0, 0, 0]);

    // The format of the film before has no influence.
    for (const format of ["super16", "4x5"]) {
      expect(filmWidth({ ...instax, format })).toBe(62);
      expect(tileMargin({ ...instax, format }, frame)).toBe(tileMargin(instax, frame));
    }

    // On prints of the same size, its detail is much softer than that of 35 mm film.
    const portra = tileMargin({ ...DEFAULTS, couplerRadius: 0 }, frame);
    expect(tileMargin({ ...instax, couplerRadius: 0 }, frame)).toBeGreaterThan(1.5 * portra);
  });

  it("gives Velvia 50 stronger skies and reds than Provia 100F", () => {
    const { toLms, toLab } = oklabMatrices();
    const sky: Vec3 = [0.045, 0.156, 0.456];
    const red: Vec3 = [0.429, 0.037, 0.045];
    const [velvia, provia] = ["fujifilm_velvia_50", "fujifilm_provia_100f"].map((film) =>
      simulate([sky, red], { film }).map((color) => {
        const lms = apply(toLms, apply(RGB_TO_XYZ.srgb, color.map(decodeSrgb) as Vec3));
        const lab = apply(toLab, lms.map(Math.cbrt) as Vec3);

        return Math.hypot(lab[1], lab[2]);
      }),
    );

    for (const i of [0, 1]) {
      expect(velvia![i]! / provia![i]!).toBeGreaterThan(1.05);
    }
  });

  it("turns plants red and leaves the sky blue on Aerochrome", () => {
    const leaves: Vec3[] = [
      [0.1, 0.15, 0.05],
      [0.02, 0.05, 0.02],
    ];
    const sky: Vec3 = [0.11, 0.19, 0.34];
    const redFlower: Vec3 = [0.45, 0.04, 0.05];
    const film = "kodak_aerochrome_1443";
    const [leaf, darkLeaf, blue, yellow] = simulate([...leaves, sky, redFlower], { film });

    for (const [red, green, violet] of [leaf!, darkLeaf!]) {
      expect(red - Math.max(green, violet)).toBeGreaterThan(0.2);
    }

    expect(blue![2] - Math.max(blue![0], blue![1])).toBeGreaterThan(0.1);
    expect(Math.min(yellow![0], yellow![1]) - yellow![2]).toBeGreaterThan(0.3);

    // What is only a little green is no plant.
    const [plain, greenish] = simulate([...grays(0.184), [0.18, 0.19, 0.18]], { film });
    expect(greenish![0]).toBeLessThan(plain![0] + 0.02);
  });

  it("keeps black and white film gray, whatever is set for colour film", () => {
    const colors: Vec3[] = [
      [0.7, 0.2, 0.03],
      [0.05, 0.1, 0.39],
    ];
    const forColor = { redSpeed: 1, filterYellow: 40, couplers: 200, warmth: 50 };

    // Colour paper cannot print it, so its own paper is used instead.
    for (const paper of ["auto", LAB_SCAN, "kodak_portra_endura"]) {
      for (const color of simulate(colors, { film: "kodak_tri_x_400", paper, ...forColor })) {
        expect(Math.max(...color) - Math.min(...color)).toBeLessThan(0.01);
      }
    }
  });

  it("reaches full black in lab scans at every exposure, and leaves gray where it is", () => {
    for (const film of ["kodak_portra_400", "kodak_ektar_100", "kodak_tri_x_400"]) {
      for (const [filmExposure, contrast] of [
        [-3, 0],
        [-2, -100],
        [-2, 100],
        [0, 0],
        [5, -100],
        [5, 100],
      ] as const) {
        const change = { film, filmExposure, contrast, paper: LAB_SCAN, levels: 100 };
        const [black, gray] = simulate(grays(0, 0.184), change);
        expect(Math.max(...black!)).toBeLessThan(0.01);
        expect(Math.max(...gray!.map((value) => Math.abs(value - 0.5)))).toBeLessThan(0.03);
      }
    }
  });

  it("removes all colour at zero saturation", () => {
    const colors: Vec3[] = [
      [0.7, 0.2, 0.03],
      [0.05, 0.1, 0.39],
      [0.06, 0.3, 0.06],
      [2, 1.8, 1.2],
    ];

    for (const color of simulate(colors, { saturation: -100 })) {
      expect(Math.max(...color) - Math.min(...color)).toBeLessThan(0.01);
    }
  });
});
