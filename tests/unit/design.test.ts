import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DARKROOM, EDIT, FILM } from "../../src/controls";

const system = readFileSync("src/ui/style.css", "utf8");
const [light, dark] = [
  system.slice(system.indexOf(":root {"), system.indexOf("@media")),
  system.slice(system.indexOf("@media (prefers-color-scheme: dark)"), system.indexOf("@media (po")),
];

const tokens = (css: string) =>
  Object.fromEntries(
    [...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name!, value!]),
  );
const themes = { light: tokens(light!), dark: { ...tokens(light!), ...tokens(dark!) } };

/** Contrast between two colours like #1a1a1a, as WCAG 2 defines it. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, blue] = [1, 3, 5].map((at) => {
      const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;

      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];

    return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
  };
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];

  return (high + 0.05) / (low + 0.05);
}

describe.each(Object.entries(themes))("the %s theme", (_, theme) => {
  const between = (a: string, b: string) => contrast(theme[a]!, theme[b]!);

  it("has text that can be read everywhere", () => {
    for (const text of ["--ink", "--muted", "--accent", "--danger"]) {
      expect(between(text, "--panel"), text).toBeGreaterThanOrEqual(4.5);
      expect(between(text, "--raised"), text).toBeGreaterThanOrEqual(4.5);
    }

    expect(between("--ink", "--hover")).toBeGreaterThanOrEqual(4.5);
    expect(between("--muted", "--canvas")).toBeGreaterThanOrEqual(4.5);
    expect(between("--ink", "--tile")).toBeGreaterThanOrEqual(4.5);
    expect(between("--muted", "--well")).toBeGreaterThanOrEqual(4.5);
    expect(between("--muted", "--hover")).toBeGreaterThanOrEqual(4.5);
    expect(between("--accent-ink", "--accent")).toBeGreaterThanOrEqual(4.5);
    expect(between("--brand-light", "--strip")).toBeGreaterThanOrEqual(4.5);
  });

  it("has sliders and curves that can be seen", () => {
    for (const mark of ["--track", "--accent", "--layer-red", "--layer-green", "--layer-blue"]) {
      expect(between(mark, "--panel"), mark).toBeGreaterThanOrEqual(3);
    }

    // The heart on a picture.
    expect(between("--layer-red", "--strip")).toBeGreaterThanOrEqual(3);
  });

  it("surrounds photos with pure grays", () => {
    for (const name of [
      "--canvas",
      "--panel",
      "--raised",
      "--hover",
      "--well",
      "--tile",
      "--line",
      "--strip",
    ]) {
      expect(theme[name], name).toMatch(/^#(\w\w)\1\1$/);
    }
  });
});

it("spaces and line heights are multiples of 4", () => {
  const base = tokens(light!);

  for (const [name, value] of Object.entries(base)) {
    if (/^--space-\d/.test(name)) {
      expect(value, name).toBe(`${Number(name.slice(8)) * 4}px`);
    } else if (name.startsWith("--type-") && !value.startsWith("var")) {
      const height = Number(/\/([\d.]+)rem/.exec(value)![1]) * 16;
      expect(height % 4, name).toBe(0);
    }
  }
});

it("components and pages take colours, text styles and spaces from the design system", () => {
  const files = readdirSync("src/ui", { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".vue"),
  );
  files.push("../film-pages/film-pages.css");
  expect(files.length).toBeGreaterThan(10);

  for (const file of files) {
    const source = readFileSync(join("src/ui", file), "utf8");
    const style = file.endsWith(".css") ? source : (source.split("<style scoped>")[1] ?? "");
    const loose = [...style.matchAll(/^\s*([\w-]+):\s*([^;]+);/gm)].filter(([, name, value]) => {
      const plain = value!.replaceAll("#0000", "");

      return (
        /#[\da-f]{3,8}\b|\brgb\(|\bhsl\(/i.test(plain) ||
        (/^(padding|margin|gap|row-gap|column-gap)/.test(name!) &&
          // Half of the size next to it, to put something in the middle of a line.
          name !== "margin-top" &&
          /\d(px|rem|em)/.test(plain)) ||
        // Sizes of a single part can be written in place, but on the same grid. Lines are thinner than that.
        [
          ...(/^(min-|max-)?(width|height)$|^(--icon|--badge)$/.test(name!) ? plain : "").matchAll(
            /([\d.]+)px/g,
          ),
        ].some(([, size]) => Number(size) > 2 && Number(size) % 4 !== 0) ||
        (name === "font-size" && value !== "0") ||
        (name === "font" && !value!.startsWith("var(--type-"))
      );
    });
    expect(
      loose.map(([line]) => line.trim()),
      file,
    ).toEqual([]);
  }

  // The colours of sliders come from the same place.
  const controls = readFileSync("src/controls.ts", "utf8");
  expect(controls.match(/#[\da-f]{3,8}\b|\b(rgb|hsl)\(|\boklch\((?!var\()/gi)).toBeNull();
  const groups = [...EDIT, ...FILM, ...DARKROOM];
  const names = [...JSON.stringify(groups).matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name!);
  expect(names.length).toBeGreaterThan(50);
  expect(names.filter((name) => !(name in themes.light))).toEqual([]);

  // These pages must also work without the stylesheet.
  const colors = Object.values(themes).flatMap((theme) => Object.values(theme));

  for (const file of ["index.html", "public/404.html", "public/manifest.webmanifest"]) {
    const used = readFileSync(file, "utf8").match(/#[\da-f]{6}\b/gi) ?? [];
    expect(used.length, file).toBeGreaterThan(0);
    expect(
      used.filter((color) => !colors.includes(color)),
      file,
    ).toEqual([]);
  }

  // Every name that is used exists.
  const known = new Set([...system.matchAll(/(--[\w-]+):/g)].map(([, name]) => name));

  for (const file of files) {
    const source = readFileSync(join("src/ui", file), "utf8");
    const own = new Set([...source.matchAll(/["']?(--[\w-]+)["']?:/g)].map(([, name]) => name));
    const missing = [...source.matchAll(/var\((--[\w-]+)/g)]
      .map(([, name]) => name)
      .filter((name) => !known.has(name) && !own.has(name));
    expect(
      missing.filter((name) => name !== "--badge"),
      file,
    ).toEqual([]);
  }
});
