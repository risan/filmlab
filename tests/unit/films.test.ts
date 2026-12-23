import { expect, it } from "vitest";
import { PRO, shownControls } from "../../src/controls";
import { DEFAULTS } from "../../src/engine/settings";
import { LAB_SCAN } from "../../src/engine/stocks";
import { FILM_CARDS, FILM_GROUPS, filmsIn } from "../../src/films";

it("shows every film in one group, with a name and a text of its own", () => {
  const [, ...kinds] = FILM_GROUPS;
  expect(
    kinds
      .flatMap(filmsIn)
      .map((film) => film.id)
      .toSorted(),
  ).toEqual(FILM_CARDS.map((film) => film.id).toSorted());
  expect(new Set(FILM_CARDS.map((film) => film.fullName)).size).toBe(FILM_CARDS.length);
  expect(new Set(FILM_CARDS.map((film) => film.about)).size).toBe(FILM_CARDS.length);
  expect(new Set(filmsIn("Popular").map((film) => film.id)).size).toBe(12);
});

it("shows only the sliders that do something for the film", () => {
  const shown = (film: string, paper = DEFAULTS.paper) =>
    PRO.flatMap((group) => shownControls(group.controls, { ...DEFAULTS, film, paper })).map(
      (control) => control.key,
    );
  const all = shown("kodak_portra_400", "kodak_portra_endura");
  const missing = (...choice: Parameters<typeof shown>) =>
    all.filter((key) => !shown(...choice).includes(key));

  expect(all).toHaveLength(PRO.flatMap((group) => group.controls).length);
  expect(missing("kodak_portra_400", LAB_SCAN)).toEqual(["preflash"]);
  expect(missing("fujifilm_velvia_50")).toEqual([
    "shadowContrast",
    "highlightContrast",
    "filterCyan",
    "filterMagenta",
    "filterYellow",
    "preflash",
  ]);
  expect(missing("kodak_tri_x_400")).toEqual([
    "redSpeed",
    "greenSpeed",
    "blueSpeed",
    "couplers",
    "couplerRadius",
    "filterCyan",
    "filterMagenta",
    "filterYellow",
    "grainColor",
    "halationWarmth",
  ]);
});
