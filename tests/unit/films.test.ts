import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DARKROOM, EDIT, FILM, shownControls } from "../../src/controls";
import { paperFor, papersFor, tablesKey, usedSettings } from "../../src/engine/film-model";
import { tileMargin } from "../../src/engine/gl/renderer";
import { AUTO_PAPER, DEFAULTS, FORMATS, RANGES, type NumericKey } from "../../src/engine/settings";
import { filmInfo, FILMS, LAB_SCAN } from "../../src/engine/stocks";
import {
  FILM_CARDS,
  FILM_COUNT,
  FILM_GROUPS,
  filmsByMaker,
  filmsIn,
  FORMAT_CHOICES,
  outputChoices,
} from "../../src/films";

const CONTROLS = [...FILM, ...[...EDIT, ...DARKROOM].flatMap((group) => group.controls)];

it("shows every film in one group, with a name and a text of its own", () => {
  const [, , ...kinds] = FILM_GROUPS;
  expect(kinds.map((kind) => filmsIn(kind).length)).toEqual([30, 13, 1, 12, 8, 11]);
  expect(
    kinds
      .flatMap((kind) => filmsIn(kind))
      .map((film) => film.id)
      .toSorted(),
  ).toEqual(FILM_CARDS.map((film) => film.id).toSorted());
  expect(new Set(FILM_CARDS.map((film) => film.fullName)).size).toBe(FILM_CARDS.length);
  expect(new Set(FILM_CARDS.map((film) => film.about)).size).toBe(FILM_CARDS.length);
  expect(new Set(filmsIn("Popular").map((film) => film.id)).size).toBe(15);

  // The headings of the makers must not lose a film.
  for (const group of FILM_GROUPS) {
    const listed = filmsByMaker(group).flatMap((section) => section.films);
    expect(new Set(listed)).toEqual(new Set(filmsIn(group)));
    expect(listed).toHaveLength(filmsIn(group).length);
  }

  const favourites = ["ilford_hp5_plus", "kodak_gold_200"];
  expect(filmsByMaker("Favourites", favourites)).toEqual([
    { films: filmsIn("Favourites", favourites) },
  ]);
  expect(filmsIn("Favourites", favourites).map(({ id }) => id)).toEqual(favourites);
});

it("tells search engines the right number of films", () => {
  const html = readFileSync("index.html", "utf8");
  const total = FILM_COUNT;
  expect(total).toBe(FILM_CARDS.length - filmsIn("Digital").length);
  expect([...html.matchAll(/(\d+) films/g)].map(([, count]) => Number(count))).toEqual([
    total,
    total,
  ]);

  for (const file of ["README.md", "package.json"]) {
    const text = readFileSync(`packages/engine/${file}`, "utf8");
    expect(text).toMatch(new RegExp(`${total} (real )?films`));
    expect(text).toContain(`${filmsIn("Digital").length} looks of digital cameras`);
  }

  // They come after a list of four films, and of five.
  expect([...html.matchAll(/and (\d+) more/g)].map(([, count]) => Number(count))).toEqual([
    total - 4,
    total - 5,
  ]);
});

it("has one slider for every number", () => {
  const keys = CONTROLS.map(({ key }) => key);
  expect(keys.toSorted()).toEqual(Object.keys(RANGES).toSorted());
  expect(new Set(CONTROLS.map(({ label }) => label)).size).toBeGreaterThan(CONTROLS.length - 3);
});

it.each([
  ["kodak_portra_400", LAB_SCAN],
  ["cinestill_800t", LAB_SCAN],
  ["kodak_vision3_500t", "kodak_2383"],
  ["kodak_tri_x_400", "ilford_mgrc_deluxe_grade2"],
  ["fujifilm_velvia_50", null],
  ["fujifilm_instax_mini", null],
  ["arri_alexa", null],
  ["hasselblad_x2d", null],
  ["fujifilm_xt4_muted", null],
])("scans or prints %s in its usual way", (film, usual) => {
  expect(paperFor(filmInfo(film), DEFAULTS)).toBe(usual);
  // A paper of the other kind, left over from another film.
  const other = film === "kodak_tri_x_400" ? "kodak_portra_endura" : "ilford_mgrc_deluxe_grade2";
  expect(paperFor(filmInfo(film), { ...DEFAULTS, paper: other })).toBe(usual);
});

