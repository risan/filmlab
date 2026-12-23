import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type {} from "./harness";

type Rgb = [number, number, number];

const reference = JSON.parse(readFileSync("tests/fixtures/reference.json", "utf8")) as {
  input: Rgb[];
  cases: { film: string; paper: string | null; change: object; srgb: Rgb[] }[];
};
/** Colours of the painted quadrants in tools/make_fixtures.py. */
const QUADRANTS: Rgb[] = [
  [200, 60, 50],
  [60, 170, 80],
  [50, 80, 200],
  [220, 220, 220],
];

const encode = (value: number) =>
  255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
const distance = (a: Rgb, b: Rgb) => Math.max(...a.map((value, k) => Math.abs(value - b[k]!)));

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/e2e/harness.html");
  await page.waitForFunction(() => window.harness);
});

test("the graphics card gives the same colours as spektrafilm", async ({ page }) => {
  // A picture file cannot hold light above 1, so only those reference colours are used that fit.
  const usable = reference.input.flatMap((color, index) =>
    Math.max(...color) <= 1 && Math.min(...color) >= 0 ? [{ color, index }] : [],
  );
  expect(usable.length).toBeGreaterThan(35);

  for (const film of new Set(reference.cases.map((item) => item.film))) {
    const expected = reference.cases.find(
      (item) => item.film === film && Object.keys(item.change).length === 0,
    )!;
    const colors = usable.map(
      ({ color }) => `rgb(${color.map((value) => Math.round(encode(value))).join(" ")})`,
    );
    const measured = await page.evaluate(
      async ([id, list]) => {
        const { harness } = window;
        const file = await harness.paint(
          list.length * 16,
          16,
          list.map((color, i) => ({ x: i * 16, y: 0, width: 16, height: 16, color })),
        );
        // The reference treats CineStill like the cinema film it is made from, so undo what we add to it.
        const plain = id === "cinestill_800t" ? { development: 100 / 1.1, lights: -3 } : {};
        await harness.develop(file, { ...harness.FLAT, film: id, levels: 0, flatten: 0, ...plain });

        return list.map(
          (_, i) => harness.measure({ x: i * 16 + 4, y: 4, width: 8, height: 8 }).mean,
        );
      },
      [film, colors] as const,
    );
    const errors = usable.map(({ index }, i) =>
      distance(measured[i]!, expected.srgb[index]!.map((value) => value * 255) as Rgb),
    );
    const mean = errors.reduce((sum, value) => sum + value, 0) / errors.length;
    // Includes rounding of the test picture to 8 bits, which matters most in the shadows.
    expect(mean, film).toBeLessThan(1.5);
    expect(Math.max(...errors), film).toBeLessThan(7);
  }
});

test("zero strength returns the original", async ({ page }) => {
  const colors = QUADRANTS.map((color) => `rgb(${color.join(" ")})`);
  const measured = await page.evaluate(async (list) => {
    const { harness } = window;
    await harness.develop(
      await harness.paint(
        64,
        16,
        list.map((color, i) => ({ x: i * 16, y: 0, width: 16, height: 16, color })),
      ),
      { strength: 0 },
    );

    return list.map((_, i) => harness.measure({ x: i * 16 + 4, y: 4, width: 8, height: 8 }).mean);
  }, colors);
  measured.forEach((color, i) => expect(distance(color, QUADRANTS[i]!)).toBeLessThan(1.5));
});

test("wide gamut photos keep their colours", async ({ page }) => {
  const [inside] = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(
      32,
      32,
      [{ x: 0, y: 0, width: 32, height: 32, color: "color(display-p3 0.6 0.4 0.3)" }],
      "display-p3",
    );
    await harness.develop(file, { strength: 0 });

    return [harness.measure({ x: 8, y: 8, width: 16, height: 16 }).mean];
  });
  // The same colour in sRGB, from the CSS Color 4 matrices.
  expect(distance(inside!, [161.8, 99.1, 71.4])).toBeLessThan(1.5);
});

test("photos that were stored sideways come out upright", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const size = await harness.develop(await harness.load("/tests/fixtures/rotated.jpg"), {
      strength: 0,
    });
    const spots = [
      [200, 200],
      [1300, 200],
      [200, 900],
      [1300, 900],
    ] as const;

    return {
      size,
      colors: spots.map(([x, y]) => harness.measure({ x, y, width: 100, height: 100 }).mean),
    };
  });
  expect(result.size).toEqual({ width: 1600, height: 1200 });
  result.colors.forEach((color, i) => expect(distance(color, QUADRANTS[i]!)).toBeLessThan(4));
});

