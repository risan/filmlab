import { describe, expect, it } from "vitest";
import { DEFAULTS, RANGES, sanitizeSettings } from "../../src/engine/settings";
import { FILM_IDS, PAPER_IDS } from "../../src/engine/stocks";
import { BUILT_IN, mergePresets, parsePresets, serializePresets } from "../../src/presets";
import { DARKROOM, EDIT, FILM } from "../../src/controls";

const file = (presets: unknown[], version = 2) =>
  JSON.stringify({ kind: "filmlab-presets", version, presets });

describe("presets", () => {
  it("survive a round trip through a file", () => {
    expect(parsePresets(serializePresets(BUILT_IN))).toEqual(BUILT_IN);
  });

  it("keep every edit, and never a crop", () => {
    const edits = Object.fromEntries(
      Object.entries(RANGES).map(([key, { min, max, step }]) => [key, max - step || min]),
    );
    const settings = { ...DEFAULTS, ...edits, curve: "0,9 255,250", curveBlue: "9,0 255,255" };
    const crop = { turns: 1, x: 0.5 };
    const [preset] = parsePresets(
      file([{ name: "All", settings: { ...settings, crop }, crop }], 4),
    );
    expect(preset).toEqual({ name: "All", settings });
    expect(parsePresets(serializePresets([preset!]))).toEqual([preset]);
  });

  it("from the version before get the new settings at their start", () => {
    const { film, contrast } = { film: "kodak_gold_200", contrast: 5 };
    const [preset] = parsePresets(file([{ name: "Old", settings: { film, contrast } }]));
    expect(preset!.settings).toEqual({ ...DEFAULTS, film, contrast });
    const vignette = 30;
    const [third] = parsePresets(file([{ name: "Old", settings: { film, vignette } }], 3));
    expect(third!.settings).toEqual({ ...DEFAULTS, film, vignette });
  });

  it("from the first version follow the new defaults where nothing was changed", () => {
    const settings = { ...DEFAULTS, levels: 100, grainColor: 100, grain: 150 };
    const [first] = parsePresets(file([{ name: "Old", settings }], 1));
    expect(first!.settings).toEqual({ ...DEFAULTS, grain: 150 });
    const [second] = parsePresets(file([{ name: "New", settings }]));
    expect(second!.settings).toEqual(settings);
  });

  it("ignore values that make no sense", () => {
    const settings = {
      film: DEFAULTS.film,
      paper: "none",
      format: "constructor",
      contrast: 9999,
      grain: "lots",
      warmth: null,
      extra: 1,
    };
    const [preset] = parsePresets(
      file([{ name: "  Odd  ", settings }, { name: "", settings }, 5, null]),
    );
    expect(preset).toEqual({
      name: "Odd",
      settings: { ...DEFAULTS, contrast: RANGES.contrast.max },
    });
  });

  it("reject files that are not presets", () => {
    expect(() => parsePresets("not json")).toThrow();
    expect(() => parsePresets('{"a":1}')).toThrow();
    expect(() => parsePresets(JSON.stringify(BUILT_IN))).toThrow();
    expect(() => parsePresets(file(BUILT_IN, 5))).toThrow();
    expect(() => parsePresets(file(Array.from({ length: 1001 }, () => BUILT_IN[0])))).toThrow();
  });

  it("leave out entries without a look, so they cannot replace a good preset", () => {
    const films = ["", "__proto__", "kodak_unknown"].map((film) => ({ ...DEFAULTS, film }));

    for (const settings of [null, 5, [], {}, { contrast: 3 }, ...films]) {
      expect(parsePresets(file([{ name: "Summer", settings }]))).toEqual([]);
    }
  });

  it("replace one with the same name", () => {
    const [first] = BUILT_IN;
    const changed = { name: first!.name, settings: { ...DEFAULTS } };
    expect(mergePresets([first!], [changed])).toEqual([changed]);
  });
});

describe("settings", () => {
  it("have defaults inside their ranges, and every number has exactly one slider", () => {
    const keys = [...FILM, ...[...EDIT, ...DARKROOM].flatMap((group) => group.controls)].map(
      (control) => control.key,
    );
    expect([...keys].sort()).toEqual(Object.keys(RANGES).sort());
    expect(sanitizeSettings(DEFAULTS, FILM_IDS, PAPER_IDS)).toEqual(DEFAULTS);
  });
});
