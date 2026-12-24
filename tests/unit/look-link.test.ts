import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../src/engine/settings";
import { lookHash, readLook } from "../../src/look-link";
import { BUILT_IN } from "../../src/presets";

describe("a look as a link", () => {
  it("brings back every value", () => {
    const settings = {
      ...DEFAULTS,
      film: "fujifilm_velvia_50",
      brightness: -0.35,
      paper: "kodak_2383",
      format: "67",
      curve: "0,10 128,140 255,255",
      toneShadowsHue: 210,
    };
    const hash = lookHash(settings, "Ünder & 100 % “blue” #1");
    expect(readLook(hash)).toEqual({ name: "Ünder & 100 % “blue” #1", settings });
    expect(new URL(hash, "https://example.com/").hash).toBe(hash);
    // Chat programs end a link at a space.
    expect(hash).not.toMatch(/\s/);

    for (const preset of BUILT_IN) {
      expect(readLook(lookHash(preset.settings, preset.name))).toEqual(preset);
    }
  });

  it("holds only what was changed", () => {
    expect(lookHash({ ...DEFAULTS, film: "kodak_gold_200", warmth: 12 })).toBe(
      "#look=3&film=kodak_gold_200&warmth=12",
    );
    // Also the default film, so the link says what it is.
    expect(lookHash(DEFAULTS)).toBe("#look=3&film=kodak_portra_400");
  });

  it("does not take wrong values over", () => {
    const read = readLook(
      `#look=3&film=kodak_gold_200&warmth=9999&contrast=&grain=NaN&tint=Infinity&curve=1&paper=x&format=__proto__&toString=1&name=${"x".repeat(500)}`,
    );
    expect(read).toEqual({
      name: "x".repeat(60),
      settings: { ...DEFAULTS, film: "kodak_gold_200", warmth: 100 },
    });
  });

  it("knows what is no look, and what it cannot read", () => {
    expect(readLook("")).toBeUndefined();
    expect(readLook("#help")).toBeUndefined();
    expect(readLook("#film=kodak_gold_200")).toBeUndefined();
    expect(readLook("#look=3")).toBe("unreadable");
    expect(readLook("#look=3&film=kodak_gold_2")).toBe("unreadable");
    expect(readLook("#look=4&film=kodak_gold_200")).toBe("unreadable");
  });

  it("keeps its meaning: links rely on these defaults", () => {
    // Before you change one of these, read the comment at VERSION in src/look-link.ts.
    const set = Object.entries(DEFAULTS).filter(([, value]) => value !== 0 && value !== "");
    expect(Object.fromEntries(set)).toEqual({
      film: "kodak_portra_400",
      strength: 100,
      grain: 100,
      flatten: 100,
      development: 100,
      couplers: 100,
      couplerRadius: 20,
      paper: "auto",
      grainSize: 100,
      grainColor: 50,
      halation: 100,
      halationSize: 100,
      softness: 100,
      format: "35mm",
      levels: 50,
      vignetteSize: 50,
    });
  });
});