test("HEIC photos are decoded without browser support", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const size = await harness.develop(await harness.load("/tests/fixtures/photo.heic"), {
      strength: 0,
    });
    const spots = [
      [100, 100],
      [600, 100],
      [100, 450],
      [600, 450],
    ] as const;

    return {
      size,
      colors: spots.map(([x, y]) => harness.measure({ x, y, width: 80, height: 80 }).mean),
    };
  });
  expect(result.size).toEqual({ width: 800, height: 600 });
  result.colors.forEach((color, i) => expect(distance(color, QUADRANTS[i]!)).toBeLessThan(6));
});

test("RAW photos are developed with neutral gray", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const size = await harness.develop(await harness.load("/tests/fixtures/photo.dng"), {
      ...harness.FLAT,
      strength: 0,
    });

    return {
      size,
      gray: harness.measure({ x: 200, y: 350, width: 100, height: 60 }).mean,
      ramp: [60, 200, 400, 600].map(
        (x) => harness.measure({ x, y: 80, width: 20, height: 60 }).mean[1],
      ),
    };
  });
  expect(result.size.width).toBeGreaterThan(620);
  expect(Math.max(...result.gray) - Math.min(...result.gray)).toBeLessThan(6);
  expect(result.ramp).toEqual([...result.ramp].sort((a, b) => a - b));
  expect(result.ramp[3]! - result.ramp[0]!).toBeGreaterThan(80);
});

test("tiles join without a visible edge", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    // A lamp exactly on the border between two tiles: its glow must be the same on both sides.
    const file = await harness.paint(2048, 400, [
      { x: 0, y: 0, width: 2048, height: 400, color: "rgb(40 40 40)" },
      { x: 1016, y: 180, width: 16, height: 40, color: "white" },
    ]);
    await harness.develop(file, { film: "cinestill_800t", grain: 0 });
    const column = (x: number) => harness.measure({ x, y: 195, width: 1, height: 10 }).mean;

    return Array.from({ length: 60 }, (_, i) => [column(1023 - i), column(1024 + i)] as const);
  });

  for (const [left, right] of result) {
    expect(distance(left, right)).toBeLessThan(2.5);
  }

  const [background] = result.at(-1)!;
  const glow = result[12]![0];
  expect(glow[0] - background[0], "red glow around the lamp").toBeGreaterThan(20);
  expect(glow[0], "the glow is red").toBeGreaterThan(glow[2] + 20);
});

test("grain follows the film and the slider, and keeps the brightness", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(1600, 1200, [
      { x: 0, y: 0, width: 1600, height: 1200, color: "rgb(118 118 118)" },
    ]);
    const measure = async (film: string, grain: number, longSide = 0) => {
      await harness.develop(file, { film, grain }, { longSide });

      return harness.measure({ x: 100, y: 100, width: 300, height: 300 });
    };

    return {
      none: await measure("kodak_portra_400", 0),
      portra: await measure("kodak_portra_400", 100),
      double: await measure("kodak_portra_400", 200),
      ektar: await measure("kodak_ektar_100", 100),
      small: await measure("kodak_portra_400", 100, 800),
    };
  });
  expect(result.none.noise[1]).toBeLessThan(0.7);
  expect(result.portra.noise[1]).toBeGreaterThan(1.5);
  expect(result.double.noise[1] / result.portra.noise[1]).toBeGreaterThan(1.7);
  expect(result.ektar.noise[1]).toBeLessThan(result.portra.noise[1] * 0.8);
  expect(result.small.noise[1], "a smaller picture averages more grain per pixel").toBeLessThan(
    result.portra.noise[1] * 0.85,
  );
  expect(distance(result.portra.mean, result.none.mean)).toBeLessThan(1);
});

test("16-bit TIFF files have the right size and values", async ({ page }) => {
  const base64 = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(64, 32, [
      { x: 0, y: 0, width: 64, height: 32, color: "rgb(200 60 50)" },
    ]);

    return harness.toBase64(await harness.render(file, { strength: 0 }, { format: "tiff" }));
  });
  const tiff = Buffer.from(base64, "base64");
  const pixels = tiff.subarray(tiff.length - 64 * 32 * 6);
  expect(tiff.subarray(0, 4)).toEqual(Buffer.from("II*\0"));
  expect(tiff.length).toBeLessThan(64 * 32 * 6 + 200);
  expect(
    distance([0, 2, 4].map((at) => pixels.readUInt16LE(at) / 257) as Rgb, [200, 60, 50]),
  ).toBeLessThan(1.5);
});