it("gives hidden sliders no effect and no cost", () => {
  for (const film of [
    "kodak_portra_400",
    "kodak_tri_x_400",
    "fujifilm_velvia_50",
    "fujifilm_instax_mini",
    "arri_alexa",
  ]) {
    const settings = { ...DEFAULTS, film };
    const moved = { ...settings };
    const shown = shownControls(CONTROLS, settings);

    for (const { key } of CONTROLS.filter((control) => !shown.includes(control))) {
      moved[key as NumericKey] = RANGES[key].max;
    }

    const [before, after] = [usedSettings(settings), usedSettings(moved)];
    expect(moved).not.toEqual(settings);
    expect(after).toEqual(before);
    expect(tablesKey(after, 33)).toBe(tablesKey(before, 33));
  }

  // Black and white film has no couplers, so tiles need no room for their reach.
  const frame = { frameWidth: 8000, frameHeight: 6000 };
  const settings = { ...DEFAULTS, film: "kodak_tri_x_400", format: "super16", softness: 0 };
  expect(tileMargin(usedSettings(settings), frame)).toBe(0);
});

it("shows only the sliders that do something for the film", () => {
  const shown = (film: string, paper = DEFAULTS.paper) =>
    shownControls(CONTROLS, { ...DEFAULTS, film, paper }).map((control) => control.key);
  const all = shown("kodak_portra_400", "kodak_portra_endura");
  const missing = (...choice: Parameters<typeof shown>) =>
    all.filter((key) => !shown(...choice).includes(key));

  expect(all).toHaveLength(CONTROLS.length);
  expect(missing("kodak_portra_400", LAB_SCAN)).toEqual(["preflash"]);
  expect(missing("fujifilm_velvia_50")).toEqual([
    "shadowContrast",
    "highlightContrast",
    "filterCyan",
    "filterMagenta",
    "filterYellow",
    "preflash",
  ]);
  const instant = missing("fujifilm_instax_mini");
  expect(instant).toEqual(expect.arrayContaining(["grain", "couplers", "halation", "development"]));
  expect(instant).not.toEqual(expect.arrayContaining(["softness"]));
  // What is left for a camera has nothing to do with film.
  const darkroom = DARKROOM.flatMap((group) => group.controls.map(({ key }) => key));
  expect(shown("arri_alexa").filter((key) => darkroom.includes(key))).toEqual([
    "flatten",
    "lights",
    "filmExposure",
  ]);
  expect(missing("kodak_tri_x_400")).toEqual([
    "vibrance",
    "saturation",
    ...CONTROLS.map(({ key }) => key).filter((key) => key.startsWith("mix")),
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

describe("lists of the darkroom", () => {
  it("offer every format that the engine knows", () => {
    expect(FORMAT_CHOICES.map(({ value }) => value).toSorted()).toEqual(
      Object.keys(FORMATS).toSorted(),
    );
  });

  it("offer every paper that fits, with neighbours of one group together", () => {
    for (const film of FILMS.filter(({ type }) => type === "negative")) {
      const choices = outputChoices(film);
      expect(choices.map(({ value }) => value).toSorted()).toEqual(
        [AUTO_PAPER, LAB_SCAN, ...papersFor(film).map(({ id }) => id)].toSorted(),
      );
      const groups = choices.map((choice) => ("group" in choice ? choice.group : ""));
      const starts = groups.filter((group, i) => group !== groups[i - 1]);
      expect(new Set(starts).size).toBe(starts.length);
    }
  });
});
