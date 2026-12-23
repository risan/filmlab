import { describe, expect, it } from "vitest";
import { DEFAULTS, RANGES, sanitizeSettings } from "../../src/engine/settings";
import { FILM_IDS, PAPER_IDS } from "../../src/engine/stocks";
import { BUILT_IN, mergePresets, parsePresets, serializePresets } from "../../src/presets";
import { BASIC, PRO } from "../../src/controls";

describe("presets", () => {
  it("survive a round trip through a file", () => {
    expect(parsePresets(serializePresets(BUILT_IN))).toEqual(BUILT_IN);
  });

  it("ignore values that make no sense", () => {
    const settings = {
      film: "__proto__",
      paper: "none",
      format: "constructor",
      contrast: 9999,
      grain: "lots",
      warmth: null,
      extra: 1,
    };
    const [preset] = parsePresets(
      JSON.stringify({ presets: [{ name: "  Odd  ", settings }, { name: "", settings }, 5, null] }),
    );
    expect(preset).toEqual({
      name: "Odd",
      settings: { ...DEFAULTS, contrast: RANGES.contrast.max },
    });
  });

  it("reject files that are not presets", () => {
    expect(() => parsePresets("not json")).toThrow();
    expect(() => parsePresets('{"a":1}')).toThrow();
  });

  it("replace one with the same name", () => {
    const [first] = BUILT_IN;
    const changed = { name: first!.name, settings: { ...DEFAULTS } };
    expect(mergePresets([first!], [changed])).toEqual([changed]);
  });
});

describe("settings", () => {
  it("have defaults inside their ranges, and every number has exactly one slider", () => {
    const keys = [...BASIC, ...PRO.flatMap((group) => group.controls)].map(
      (control) => control.key,
    );
    expect([...keys].sort()).toEqual(Object.keys(RANGES).sort());
    expect(sanitizeSettings(DEFAULTS, FILM_IDS, PAPER_IDS)).toEqual(DEFAULTS);
  });
});
