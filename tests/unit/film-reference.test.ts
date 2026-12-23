import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { Vec3 } from "../../src/engine/types";
import { films, simulate } from "./simulate";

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
it("covers every film", () => {
  expect(new Set(reference.cases.map((item) => item.film))).toEqual(new Set(films.keys()));
});

it.each(reference.cases)("$film on $paper $change", ({ film, paper, change, srgb }) => {
  const result = simulate(
    reference.input,
    {
      film,
      paper: paper ?? "auto",
      levels: 0,
      filmExposure: change.film_ev ?? 0,
      filterMagenta: change.magenta ?? 0,
      filterYellow: change.yellow ?? 0,
      couplers: (change.couplers ?? 1) * 100,
      // The reference develops CineStill like the cine film it is made from, so undo our stronger development.
      development: film === "cinestill_800t" ? 100 / 1.1 : 100,
    },
    33,
  );
  const errors = result.flatMap((color, i) =>
    color.map((value, k) => Math.abs(value - srgb[i]![k]!) * 255),
  );
  expect(errors.reduce((sum, value) => sum + value, 0) / errors.length).toBeLessThan(1);
  expect(Math.max(...errors)).toBeLessThan(6);
});