test("a collection of HEIC photos opens its main picture in its own colours", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.load("/tests/fixtures/collection.heic");
    const size = await harness.develop(file, { strength: 0 });

    return { size, red: harness.measure({ x: 100, y: 100, width: 50, height: 50 }).mean };
  });
  expect(result.size).toEqual({ width: 800, height: 600 });
  // Display P3 200 60 50, written as sRGB.
  expect(distance(result.red, [217, 45, 40])).toBeLessThan(5);
});

test("WebP photos are opened", async ({ page }) => {
  const red = await page.evaluate(async () => {
    const { harness } = window;
    await harness.develop(await harness.load("/tests/fixtures/photo.webp"), { strength: 0 });

    return harness.measure({ x: 100, y: 100, width: 50, height: 50 }).mean;
  });
  expect(distance(red, QUADRANTS[0]!)).toBeLessThan(2);
});

test("a small export of a large photo needs little graphics memory", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const gl = harness.canvas.getContext("webgl2")!;
    const sizes: number[] = [];
    const upload = gl.texImage2D.bind(gl) as (...values: unknown[]) => void;
    gl.texImage2D = ((...values: unknown[]) => {
      const source = values.at(-1) as { width?: number; height?: number } | null;
      sizes.push(Math.max(source?.width ?? 0, source?.height ?? 0));
      upload(...values);
    }) as typeof gl.texImage2D;
    const photo = await harness.paint(
      8064,
      6048,
      [{ x: 0, y: 0, width: 8064, height: 6048, color: "color(display-p3 0.6 0.4 0.3)" }],
      "display-p3",
    );
    const size = await harness.develop(photo, { strength: 0 }, { longSide: 1080 });

    return {
      size,
      largest: Math.max(...sizes),
      color: harness.measure({ x: 400, y: 400, width: 64, height: 64 }).mean,
    };
  });
  expect(result.size).toEqual({ width: 1080, height: 810 });
  expect(result.largest).toBeLessThanOrEqual(2560);
  // Making the photo smaller must not lose its wide colours.
  expect(distance(result.color, [161.8, 99.1, 71.4])).toBeLessThan(1.5);
});

test("a photo that the graphics card cannot draw is not saved", async ({ page }) => {
  const message = await page.evaluate(async () => {
    const { harness } = window;
    const gl = harness.canvas.getContext("webgl2")!;
    const store = gl.texStorage2D.bind(gl);
    // An impossible size gives the same kind of error as a full graphics memory.
    gl.texStorage2D = (target, levels, format) => store(target, levels, format, 1_000_000, 1);
    const file = await harness.paint(64, 64, [{ x: 0, y: 0, width: 64, height: 64, color: "red" }]);

    return harness.render(file, {}).then(
      () => "saved",
      (error: Error) => error.message,
    );
  });
  expect(message).toContain("could not draw this photo");
});

test("looking at details keeps working after leaving in the middle", async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { harness } = window;
    const { engine, canvas } = harness;
    // Lines of one pixel: gray in the reduced picture, clearly black and white in full size.
    const lines = Array.from({ length: 200 }, (_, i) => ({
      x: 2000 + i * 2,
      y: 1300,
      width: 1,
      height: 400,
      color: "white",
    }));
    const file = await harness.paint(4400, 3000, [
      { x: 0, y: 0, width: 4400, height: 3000, color: "black" },
      ...lines,
    ]);
    canvas.width = 400;
    canvas.height = 300;
    engine.update(
      { ...(await import("/src/engine/settings.ts" as string)).DEFAULTS, strength: 0 },
      false,
    );
    const fit = { ...engine.stage, compare: "off" as const };
    const zoomed = { ...fit, zoom: 1, centerX: 0.5, centerY: 0.5 };
    const look = async (stage: typeof fit) => {
      engine.stage = stage;
      await harness.lookAtScreen();

      return harness.measure({ x: 180, y: 130, width: 40, height: 40 }).noise[0];
    };
    const until = async (stage: typeof fit) => {
      for (let i = 0; i < 200; i++) {
        const noise = await look(stage);

        if (noise > 100) {
          return noise;
        }

        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      return 0;
    };
    await engine.show({ id: "large", file, seed: 1 });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const soft = await look(zoomed);
    // Leaves before the full size is there.
    await look(fit);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const again = await until(zoomed);
    const moved = await until({ ...zoomed, centerX: 0.475 });

    return { soft, again, moved };
  });
  expect(seen.soft).toBeLessThan(100);
  expect(seen.again).toBeGreaterThan(100);
  expect(seen.moved).toBeGreaterThan(100);
});
