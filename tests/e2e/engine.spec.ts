import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Measured } from "./harness";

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

/** Display P3 0.6 0.4 0.3 in sRGB. */
const WIDE: Rgb = [161.8, 99.1, 71.4];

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

  // One of each kind. The math for all other films is checked by the unit tests.
  for (const film of ["kodak_portra_400", "fujifilm_velvia_50", "cinestill_800t"]) {
    const expected = reference.cases.find(
      (item) => item.film === film && Object.keys(item.change).length === 0,
    )!;
    const colors = usable.map(
      ({ color }) => `rgb(${color.map((value) => Math.round(encode(value))).join(" ")})`,
    );
    const measured = await page.evaluate(
      async ([id, paper, list]) => {
        const { harness } = window;
        const file = await harness.paint(
          list.length * 16,
          16,
          list.map((color, i) => ({ x: i * 16, y: 0, width: 16, height: 16, color })),
        );
        const plain = { ...harness.FLAT, levels: 0, flatten: 0 };
        await harness.develop(file, { ...plain, film: id, paper: paper ?? "auto" });

        return list.map(
          (_, i) => harness.measure({ x: i * 16 + 4, y: 4, width: 8, height: 8 }).mean,
        );
      },
      [film, expected.paper, colors] as const,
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

test("every kind of photo opens upright and in its own colours", async ({ page }) => {
  const quadrants = [
    [0.12, 0.17],
    [0.8, 0.17],
    [0.12, 0.75],
    [0.8, 0.75],
  ] as const;
  const seen = await page.evaluate(async (spots) => {
    const { harness } = window;
    const wide = { x: 0, y: 0, width: 32, height: 32, color: "color(display-p3 0.6 0.4 0.3)" };
    const files = {
      jpeg: await harness.load("/tests/fixtures/rotated.jpg"),
      heic: await harness.load("/tests/fixtures/photo.heic"),
      collection: await harness.load("/tests/fixtures/collection.heic"),
      webp: await harness.load("/tests/fixtures/photo.webp"),
      wide: await harness.paint(32, 32, [wide], "display-p3"),
    };
    const open = async (file: File) => {
      const { width, height } = await harness.develop(file, { strength: 0 });

      return {
        size: [width, height],
        colors: spots.map(
          ([x, y]) =>
            harness.measure({
              x: Math.round(x * width),
              y: Math.round(y * height),
              width: Math.round(width / 16),
              height: Math.round(height / 16),
            }).mean,
        ),
      };
    };

    const opened = {
      jpeg: await open(files.jpeg),
      heic: await open(files.heic),
      collection: await open(files.collection),
      webp: await open(files.webp),
      wide: await open(files.wide),
    };
    // The way for browsers that do not convert colours themselves.
    const { renderer } = harness.engine as unknown as { renderer: { context: object } };
    Object.assign(renderer.context, { convertsColors: false });

    return { ...opened, wideInSafari: await open(files.wide) };
  }, quadrants);
  // Stored sideways.
  expect(seen.jpeg.size).toEqual([1600, 1200]);
  expect(seen.heic.size).toEqual([800, 600]);
  expect(seen.collection.size).toEqual([800, 600]);

  for (const { colors } of [seen.jpeg, seen.heic, seen.webp]) {
    colors.forEach((color, i) => expect(distance(color, QUADRANTS[i]!)).toBeLessThan(6));
  }

  // Display P3 200 60 50, and the painted colour, both written as sRGB with the CSS Color 4 matrices.
  expect(distance(seen.collection.colors[0]!, [217, 42, 39])).toBeLessThan(3);
  expect(distance(seen.wide.colors[0]!, WIDE)).toBeLessThan(1.5);
  expect(distance(seen.wideInSafari.colors[0]!, WIDE)).toBeLessThan(1.5);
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
});

test("film without a backing layer glows in a red ring", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    // One pixel is 17.6 micrometres on the film, and the lamp is 0.14 mm wide.
    const file = await harness.paint(2048, 400, [
      { x: 0, y: 0, width: 2048, height: 400, color: "rgb(40 40 40)" },
      { x: 1020, y: 196, width: 8, height: 8, color: "white" },
    ]);
    // So strong or weak that no place gets as bright as it can be.
    const measure = async (film: string, change: { halation: number; lights?: number }) => {
      await harness.develop(file, { film, paper: "lab_scan", grain: 0, ...change });
      const at = (x: number) => harness.measure({ x: 1024 + x, y: 198, width: 2, height: 4 }).mean;

      return { near: at(7), ring: at(13), far: at(45) };
    };

    return {
      cinestill800: await measure("cinestill_800t", { halation: 35 }),
      cinestill400: await measure("cinestill_400d", { halation: 35 }),
      backed: await measure("kodak_vision3_500t", { halation: 300, lights: 2 }),
    };
  });

  for (const { near, ring, far } of [result.cinestill800, result.cinestill400]) {
    expect(ring[0], "brighter than closer to the lamp").toBeGreaterThan(near[0] + 5);
    expect(ring[0], "brighter than far away").toBeGreaterThan(far[0] + 15);
    expect(ring[0] - far[0], "red").toBeGreaterThan(2 * (ring[2] - far[2]));
  }

  expect(result.backed.near[0]).toBeGreaterThan(result.backed.ring[0]);
});

test("film without a backing layer glows around lamps, but not around white things", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const [width, height] = [900, 600];
    // How much red is added at 0.1, 0.2 mm and so on from the edge. One pixel is 40 micrometres on the film.
    const measure = async (
      size: number,
      around: string,
      {
        color = "white",
        longSide = width,
        others = [],
        ...settings
      }: {
        color?: string;
        longSide?: number;
        others?: Parameters<typeof harness.paint>[2];
        film?: string;
        halationSize?: number;
      } = {},
    ) => {
      const file = await harness.paint(width, height, [
        { x: 0, y: 0, width, height, color: around },
        ...others,
        { x: (width - size) / 2, y: (height - size) / 2, width: size, height: size, color },
      ]);
      const film = { film: "cinestill_800t", grain: 0, ...settings };
      await harness.develop(file, film, { longSide });
      const scale = longSide / width;
      const red = (x: number) =>
        harness.measure({
          x: Math.round(x * scale),
          y: Math.round((height * scale) / 2),
          width: 1,
          height: 1,
        }).mean[0];
      const edge = (width + size) / 2;
      const far = red(edge + 100);

      return Array.from({ length: 20 }, (_, i) => red(edge + (i + 1) * 2.5) - far);
    };
    const [night, shade, day] = ["rgb(18 18 22)", "rgb(80 80 80)", "rgb(110 110 110)"];
    const sky = (y: number) => [{ x: 0, y, width, height: 130, color: "rgb(235 235 235)" }];
    const other = { film: "cinestill_400d" };

    return {
      lamps: [
        await measure(6, night),
        await measure(12, night),
        await measure(6, night, other),
        await measure(6, night, { longSide: 300 }),
        await measure(6, night, { longSide: 257 }),
      ],
      wide: await measure(6, night, { halationSize: 200 }),
      large: [await measure(60, night), await measure(60, night, other)],
      things: [
        await measure(200, night),
        await measure(76, day),
        await measure(6, day),
        await measure(20, shade, { color: "rgb(250 250 250)", others: sky(0) }),
        await measure(20, shade, { color: "rgb(254 254 254)", others: sky(90) }),
        await measure(20, shade, { others: sky(90) }),
      ],
    };
  });
  /** Where the glow falls to half of its brightness, in millimetres. */
  const reach = (glow: number[]) => {
    const most = Math.max(...glow);
    const end = glow.findIndex((red, i) => i > glow.indexOf(most) && red < most / 2);
    expect(end, "the glow ends").toBeGreaterThan(0);

    return (end + 1) / 10;
  };

  for (const glow of result.lamps) {
    expect(Math.max(...glow)).toBeGreaterThan(150);
    expect(reach(glow)).toBeGreaterThanOrEqual(0.4);
    expect(reach(glow)).toBeLessThanOrEqual(0.9);
  }

  expect(Math.max(...result.wide)).toBeGreaterThan(100);
  expect(reach(result.wide), "twice as wide").toBeGreaterThan(reach(result.lamps[0]!) * 1.3);

  for (const glow of result.large) {
    expect(Math.max(...glow), "a larger lamp has an edge").toBeGreaterThan(40);
    expect(reach(glow), "a thin one").toBeLessThan(0.4);
  }

  for (const glow of result.things) {
    expect(Math.max(...glow.slice(1))).toBeLessThan(20);
  }
});

test("lamps in a RAW photo glow like the same ones in a JPEG", async ({ page }) => {
  const glows = await page.evaluate(async () => {
    const { harness } = window;
    const { Pipeline } = await import("/src/engine/gl/renderer.ts" as string);
    const { wholePhoto } = await import("/src/engine/gl/photo.ts" as string);
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const settings = { ...DEFAULTS, film: "cinestill_800t", grain: 0 };
    const { renderer, buildTables } = harness.engine as unknown as {
      renderer: {
        upload: (tables: unknown) => unknown;
        uploadPhoto: (make: (context: unknown) => unknown) => unknown;
        context: { gl: WebGL2RenderingContext; pictureSpace: string };
      };
      buildTables: (settings: object, size: number) => Promise<unknown>;
    };
    const textures = renderer.upload(await buildTables.call(harness.engine, settings, 17));
    const { gl } = renderer.context;
    const [width, height, lamp] = [900, 600, 12];
    const top = (height - lamp) / 2;
    // The camera curve makes this scene light the dark gray of the JPEG.
    const [light, gray] = [0.03, 21];
    const glowOf = (pixels: unknown, look: object, id: string) => {
      const photo = renderer.uploadPhoto((context) => wholePhoto(context, pixels));
      const pipeline = new Pipeline(renderer, "half");
      const framing = { toPhoto: [1, 0, 0, 0, 1, 0, 0, 0, 1], reach: 1, photo: { width, height } };
      const shot = { photo, overview: photo, look, framing, id, seed: 1 };
      const frame = { frameWidth: width, frameHeight: height, x: 0, y: 0, width, height };
      pipeline.render(shot, textures, settings, frame);
      const red = (x: number, y: number) => {
        const pixel = new Float32Array(4);
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, pixel);

        return pixel[0]! * 255;
      };
      // 0.3 mm from the edge of the lamp in the middle.
      const glow = red((width + lamp) / 2 + 7, height / 2) - red(width / 2, 30);
      pipeline.dispose();

      return glow;
    };
    const half = new DataView(new ArrayBuffer(2));
    const toHalf = (value: number) => {
      half.setFloat16(0, value);

      return half.getUint16(0);
    };
    const result: { jpeg: number; raw: number[] }[] = [];

    for (const count of [1, 13]) {
      const lefts = Array.from(
        { length: count },
        (_, i) => (width - lamp) / 2 + (i - (count - 1) / 2) * 60,
      );
      const file = await harness.paint(width, height, [
        { x: 0, y: 0, width, height, color: `rgb(${gray} ${gray} ${gray})` },
        ...lefts.map((x) => ({ x, y: top, width: lamp, height: lamp, color: "white" })),
      ]);
      const bitmap = await createImageBitmap(file);
      const { pictureSpace } = renderer.context;
      const jpeg = glowOf(
        { kind: "bitmap", bitmap, width, height },
        { linear: false, space: pictureSpace, clip: 1 },
        `jpeg/${count}`,
      );
      // The sensor is full at this many times white.
      const raw = [1, 8, 64].map((clip) => {
        const data = new Uint16Array(width * height * 3).fill(toHalf(light));

        for (const left of lefts) {
          for (let y = top; y < top + lamp; y++) {
            const start = (y * width + left) * 3;
            data.fill(toHalf(clip), start, start + lamp * 3);
          }
        }

        return glowOf(
          { kind: "raw", data, width, height },
          { linear: true, space: "rec2020", clip },
          `raw/${count}/${clip}`,
        );
      });
      result.push({ jpeg, raw });
    }

    return result;
  });

  for (const { jpeg, raw } of glows) {
    expect(jpeg).toBeGreaterThan(120);

    for (const glow of raw) {
      expect(Math.abs(glow - jpeg)).toBeLessThan(25);
    }
  }
});

test("black and white film stays gray at every strength", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(400, 100, [
      { x: 0, y: 0, width: 200, height: 100, color: "rgb(200 60 50)" },
      { x: 200, y: 0, width: 200, height: 100, color: "rgb(50 80 200)" },
    ]);
    const forColor = { saturation: 100, grainColor: 100, halationWarmth: 100, redSpeed: 1 };
    const seen: Measured[] = [];

    for (const strength of [0, 50, 100]) {
      await harness.develop(file, { film: "kodak_tri_x_400", strength, ...forColor });
      seen.push(harness.measure({ x: 0, y: 0, width: 400, height: 100 }));
    }

    return seen;
  });

  for (const { mean, colorNoise } of result) {
    expect(Math.max(...mean) - Math.min(...mean)).toBeLessThan(0.01);
    expect(colorNoise).toBeLessThan(0.1);
  }
});

test("every part of a photo looks the same, wherever the drawing starts", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { Pipeline, tileMargin } = await import("/src/engine/gl/renderer.ts" as string);
    const { wholePhoto } = await import("/src/engine/gl/photo.ts" as string);
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    // Everything that spreads is as wide as it can be, so pictures are halved more than once.
    const settings = {
      ...DEFAULTS,
      film: "cinestill_800t",
      format: "super16",
      softness: 400,
      couplerRadius: 60,
      grain: 0,
      leak: 60,
      leakPlace: 5,
      dust: 100,
    };
    const file = await harness.paint(1601, 64, [
      { x: 0, y: 0, width: 1601, height: 64, color: "rgb(20 20 20)" },
      ...[403, 411, 640, 777, 1000].map((x) => ({
        x,
        y: 0,
        width: 5,
        height: 64,
        color: "white",
      })),
    ]);
    const { renderer, buildTables } = harness.engine as unknown as {
      renderer: {
        upload: (tables: unknown) => unknown;
        uploadPhoto: (make: (context: unknown) => unknown) => unknown;
        context: { pictureSpace: string; gl: WebGL2RenderingContext };
      };
      buildTables: (settings: object, size: number) => Promise<unknown>;
    };
    const textures = renderer.upload(await buildTables.call(harness.engine, settings, 17));
    const bitmap = await createImageBitmap(file);
    const photo = renderer.uploadPhoto((context) =>
      wholePhoto(context, { kind: "bitmap", bitmap, width: 1601, height: 64 }),
    );
    const look = { linear: false, space: renderer.context.pictureSpace, clip: 1 };
    const { gl } = renderer.context;
    const frame = { frameWidth: 1601, frameHeight: 64 };
    const row = (x: number, width: number) => {
      const pipeline = new Pipeline(renderer, "half");
      const framing = { toPhoto: [1, 0, 0, 0, 1, 0, 0, 0, 1], reach: 1, photo: bitmap };
      const shot = { photo, overview: photo, look, framing, id: "photo", seed: 1 };
      pipeline.render(shot, textures, settings, { ...frame, x, y: 0, width, height: 64 });
      const pixels = new Float32Array(width * 4);
      gl.readPixels(0, 32, width, 1, gl.RGBA, gl.FLOAT, pixels);
      pipeline.dispose();

      return pixels;
    };
    const margin = tileMargin(settings, frame) as number;
    const whole = row(0, 1601);
    const furthest = [0, 1, 2, 3].map((shift) => {
      // The first two lamps lie outside the area that is compared. Their light still reaches into it.
      const start = 412 + shift;
      const left = start - margin;
      const part = row(left, 500 + margin * 2);
      let most = 0;

      for (let i = 0; i < 500 * 4; i++) {
        most = Math.max(most, Math.abs(part[margin * 4 + i]! - whole[start * 4 + i]!));
      }

      return most * 255;
    });

    return { margin, furthest };
  });
  expect(result.margin).toBeGreaterThan(60);

  for (const difference of result.furthest) {
    expect(difference).toBeLessThan(0.5);
  }
});

test("small pictures keep their own grain, and leave no memory behind", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const area = { x: 0, y: 0, width: 240, height: 160, color: "rgb(118 118 118)" };
    const picture = await (await harness.paint(240, 160, [area])).arrayBuffer();
    const source = { picture, width: 240, height: 160 };
    const memory = harness.watchMemory();
    const draw = async (seed: number) => {
      const target = document.createElement("canvas");
      await harness.engine.drawThumbnail(target, source, DEFAULTS, seed, () => true);

      return target.getContext("2d")!.getImageData(0, 0, 240, 160).data.join();
    };
    const [first, second, again] = [await draw(1), await draw(2), await draw(1)];
    const before = memory.textures;
    harness.engine.clear();

    return { differs: first !== second, same: first === again, freed: before - memory.textures };
  });
  expect(result).toEqual({ differs: true, same: true, freed: 1 });
});

test("grain follows the film and the slider, and keeps the brightness", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(1600, 400, [
      { x: 0, y: 0, width: 1600, height: 400, color: "rgb(118 118 118)" },
    ]);
    const measure = async (film: string, grain: number, longSide = 0, grainColor = 50) => {
      await harness.develop(file, { film, grain, grainColor }, { longSide });

      return harness.measure({ x: 100, y: 50, width: 600, height: 100 });
    };

    return {
      none: await measure("kodak_portra_400", 0),
      portra: await measure("kodak_portra_400", 100),
      double: await measure("kodak_portra_400", 200),
      ektar: await measure("kodak_ektar_100", 100),
      small: await measure("kodak_portra_400", 100, 800),
      plain: await measure("cinestill_800t", 100, 0, 0),
      plainSmall: await measure("cinestill_800t", 100, 800, 0),
      colored: await measure("cinestill_800t", 100, 0, 100),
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

  for (const { noise, colorNoise } of [result.plain, result.plainSmall]) {
    expect(colorNoise, "grain without colour").toBeLessThan(noise[1] * 0.15);
  }

  expect(result.colored.colorNoise).toBeGreaterThan(result.colored.noise[1] * 0.5);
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

for (const reads of ["reduced", "whole"] as const) {
  test(`large photos keep their real size in browsers that read them ${reads}`, async ({
    page,
    browserName,
  }) => {
    test.skip(reads === "reduced" && browserName === "webkit", "Safari ignores the wanted size");

    if (reads === "whole") {
      await page.addInitScript(() => Reflect.deleteProperty(window, "ImageDecoder"));
      await page.reload();
      await page.waitForFunction(() => window.harness);
    }

    const result = await page.evaluate(async () => {
      const { harness } = window;
      const io = await import("/src/io/decode.ts" as string);
      const jpeg = await harness.paint(6000, 4000, [
        { x: 0, y: 0, width: 6000, height: 4000, color: "rgb(200 60 50)" },
      ]);
      const open = window.createImageBitmap.bind(window) as (
        ...values: unknown[]
      ) => Promise<ImageBitmap>;
      let whole = 0;
      Object.assign(window, {
        createImageBitmap: (...values: unknown[]) => {
          whole += values[0] === jpeg ? 1 : 0;

          return open(...values);
        },
      });
      const { overview, fullWidth, fullHeight } = await io.decodeOverview(jpeg, "srgb", {});
      // Comes from the photo that is already there.
      const thumbnail = await io.decodeThumbnail(jpeg, () => true);
      const saved = await io.decodeFull(jpeg, "srgb", 1080);

      return {
        whole,
        photo: [fullWidth, fullHeight],
        overview: [overview.width, overview.height],
        thumbnail: [thumbnail.width, thumbnail.height],
        saved: [saved.full.width, saved.full.height],
      };
    });
    expect(result).toEqual({
      whole: reads === "whole" ? 2 : 0,
      photo: [6000, 4000],
      overview: [2560, 1707],
      thumbnail: [256, 171],
      saved: [1080, 720],
    });
  });
}

test("a RAW photo has the same size and brightness at every step", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const io = await import("/src/io/decode.ts" as string);
    const stripes = await harness.raw(4001, 603, "stripes");
    const opened = await io.decodeOverview(stripes, "srgb", {});
    const saved = await io.decodeFull(stripes, "srgb", Infinity);
    const details = await io.decodeDetails(stripes, opened.look, {});
    const small = await io.decodeOverview(await harness.raw(3800, 600), "srgb", {});
    const size = ({ width, height }: { width: number; height: number }) => [width, height];

    return {
      photo: [opened.fullWidth, opened.fullHeight],
      overview: size(opened.overview),
      saved: size(saved.full),
      details: size(details),
      small: size(small.overview),
      exposure: saved.look.clip / opened.look.clip,
      sameDetails: details.data.every(
        (value: number, i: number) => Math.abs(value - saved.full.data[i]) < 30,
      ),
    };
  });
  // This photo was developed at half size, with one pixel for four on the sensor. The small one was not.
  expect(result).toMatchObject({ photo: [4001, 603], overview: [2001, 302], small: [2560, 404] });
  expect(result).toMatchObject({ saved: [4001, 603], details: [4001, 603], sameDetails: true });
  expect(Math.abs(result.exposure - 1)).toBeLessThan(0.02);
});

test("decoded pictures are closed when a later step fails", async ({ page }) => {
  const left = await page.evaluate(async () => {
    const { harness } = window;
    const io = await import("/src/io/decode.ts" as string);
    const make = () =>
      harness.paint(3000, 40, [{ x: 0, y: 0, width: 3000, height: 40, color: "red" }]);
    const open = window.createImageBitmap.bind(window) as (
      ...values: unknown[]
    ) => Promise<ImageBitmap>;
    const pictures: ImageBitmap[] = [];
    let steps = 0;
    Object.assign(window, {
      createImageBitmap: async (...values: unknown[]) => {
        if (steps-- === 0) {
          throw new Error("no memory");
        }

        const picture = await open(...values);
        pictures.push(picture);

        return picture;
      },
    });
    const jobs = [
      (file: File) => io.decodeOverview(file, "srgb", {}),
      (file: File) => io.decodeThumbnail(file, () => true),
      (file: File) => io.decodeFull(file, "srgb", 1080),
      (file: File) => io.decodeFull(file, "srgb", Infinity),
    ];
    const result = [];

    for (const job of jobs) {
      const file = await make();
      pictures.length = 0;
      steps = 1;
      const failed = await job(file).then(
        () => false,
        () => true,
      );
      result.push({ failed, open: pictures.filter((picture) => picture.width > 0).length });
    }

    return result;
  });
  expect(left).toEqual(Array.from({ length: 4 }, () => ({ failed: true, open: 0 })));
});

test("a small export of a large photo needs little graphics memory", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const gl = harness.canvas.getContext("webgl2")!;
    const sizes: number[] = [];
    const upload = gl.texImage2D.bind(gl) as (...values: unknown[]) => void;
    gl.texImage2D = ((...values: unknown[]) => {
      sizes.push(...(values.slice(3, 5) as number[]));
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
  expect(result.largest).toBe(2560);
  // Making the photo smaller must not lose its wide colours.
  expect(distance(result.color, WIDE)).toBeLessThan(1.5);
});

test("a photo is never saved when anything did not fit into graphics memory", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const memory = harness.watchMemory();
    const file = await harness.paint(64, 64, [{ x: 0, y: 0, width: 64, height: 64, color: "red" }]);
    const save = async (broken: number) => {
      const { textures, fences } = memory;
      Object.assign(memory, { requests: 0, broken });
      const message = await harness.render(file, {}).then(
        () => "saved",
        (error: Error) => error.message,
      );

      return { message, left: memory.textures - textures + memory.fences - fences };
    };
    const whole = await save(-1);
    const total = memory.requests;
    const failed = [];

    for (let i = 0; i < total; i++) {
      failed.push(await save(i));
    }

    return { whole, total, failed, after: await save(-1) };
  });
  expect(result.whole).toEqual({ message: "saved", left: 0 });
  expect(result.total).toBeGreaterThan(5);

  for (const { message, left } of result.failed) {
    expect(message).toContain("could not draw this photo");
    // Nothing stays in graphics memory, which is short in this moment.
    expect(left).toBe(0);
  }

  expect(result.after).toEqual({ message: "saved", left: 0 });
});

test("the picture on screen recovers when something did not fit once", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { engine, canvas } = harness;
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const settings = { ...DEFAULTS, halation: 150, grain: 0 };
    const file = await harness.paint(400, 300, [
      { x: 0, y: 0, width: 400, height: 300, color: "rgb(200 60 50)" },
    ]);
    [canvas.width, canvas.height] = [400, 300];
    engine.stage = { ...engine.stage, compare: "off" };
    engine.update(settings, false);
    await engine.show({ id: "photo", file, seed: 1 });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const look = async () => {
      await harness.lookAtScreen();

      return harness.measure({ x: 150, y: 100, width: 100, height: 100 }).mean;
    };
    const right = await look();
    let errors = 0;
    engine.onError = () => errors++;
    const memory = harness.watchMemory();
    const seen = [];

    for (let broken = 0; broken < 5; broken++) {
      // Another size needs new memory, and the way back to the first size as well.
      canvas.width = 300;
      await look();
      Object.assign(memory, { requests: 0, broken });
      canvas.width = 400;
      const during = await look();
      seen.push({ during, after: await look() });
    }

    return { right, errors, seen };
  });
  expect(result.errors).toBe(5);
  expect(result.right[0]).toBeGreaterThan(100);

  for (const { during, after } of result.seen) {
    expect(distance(during, [0, 0, 0])).toBeLessThan(2);
    expect(distance(after, result.right)).toBeLessThan(1);
  }
});

test("a large RAW photo is only developed in full when its details can be shown", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { engine, canvas } = harness;
    const gl = canvas.getContext("webgl2")!;
    const ask = gl.getParameter.bind(gl);
    // A small limit does the same for this photo as the usual limits do for a much larger one.
    gl.getParameter = (name) => (name === gl.MAX_TEXTURE_SIZE ? 2000 : ask(name));
    let developed = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...values: unknown[]) {
      developed += (values[0] as { want?: string }).want === "details" ? 1 : 0;
      Reflect.apply(send, this, values);
    };
    [canvas.width, canvas.height] = [1600, 1100];
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    engine.update({ ...DEFAULTS, strength: 0 }, false);
    engine.stage = { ...engine.stage, compare: "off" };
    await engine.show({ id: "raw", file: await harness.raw(3000, 2000), seed: 1 });
    const wait = async (zoom: number) => {
      engine.stage = { ...engine.stage, zoom };
      engine.invalidate();
      await new Promise((resolve) => setTimeout(resolve, 600));

      return developed;
    };

    return { fit: await wait(0), between: await wait(0.96), close: await wait(2) };
  });
  expect(result).toEqual({ fit: 0, between: 0, close: 1 });
});

test("no photo is decoded for a film that cannot be loaded", async ({ page }) => {
  await page.route("**/kodak_ektar_100.bin", (route) => route.abort());
  const decoded = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.load("/tests/fixtures/rotated.jpg");
    const open = window.createImageBitmap.bind(window) as (
      ...values: unknown[]
    ) => Promise<ImageBitmap>;
    let calls = 0;
    Object.assign(window, {
      createImageBitmap: (...values: unknown[]) => {
        calls++;

        return open(...values);
      },
    });

    for (let i = 0; i < 3; i++) {
      await harness.render(file, { film: "kodak_ektar_100" }).catch(() => {});
    }

    return calls;
  });
  expect(decoded).toBe(0);
});

test("HEIC photos with HDR colours or a damaged main picture are refused", async ({ page }) => {
  const messages = await page.evaluate(async () => {
    const { harness } = window;
    const damaged = new Uint8Array(
      await (await harness.load("/tests/fixtures/collection.heic")).arrayBuffer(),
    );
    const names = new TextDecoder("latin1").decode(damaged);
    // The kind of the second picture, which is the main one.
    const second = names.indexOf("hvc1", names.indexOf("infe", names.indexOf("hvc1")));
    damaged.set([0x78, 0x78, 0x78, 0x78], second);
    const open = (file: File) =>
      harness.render(file, {}).then(
        () => "opened",
        (error: Error) => error.message,
      );

    return {
      hdr: await open(await harness.load("/tests/fixtures/hdr.heic")),
      damaged: await open(new File([damaged], "damaged.heic")),
    };
  });
  expect(messages.hdr).toBe("unsupported colours");
  expect(messages.damaged).not.toBe("opened");
});

test("looking at a large photo never needs a very large texture", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { engine, canvas } = harness;
    const gl = canvas.getContext("webgl2")!;
    const sizes: { width: number; height: number }[] = [];
    let broken = false;
    const upload = gl.texImage2D.bind(gl) as (...values: unknown[]) => void;
    gl.texImage2D = ((...values: unknown[]) => {
      const [width, height] = values.slice(3, 5) as [number, number];
      sizes.push({ width, height });

      if (broken) {
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1_000_000, 1);
      } else {
        upload(...values);
      }
    }) as typeof gl.texImage2D;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const show = async (width: number, height: number, screen: [number, number], zoom: number) => {
      const area = { x: 0, y: 0, width, height, color: "rgb(200 60 50)" };
      const file = await harness.paint(width, height, [area]);
      [canvas.width, canvas.height] = screen;
      engine.stage = { ...engine.stage, compare: "off", zoom: 0 };
      await engine.show({ id: crypto.randomUUID(), file, seed: 1 });
      sizes.length = 0;
      engine.stage = { ...engine.stage, zoom };

      for (let i = 0; i < 200 && sizes.length === 0; i++) {
        engine.invalidate();
        await wait(25);
      }

      await harness.lookAtScreen();

      return {
        ...sizes[0]!,
        color: harness.measure({ x: screen[0] / 2, y: screen[1] / 2, width: 20, height: 20 }).mean,
      };
    };
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    engine.update({ ...DEFAULTS, strength: 0 }, false);
    await wait(500);
    const between = await show(6000, 4500, [1600, 1200], 0.48);
    const panorama = await show(10_000, 1000, [2900, 300], 0);
    await show(4400, 3000, [600, 400], 1);
    // The overview must stay when the next sharp part does not fit.
    broken = true;
    engine.stage = { ...engine.stage, centerX: 0.1 };
    await harness.lookAtScreen();
    await wait(50);
    await harness.lookAtScreen();
    const fallback = harness.measure({ x: 300, y: 200, width: 20, height: 20 }).mean;

    return { between, panorama, fallback, limit: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number };
  });

  for (const { width, height, color } of [result.between, result.panorama]) {
    // Sharper than the overview, which has 2560 pixels on the long side.
    expect(width).toBeGreaterThan(3200);
    expect(width * height).toBeLessThanOrEqual(16_100_000);
    expect(Math.max(width, height)).toBeLessThanOrEqual(result.limit);
    expect(distance(color, QUADRANTS[0]!)).toBeLessThan(2);
  }

  expect(distance(result.fallback, QUADRANTS[0]!)).toBeLessThan(2);
});

test("the photo before is gone as soon as another one is opened", async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { harness } = window;
    const { engine, canvas } = harness;
    const [red, green] = await Promise.all(
      ["rgb(200 60 50)", "rgb(60 170 80)"].map((color) =>
        harness.paint(64, 64, [{ x: 0, y: 0, width: 64, height: 64, color }]),
      ),
    );
    [canvas.width, canvas.height] = [64, 64];
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    engine.stage = { ...engine.stage, compare: "off" };
    engine.update({ ...DEFAULTS, strength: 0 }, false);
    const look = async () => {
      await harness.lookAtScreen();

      return harness.measure({ x: 20, y: 20, width: 20, height: 20 }).mean;
    };
    await engine.show({ id: "red", file: red!, seed: 1 });
    let before = await look();

    // The film can still be on its way.
    for (let i = 0; i < 50 && Math.max(...before) === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      before = await look();
    }

    // Decoding of the next one never ends.
    const open = window.createImageBitmap;
    window.createImageBitmap = () => new Promise(() => {});
    void engine.show({ id: "green", file: green!, seed: 1 });
    const during = await look();
    window.createImageBitmap = open;

    return { before, during };
  });
  expect(distance(seen.before, QUADRANTS[0]!)).toBeLessThan(2);
  expect(distance(seen.during, [0, 0, 0])).toBeLessThan(2);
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

/** Four colours, so every turn and mirror looks different. The lines between them are not measured. */
const CORNERS = [
  { x: 0, y: 0, width: 400, height: 300, color: "rgb(200 60 50)" },
  { x: 400, y: 0, width: 400, height: 300, color: "rgb(60 160 70)" },
  { x: 0, y: 300, width: 400, height: 300, color: "rgb(50 80 200)" },
  { x: 400, y: 300, width: 400, height: 300, color: "rgb(200 190 60)" },
];

test("a crop is turned, mirrored and cut in files and on screen alike", async ({ page }) => {
  const result = await page.evaluate(async (corners) => {
    const { harness } = window;
    const { WHOLE } = await import("/src/engine/crop.ts" as string);
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const file = await harness.paint(800, 600, corners);
    const flat = { ...harness.FLAT, strength: 0 };
    const { engine, canvas } = harness;
    canvas.width = 400;
    canvas.height = 400;
    engine.stage = { ...engine.stage, compare: "off" };
    engine.update({ ...DEFAULTS, ...flat }, false);
    const crops = {
      whole: WHOLE,
      right: { ...WHOLE, turns: 1 },
      mirrored: { ...WHOLE, flip: true },
      part: { ...WHOLE, x: 0.5, width: 0.5 },
      tilted: { ...WHOLE, angle: 10 },
    };
    const seen: Record<string, { size: number[]; file: Measured[]; screen: Measured[] }> = {};
    await engine.show({ id: "a", file, seed: 1 });

    for (const [name, crop] of Object.entries(crops)) {
      const { width, height } = await harness.develop(file, flat, {}, crop);
      const quarters = (box: { x: number; y: number; width: number; height: number }) =>
        [0.2, 0.8].flatMap((y) =>
          [0.2, 0.8].map((x) =>
            harness.measure({
              x: Math.round(box.x + box.width * x) - 2,
              y: Math.round(box.y + box.height * y) - 2,
              width: 4,
              height: 4,
            }),
          ),
        );
      const inFile = quarters({ x: 0, y: 0, width, height });
      const drawn = new Promise<{ left: number; top: number; width: number; height: number }>(
        (resolve) => {
          engine.onLayout = resolve;
        },
      );
      engine.setCrop("a", crop);
      const box = await drawn;
      await harness.lookAtScreen();
      const screen = quarters({ ...box, x: box.left, y: box.top });
      seen[name] = { size: [width, height], file: inFile, screen };
    }

    return seen;
  }, CORNERS);
  const [red, green, blue, yellow]: Rgb[] = [
    [200, 60, 50],
    [60, 160, 70],
    [50, 80, 200],
    [200, 190, 60],
  ];
  const expected = {
    whole: { size: [800, 600], colors: [red, green, blue, yellow] },
    right: { size: [600, 800], colors: [blue, red, yellow, green] },
    mirrored: { size: [800, 600], colors: [green, red, yellow, blue] },
    part: { size: [400, 600], colors: [green, green, yellow, yellow] },
    tilted: { size: [658, 493], colors: [red, green, blue, yellow] },
  };

  for (const [name, { size, colors }] of Object.entries(expected)) {
    expect(result[name]!.size, name).toEqual(size);

    for (const [i, color] of colors.entries()) {
      expect(distance(result[name]!.file[i]!.mean, color!), `${name} ${i}`).toBeLessThan(3);
      expect(distance(result[name]!.screen[i]!.mean, color!), `${name} ${i}`).toBeLessThan(3);
    }
  }
});

test("a crop of a large photo comes from its full size, in tiles that fit", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { WHOLE } = await import("/src/engine/crop.ts" as string);
    // Thin lines, which the small version of the photo cannot hold.
    const file = await harness.paint(6000, 4000, [
      { x: 0, y: 0, width: 6000, height: 4000, color: "rgb(128 128 128)" },
      ...Array.from({ length: 500 }, (_, i) => ({
        x: i * 12,
        y: 0,
        width: 6,
        height: 4000,
        color: "black",
      })),
    ]);
    const flat = { ...harness.FLAT, strength: 0 };
    const crop = { ...WHOLE, turns: 1, x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    const size = await harness.develop(file, flat, {}, crop);
    const sharp = harness.measure({ x: 100, y: 100, width: 200, height: 240 }).noise;
    const small = await harness.develop(file, flat, { longSide: 1500 }, crop);
    const reduced = harness.measure({ x: 100, y: 100, width: 100, height: 120 }).noise;
    // A tilted plain area shows every gap or edge between tiles.
    const plain = await harness.paint(3000, 2400, [
      { x: 0, y: 0, width: 3000, height: 2400, color: "rgb(150 110 90)" },
    ]);
    await harness.develop(plain, harness.FLAT, {}, { ...WHOLE, angle: 17, turns: 3 });
    const even = harness.measure({ x: 0, y: 0, width: 1500, height: 1500 }).noise;

    return { size, sharp, small, reduced, even };
  });
  expect(result.size).toEqual({ width: 2000, height: 3000 });
  expect(result.sharp[0]).toBeGreaterThan(55);
  expect(result.small).toEqual({ width: 1000, height: 1500 });
  expect(result.reduced[0]).toBeGreaterThan(40);
  expect(Math.max(...result.even)).toBeLessThan(0.6);
});

test("edits change what they say, and nothing else", async ({ page }) => {
  const result = await page.evaluate(async (corners) => {
    const { harness } = window;
    const grays = [30, 90, 150, 220].map((value, i) => ({
      x: i * 200,
      y: 600,
      width: 200,
      height: 200,
      color: `rgb(${value} ${value} ${value})`,
    }));
    const file = await harness.paint(800, 800, [...corners, ...grays]);
    const flat = { ...harness.FLAT, strength: 0 };
    const develop = async (change: object) => {
      await harness.develop(file, { ...flat, ...change });
      const at = (x: number, y: number) => harness.measure({ x, y, width: 8, height: 8 }).mean;

      return {
        colors: [at(200, 150), at(600, 150), at(200, 450), at(600, 450)],
        grays: [at(100, 700), at(300, 700), at(500, 700), at(700, 700)],
        corner: at(2, 2),
        middle: at(410, 410),
      };
    };

    return {
      plain: await develop({}),
      blueGone: await develop({ mixBlueSaturation: -100, mixPurpleSaturation: -100 }),
      redTurned: await develop({ mixRedHue: 100 }),
      vibrant: await develop({ vibrance: 60 }),
      pale: await develop({ vibrance: -100 }),
      greenCurve: await develop({ curveGreen: "0,0 128,170 255,255" }),
      blueCurve: await develop({ curveBlue: "0,0 128,90 255,255" }),
      whiter: await develop({ whites: 100 }),
      middle: await develop({ toneMidtonesAmount: 60, toneMidtonesHue: 142 }),
      balanced: await develop({
        toneHighlightsAmount: 60,
        toneHighlightsHue: 60,
        toneBalance: 100,
      }),
      unbalanced: await develop({ toneHighlightsAmount: 60, toneHighlightsHue: 60 }),
      curved: await develop({ curve: "0,0 90,60 150,180 255,255" }),
      redCurve: await develop({ curveRed: "0,0 128,170 255,255" }),
      tinted: await develop({ toneShadowsAmount: 60, toneShadowsHue: 255 }),
      lifted: await develop({ blacks: 100 }),
      dark: await develop({ vignette: -100, vignetteSize: 60 }),
      light: await develop({ vignette: 100, vignetteSize: 60 }),
      mono: await develop({
        film: "kodak_tri_x_400",
        toneHighlightsAmount: 60,
        toneHighlightsHue: 60,
      }),
    };
  }, CORNERS);
  const { plain } = result;
  const spread = (color: Rgb) => Math.max(...color) - Math.min(...color);
  const same = (a: Rgb[], b: Rgb[], limit = 1.5) => {
    a.forEach((color, i) => expect(distance(color, b[i]!), `${i}`).toBeLessThan(limit));
  };
  // Only the blue area loses its colour.
  expect(spread(result.blueGone.colors[2]!)).toBeLessThan(25);
  same(result.blueGone.colors.toSpliced(2, 1), plain.colors.toSpliced(2, 1), 3);
  same(result.blueGone.grays, plain.grays);
  // Red goes towards orange: more green in it.
  expect(result.redTurned.colors[0]![1]).toBeGreaterThan(plain.colors[0]![1] + 15);
  same(
    [result.redTurned.colors[1]!, result.redTurned.colors[2]!],
    [plain.colors[1]!, plain.colors[2]!],
    3,
  );
  same(result.vibrant.grays, plain.grays);
  // The paler colour gains more than the strong one.
  const gain = (i: number) => spread(result.vibrant.colors[i]!) / spread(plain.colors[i]!);
  expect(gain(1)).toBeGreaterThan(1.03);
  expect(gain(1)).toBeGreaterThan(gain(0));
  expect(spread(result.pale.colors[1]!)).toBeLessThan(spread(plain.colors[1]!) * 0.9);
  expect(result.greenCurve.grays[2]![1]).toBeGreaterThan(plain.grays[2]![1] + 25);
  expect(Math.abs(result.greenCurve.grays[2]![0] - plain.grays[2]![0])).toBeLessThan(1.5);
  expect(result.blueCurve.grays[1]![2]).toBeLessThan(plain.grays[1]![2] - 15);
  expect(Math.abs(result.blueCurve.grays[1]![1] - plain.grays[1]![1])).toBeLessThan(1.5);
  expect(result.whiter.grays[3]![0]).toBeGreaterThan(plain.grays[3]![0] + 10);
  same([result.whiter.grays[0]!], [plain.grays[0]!]);
  // Green in the middle, and less of it at both ends.
  const green = (i: number) => result.middle.grays[i]![1] - result.middle.grays[i]![0];
  expect(green(2)).toBeGreaterThan(15);
  expect(green(0)).toBeLessThan(green(2) / 2);
  // With this balance, middle gray counts as bright.
  expect(spread(result.balanced.grays[1]!)).toBeGreaterThan(
    spread(result.unbalanced.grays[1]!) + 8,
  );
  // The curve goes exactly through its points.
  [30, 60, 180, 220].forEach((value, i) => {
    if (i === 1 || i === 2) {
      expect(result.curved.grays[i]![0]).toBeCloseTo(value, -0.5);
    }
  });
  expect(result.redCurve.grays[2]![0]).toBeGreaterThan(plain.grays[2]![0] + 25);
  expect(Math.abs(result.redCurve.grays[2]![2] - plain.grays[2]![2])).toBeLessThan(1.5);
  // Only dark tones get the tint, here blue.
  const [darkest] = result.tinted.grays;
  expect(darkest![2] - darkest![0]).toBeGreaterThan(15);
  expect(spread(result.tinted.grays[3]!)).toBeLessThan(2);
  expect(result.lifted.grays[0]![0]).toBeGreaterThan(plain.grays[0]![0] + 15);
  expect(Math.abs(result.lifted.grays[3]![0] - plain.grays[3]![0])).toBeLessThan(2);
  expect(result.dark.corner[0]).toBeLessThan(plain.corner[0] * 0.5);
  expect(result.light.corner[1]).toBeGreaterThan(plain.corner[1] + 60);
  same([result.dark.middle, result.light.middle], [plain.middle, plain.middle]);
  // Tints also work on black and white film.
  expect(result.mono.grays[3]![0] - result.mono.grays[3]![2]).toBeGreaterThan(15);
  expect(spread(result.mono.grays[0]!)).toBeLessThan(2);
});

test("light leaks in where it is told to, and burns the film from red to white", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(600, 400, [
      { x: 0, y: 0, width: 600, height: 400, color: "rgb(70 70 70)" },
    ]);
    const develop = async (change: object) => {
      await harness.develop(file, { ...harness.FLAT, ...change });
      const at = (x: number, y: number) => harness.measure({ x, y, width: 8, height: 8 }).mean;

      return { left: at(4, 196), right: at(588, 196), top: at(296, 4), inside: at(440, 196) };
    };

    return {
      plain: await develop({ leakPlace: 50 }),
      right: await develop({ leak: 60 }),
      left: await develop({ leak: 60, leakPlace: 50 }),
      strong: await develop({ leak: 100 }),
      top: await develop({ leak: 60, leakPlace: 75 }),
      slide: await develop({ leak: 60, film: "fujifilm_velvia_50" }),
      mono: await develop({ leak: 60, film: "kodak_tri_x_400" }),
    };
  });
  const { plain, right, left, strong, top, slide, mono } = result;
  // Without an amount, the place changes nothing.
  expect(distance(plain.left, plain.right)).toBeLessThan(1);
  expect(right.right[0]).toBeGreaterThan(plain.right[0] + 80);
  expect(right.right[0] - right.right[2]).toBeGreaterThan(60);
  // Further inside it is weaker and redder.
  expect(right.inside[1]).toBeLessThan(right.right[1] - 40);
  expect(right.inside[0] - right.inside[1]).toBeGreaterThan(10);
  expect(distance(right.left, plain.left)).toBeLessThan(3);
  expect(left.left[0]).toBeGreaterThan(plain.left[0] + 80);
  expect(distance(left.right, plain.right)).toBeLessThan(3);
  expect(top.top[0]).toBeGreaterThan(plain.top[0] + 80);
  expect(strong.right[2]).toBeGreaterThan(right.right[2] + 20);
  expect(slide.right[0]).toBeGreaterThan(slide.left[0] + 80);
  expect(mono.right[0]).toBeGreaterThan(mono.left[0] + 80);
  expect(Math.max(...mono.right) - Math.min(...mono.right)).toBeLessThan(1);
});

test("dust is white on negatives and dark on slides, and as large in every file", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(1800, 1200, [
      { x: 0, y: 0, width: 1800, height: 1200, color: "rgb(110 110 110)" },
    ]);
    const develop = async (change: object, longSide = 0) => {
      const size = await harness.develop(file, { ...harness.FLAT, ...change }, { longSide });
      const { mean, noise } = harness.measure({ x: 0, y: 0, ...size });

      return { light: mean[1], noise: noise[1] };
    };
    const slide = "fujifilm_velvia_50";

    return {
      clean: await develop({}),
      some: await develop({ dust: 30 }),
      much: await develop({ dust: 100 }),
      small: await develop({ dust: 100 }, 900),
      cleanSlide: await develop({ film: slide }),
      slide: await develop({ dust: 100, film: slide }),
    };
  });
  const { clean, some, much, small, cleanSlide, slide } = result;
  expect(clean.noise).toBeLessThan(1);
  expect(some.light).toBeGreaterThan(clean.light);
  expect(much.light).toBeGreaterThan(some.light);
  expect(much.noise).toBeGreaterThan(3);
  expect(slide.light).toBeLessThan(cleanSlide.light);
  // Nearly all of the photo stays free.
  expect(much.light - clean.light).toBeLessThan(2);
  expect((small.light - clean.light) / (much.light - clean.light)).toBeCloseTo(1, 0.5);
});

test("dust stays at its place on the film in every tile, crop and size", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const { decodeThumbnail } = await import("/src/io/decode.ts" as string);
    const look = { ...harness.FLAT, dust: 100 };
    const whole = { turns: 0, flip: false, angle: 0, x: 0, y: 0, width: 1, height: 1 };
    const paint = (width: number, height: number) =>
      harness.paint(width, height, [{ x: 0, y: 0, width, height, color: "rgb(90 90 90)" }]);
    const pixels = async (picture: ImageBitmapSource) => {
      const bitmap = await createImageBitmap(picture);
      const { width, height } = bitmap;
      const context = new OffscreenCanvas(width, height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);

      return { width, height, green: data.filter((_, i) => i % 4 === 1) };
    };
    /** Averages, because each browser makes a picture smaller in its own way. */
    const shrink = (
      large: { width: number; height: number; green: Uint8ClampedArray },
      small: HTMLCanvasElement,
    ) => {
      const sums = new Float64Array(small.width * small.height);
      const counts = new Float64Array(sums.length);

      large.green.forEach((value, i) => {
        const x = Math.floor(((i % large.width) * small.width) / large.width);
        const y = Math.floor((Math.floor(i / large.width) * small.height) / large.height);
        sums[y * small.width + x]! += value;
        counts[y * small.width + x]!++;
      });

      return sums.map((sum, i) => sum / counts[i]!);
    };
    // Tiles of the crop start at other places than those of the whole photo.
    const file = await paint(3000, 2000);
    const full = await pixels(await harness.render(file, look));
    const part = { ...whole, x: 0.25, y: 0.3, width: 0.5, height: 0.6 };
    const cut = await pixels(await harness.render(file, look, {}, part));
    let furthest = 0;
    let dusty = 0;

    cut.green.forEach((value, i) => {
      const x = 750 + (i % cut.width);
      const y = 600 + Math.floor(i / cut.width);
      furthest = Math.max(furthest, Math.abs(value - full.green[y * full.width + x]!));
      dusty += Number(value > cut.green[0]! + 20);
    });

    /** How alike the dust of a small picture and a large file is: 1 is the same, 0 has nothing in common. */
    const alike = async (width: number, height: number, format: string, crop: object = whole) => {
      const photo = await paint(width, height);
      const canvas = document.createElement("canvas");
      const settings = { ...DEFAULTS, ...look, format };
      const small = await decodeThumbnail(photo);
      await harness.engine.drawThumbnail(canvas, small, settings, 1, () => true, crop as never);
      const a = Float64Array.from((await pixels(canvas)).green);
      const large = await harness.render(photo, { ...look, format }, {}, crop as never);
      const b = shrink(await pixels(large), canvas);
      const mean = (list: Float64Array) => list.reduce((sum, v) => sum + v, 0) / list.length;
      const [meanA, meanB] = [mean(a), mean(b)];
      let [both, onlyA, onlyB] = [0, 0, 0];

      a.forEach((value, i) => {
        both += (value - meanA) * (b[i]! - meanB);
        onlyA += (value - meanA) ** 2;
        onlyB += (b[i]! - meanB) ** 2;
      });

      return { alike: both / Math.sqrt(onlyA * onlyB), strength: Math.sqrt(onlyA / onlyB) };
    };

    return {
      furthest,
      dusty,
      wide: await alike(2400, 1600, "35mm"),
      upright: await alike(1600, 2400, "35mm"),
      // Rounded to the pixel, the small picture of this one is higher than wide.
      square: await alike(2400, 1600, "35mm", { ...whole, width: 0.313 * (2 / 3), height: 0.313 }),
      large: await alike(2400, 1600, "4x5"),
    };
  });
  expect(result.dusty).toBeGreaterThan(200);
  // The random numbers that hide the steps between colours start at the corner of the picture.
  expect(result.furthest).toBeLessThanOrEqual(3);

  for (const name of ["wide", "upright", "square", "large"] as const) {
    expect(result[name].alike, name).toBeGreaterThan(0.75);
    expect(result[name].strength, name).toBeGreaterThan(0.8);
    expect(result[name].strength, name).toBeLessThan(1.3);
  }
});

test("clarity sees the whole photo, so tiles and sizes match", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(2400, 1600, [
      { x: 0, y: 0, width: 2400, height: 1600, color: "rgb(90 90 90)" },
      { x: 900, y: 0, width: 600, height: 1600, color: "rgb(160 160 160)" },
    ]);
    const develop = async (clarity: number, longSide = 0) => {
      const flat = { ...harness.FLAT, strength: 0, clarity };
      const { width } = await harness.develop(file, flat, { longSide });

      return Array.from({ length: 1200 }, (_, i) => {
        const x = Math.round(((i + 0.5) / 48) * width) - 1;

        return harness.measure({ x, y: 10, width: 2, height: 4 }).mean[0];
      });
    };
    await develop(100);
    const across = Array.from(
      { length: 40 },
      (_, i) => harness.measure({ x: 1004 + i, y: 1000, width: 1, height: 48 }).mean[0],
    );

    return {
      plain: await develop(0),
      strong: await develop(100),
      soft: await develop(-100),
      small: await develop(100, 800),
      across,
    };
  });
  const step = (row: number[]) => row[18]! - row[17]!;
  expect(step(result.strong)).toBeGreaterThan(step(result.plain) + 10);
  expect(step(result.soft)).toBeLessThan(step(result.plain) - 10);
  // Far away from the edge nothing happens.
  expect(Math.abs(result.strong[2]! - result.plain[2]!)).toBeLessThan(2);
  result.small.forEach((value, i) => expect(Math.abs(value - result.strong[i]!)).toBeLessThan(4));
  // Two tiles meet in the middle of these.
  result.across.slice(1).forEach((value, i) => {
    expect(Math.abs(value - result.across[i]!)).toBeLessThan(1.5);
  });
});

test("clarity and curves together are even across tiles, from the first drawing on", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(2400, 300, [
      { x: 0, y: 0, width: 2400, height: 300, color: "rgb(120 100 90)" },
    ]);
    const edits = { clarity: 100, whites: 40, curve: "0,20 128,150 255,255" };
    const flat = { ...harness.FLAT, strength: 0 };
    await harness.develop(file, { ...flat, ...edits });
    const at = (x: number) => harness.measure({ x, y: 100, width: 60, height: 60 }).mean;
    const both = [at(300), at(1400), at(2200)];
    await harness.develop(file, { ...flat, ...edits, clarity: 0 });

    return { both, curves: at(300) };
  });

  // A plain area has no details, so clarity must not change it.
  for (const color of result.both) {
    expect(distance(color, result.curves)).toBeLessThan(0.6);
  }
});

test("a small export of a crop needs little memory, and its tiles are the same picture", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { WHOLE } = await import("/src/engine/crop.ts" as string);
    const gl = harness.canvas.getContext("webgl2")!;
    const sizes: number[] = [];
    const upload = gl.texImage2D.bind(gl) as (...values: unknown[]) => void;
    gl.texImage2D = ((...values: unknown[]) => {
      sizes.push(...(values.slice(3, 5) as number[]));
      upload(...values);
    }) as typeof gl.texImage2D;
    const flat = { ...harness.FLAT, strength: 0 };
    // Fine lines that never repeat, which show every difference in how the photo is reduced.
    const lines = Array.from({ length: 900 }, (_, i) => ({
      x: Math.round(i * 10.7 + (i % 7)),
      y: 0,
      width: 2 + (i % 5),
      height: 2400,
      color: `rgb(${(i * 53) % 256} ${(i * 97) % 256} ${(i * 31) % 256})`,
    }));
    const file = await harness.paint(9600, 2400, lines);
    const strip = { ...WHOLE, x: 0.0125, width: 0.975, y: 0.4, height: 0.2 };
    const size = await harness.develop(file, flat, { longSide: 2048 }, strip);
    const read = (from: number) =>
      Array.from(
        { length: 60 },
        (_, i) => harness.measure({ x: from + i, y: 20, width: 1, height: 1 }).mean,
      );
    // The second tile starts at 1024. In the right half alone, the same place is at the start of the first one.
    const joined = read(1024);
    const largest = Math.max(...sizes);
    await harness.develop(file, flat, { longSide: 1024 }, { ...strip, x: 0.5, width: 0.4875 });

    return { size, largest, joined, alone: read(0) };
  });
  expect(result.size.width).toBe(2048);
  expect(result.largest).toBeLessThanOrEqual(2560);
  result.joined.forEach((color, i) => {
    expect(distance(color, result.alone[i]!), `${i}`).toBeLessThan(3);
  });
});

test("counts tones and reads colours without changing the picture", async ({ page }) => {
  const result = await page.evaluate(async (corners) => {
    const { harness } = window;
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const { engine, canvas } = harness;
    const file = await harness.paint(800, 600, corners);
    canvas.width = 400;
    canvas.height = 300;
    engine.stage = { ...engine.stage, compare: "off" };
    let counted: (counts: Uint32Array) => void = () => {};
    const counts = new Promise<Uint32Array>((resolve) => {
      counted = resolve;
    });
    await engine.show({ id: "a", file, seed: 1 });
    const drawn = new Promise((resolve) => {
      engine.onLook = ({ film }) => film && resolve(film);
    });
    // The colour of blue is off, but the picker must still say that it is blue.
    const settings = {
      ...DEFAULTS,
      ...harness.FLAT,
      strength: 0,
      mixBlueSaturation: -100,
      mixPurpleSaturation: -100,
    };
    engine.update(settings, false);
    await drawn;
    await harness.lookAtScreen();
    const at = () => harness.measure({ x: 90, y: 220, width: 8, height: 8 }).mean;
    const before = at();
    engine.onHistogram = counted;
    engine.invalidate();
    const histogram = [...(await counts)];
    const color = engine.colorAt(94, 224)!.map((value) => value * 255) as [number, number, number];
    const outside = engine.colorAt(-5, 10);
    // Counts that arrive after the photo was closed belong to nothing on screen.
    let late = 0;
    engine.onHistogram = () => late++;
    await harness.lookAtScreen();
    engine.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await engine.show({ id: "a", file, seed: 1 });
    await harness.lookAtScreen();

    return { before, after: at(), color, outside, histogram, late };
  }, CORNERS);
  expect(distance(result.color, [50, 80, 200])).toBeLessThan(4);
  expect(result.outside).toBeUndefined();
  expect(result.late).toBe(0);
  expect(Math.max(...result.before) - Math.min(...result.before)).toBeLessThan(25);
  expect(distance(result.after, result.before)).toBeLessThan(1);
  // Two of four areas have 200 in red, which is in group 50. Each channel counts every pixel once.
  const sums = [0, 64, 128].map((start) =>
    result.histogram.slice(start, start + 64).reduce((sum, count) => sum + count, 0),
  );
  expect(new Set(sums).size).toBe(1);
  expect(result.histogram.slice(49, 52).reduce((a, b) => a + b, 0) / sums[0]!).toBeCloseTo(0.5, 1);
});

test("an engine that is destroyed leaves no worker behind", async ({ page }) => {
  const tables = () => page.workers().filter((worker) => worker.url().includes("tables")).length;
  const before = tables();

  for (let i = 0; i < 3; i++) {
    const { film, error } = await page.evaluate(async () => {
      const path = "/src/engine/engine.ts";
      const { Engine } = (await import(path)) as typeof import("../../src/engine/engine");
      const { DEFAULTS } = (await import(
        path.replace("engine.ts", "settings.ts")
      )) as typeof import("../../src/engine/settings");
      const engine = new Engine(document.createElement("canvas"));
      Object.assign(window, { engine });
      const drawn = new Promise<string>((resolve) => {
        engine.onLook = (look) => look.film && resolve(look.film);
      });
      engine.update({ ...DEFAULTS }, true);
      const name = await drawn;
      const file = await window.harness.load("/tests/fixtures/rotated.jpg");
      const waiting = engine
        .renderFull(
          { id: "a", file, seed: 1 },
          { ...DEFAULTS },
          64,
          8,
          () => {},
          () => {},
        )
        .then(
          () => "finished",
          (problem: Error) => problem.message,
        );
      engine.destroy();

      return { film: name, error: await waiting };
    });
    expect(film).toBe("kodak_portra_400");
    expect(error).toBe("The engine was destroyed");
  }

  await expect.poll(tables).toBe(before);
});

test("a smaller picture keeps its shape to the nearest pixel", async ({ page }) => {
  const sizes = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(2400, 1600, []);
    const found = [];

    for (const longSide of [500, 799, 1080]) {
      const { width, height } = await harness.develop(file, { strength: 0 }, { longSide });
      found.push([width, height]);
    }

    return found;
  });
  expect(sizes).toEqual([
    [500, 333],
    [799, 533],
    [1080, 720],
  ]);
});

test("a comparison keeps fine patterns, also when the viewer has loaded a larger part", async ({
  page,
}) => {
  const { mean, loaded } = await page.evaluate(async () => {
    const { harness } = window;
    const { engine, canvas } = harness;
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const settings = { ...DEFAULTS, strength: 0 };
    // Lines as far apart as the pixels of the small picture: without care, it shows only the lines or only the gaps.
    const lines = Array.from({ length: 400 }, (_, i) => ({
      x: 600 + i * 3,
      y: 200,
      width: 1,
      height: 900,
      color: "white",
    }));
    const file = await harness.paint(2700, 1400, [
      { x: 0, y: 0, width: 2700, height: 1400, color: "black" },
      ...lines,
    ]);
    const crop = {
      x: 600 / 2700,
      y: 200 / 1400,
      width: 1200 / 2700,
      height: 900 / 1400,
      angle: 0,
      turns: 0,
      flip: false,
    } as const;
    [canvas.width, canvas.height] = [1400, 1050];
    engine.stage = { ...engine.stage, compare: "off" };
    engine.update(settings, false);
    await engine.show({ id: "lines", file, seed: 1, crop });
    const viewer = engine as unknown as { open: { detail?: object } };

    for (let i = 0; i < 100 && !viewer.open.detail; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const target = document.createElement("canvas");
    await engine.drawOpen(target, settings, { width: 400, height: 300 }, () => true);
    const { data } = target.getContext("2d")!.getImageData(100, 100, 200, 100);
    let sum = 0;

    for (let i = 0; i < data.length; i += 4) {
      sum += data[i]!;
    }

    return {
      mean: sum / (data.length / 4),
      loaded: viewer.open.detail !== undefined,
    };
  });
  expect(loaded).toBe(true);
  // One white line on two black ones is 85, or 156 when the light itself is added up. Only gaps would be 0.
  expect(mean).toBeGreaterThan(70);
  expect(mean).toBeLessThan(170);
});

test("a close-up in the comparison is the same picture as in the viewer, and stays sharp", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { engine, canvas } = harness;
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const settings = { ...DEFAULTS, film: "fujifilm_velvia_50", softness: 0, grain: 0 };
    const lines = Array.from({ length: 100 }, (_, i) => ({
      x: 2000 + i * 4,
      y: 1300,
      width: 2,
      height: 400,
      color: "rgb(220 120 60)",
    }));
    const file = await harness.paint(4400, 3000, [
      { x: 0, y: 0, width: 4400, height: 3000, color: "rgb(40 60 90)" },
      ...lines,
    ]);
    const size = { width: 440, height: 300 };
    [canvas.width, canvas.height] = [size.width, size.height];
    const fit = { ...engine.stage, compare: "off" as const, original: false };
    engine.stage = fit;
    engine.update(settings, false);
    await engine.show({ id: "close", file, seed: 1 });
    await harness.lookAtScreen();
    const target = document.createElement("canvas");
    const place = { zoom: 10, x: 0.5, y: 0.5 };
    const read = () =>
      target.getContext("2d")!.getImageData(0, 0, target.width, target.height).data;
    const noise = (data: Uint8ClampedArray) => {
      const reds = Array.from({ length: 80 }, (_, x) => data[(150 * target.width + 180 + x) * 4]!);
      const mean = reds.reduce((sum, red) => sum + red) / 80;

      return Math.sqrt(reds.reduce((sum, red) => sum + (red - mean) ** 2, 0) / 80);
    };
    let times = 0;
    const isThere = new Promise<void>((resolve) => {
      engine.onFullSize = () => {
        times++;
        resolve();
      };
    });
    const draw = (at = place) => engine.drawOpen(target, settings, size, () => true, at);
    engine.setComparing(true);
    await draw();
    const soft = noise(read());
    await isThere;
    // The viewer behind the window shows the whole photo, and needs no details for itself.
    engine.invalidate();
    await harness.lookAtScreen();
    await draw();
    const close = read();
    const sharp = noise(close);
    await draw({ ...place, x: 0.45 });
    engine.invalidate();
    await harness.lookAtScreen();
    await draw();
    const again = noise(read());
    engine.setComparing(false);
    await harness.lookAtScreen();
    const viewer = engine as unknown as { full?: object; open: { detail?: object } };
    const isFree = !viewer.full && !viewer.open.detail;

    engine.stage = { ...fit, zoom: 1, centerX: 0.5, centerY: 0.5 };
    engine.invalidate();

    for (let i = 0; i < 200 && times < 2; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    await harness.lookAtScreen();
    const seen = harness.measure({ x: 0, y: 0, width: 440, height: 300 }).mean;
    const mean = [0, 1, 2].map((k) => {
      let sum = 0;

      for (let i = k; i < close.length; i += 4) {
        sum += close[i]!;
      }

      return sum / (close.length / 4);
    });

    return { soft, sharp, again, isFree, seen, mean };
  });
  expect(result.sharp).toBeGreaterThan(40);
  // Safari makes photos smaller in a sharper way than the others.
  expect(result.soft).toBeLessThan(result.sharp * 0.7);
  expect(result.again).toBeCloseTo(result.sharp, 0);
  expect(result.isFree, "the full size takes no memory afterwards").toBe(true);
  result.mean.forEach((value, k) => expect(Math.abs(value - result.seen[k]!)).toBeLessThan(1));
});

test("a close-up gets the full size whenever it has more pixels, and gives it back when the viewer cannot use it", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { engine, canvas } = harness;
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const viewer = engine as unknown as {
      full?: { id: string; pixels?: object };
      open: { detail?: { part: object }; decoded: { look: { linear: boolean } } };
    };
    const target = document.createElement("canvas");
    const size = { width: 300, height: 200 };
    const show = async (id: string, width: number, height: number) => {
      const area = { x: 0, y: 0, width, height, color: "rgb(90 120 60)" };
      const file = await harness.paint(width, height, [area]);
      await engine.show({ id, file, seed: 1 });
      await harness.lookAtScreen();

      return file;
    };
    engine.update(DEFAULTS, false);
    [canvas.width, canvas.height] = [300, 200];
    engine.stage = { ...engine.stage, compare: "off", zoom: 0 };
    engine.setComparing(true);

    // Only a little larger than the picture that is always there.
    await show("little", 2700, 1800);
    const isThere = new Promise<void>((resolve) => {
      engine.onFullSize = resolve;
    });
    const place = { zoom: 9, x: 0.5, y: 0.5 };
    await engine.drawOpen(target, DEFAULTS, size, () => true, place);
    await isThere;
    await engine.drawOpen(target, DEFAULTS, size, () => true, place);
    const little = viewer.open.detail !== undefined;

    // This RAW photo is developed at half size first, with 2001 pixels.
    await engine.show({ id: "half", file: await harness.raw(4001, 603, "stripes"), seed: 1 });
    await harness.lookAtScreen();
    const isDeveloped = new Promise<void>((resolve) => {
      engine.onFullSize = resolve;
    });
    const narrow = { width: 300, height: 45 };
    const closer = { ...place, zoom: 2300 / 300 };
    const before = engine.photoSize;
    await engine.drawOpen(target, DEFAULTS, narrow, () => true, closer);
    await isDeveloped;
    await harness.lookAtScreen();
    await engine.drawOpen(target, DEFAULTS, narrow, () => true, closer);
    const half = viewer.open.detail !== undefined;
    // Another object would make the page draw all compared films again.
    const isSameSize = before !== undefined && engine.photoSize === before;

    // The window closes while the photo is still being decoded.
    await show("late", 2700, 1800);
    const decode = window.createImageBitmap.bind(window) as (
      ...values: unknown[]
    ) => Promise<ImageBitmap>;
    let goOn = () => {};
    const isHeld = new Promise<void>((resolve) => {
      goOn = resolve;
    });
    let begun = 0;
    let closed = 0;
    window.createImageBitmap = (async (...values: unknown[]) => {
      begun++;
      await isHeld;
      const bitmap = await decode(...values);
      const close = bitmap.close.bind(bitmap);
      bitmap.close = () => {
        closed++;
        close();
      };

      return bitmap;
    }) as typeof window.createImageBitmap;
    await engine.drawOpen(target, DEFAULTS, size, () => true, place);

    for (let i = 0; i < 100 && begun === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    engine.setComparing(false);
    await harness.lookAtScreen();
    goOn();

    for (let i = 0; i < 100 && closed < begun; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    window.createImageBitmap = decode as typeof window.createImageBitmap;
    const late = { begun: begun > 0, open: begun - closed, full: viewer.full !== undefined };
    engine.setComparing(true);

    return { little, half, isSameSize, late };
  });
  expect(result).toEqual({
    little: true,
    half: true,
    isSameSize: true,
    late: { begun: true, open: 0, full: false },
  });
});

test("the comparison leaves nothing of a RAW photo that the viewer cannot draw", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { engine, canvas } = harness;
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const viewer = engine as unknown as {
      full?: { id: string; pixels?: object };
      open: {
        detail?: { part: { left: number; width: number }; smaller: boolean };
        decoded: { look: { linear: boolean } };
      };
    };
    const settings = { ...DEFAULTS, strength: 0, grain: 0 };
    engine.update(settings, false);
    engine.stage = { ...engine.stage, compare: "off", zoom: 0 };
    // Stripes that the overview cannot show.
    const stripes = Array.from({ length: 1200 }, (_, i) => {
      return { x: i * 5, y: 0, width: 2, height: 4000, color: "rgb(200 200 200)" };
    });
    const file = await harness.paint(6000, 4000, stripes);
    const target = document.createElement("canvas");
    const compare = async (width: number, height: number, zoom: number) => {
      await engine.drawOpen(target, settings, { width, height }, () => true, {
        zoom,
        x: 0.5,
        y: 0.5,
      });
      const context = target.getContext("2d")!;
      const { data } = context.getImageData(target.width / 2, target.height / 2, 60, 1);
      const line = Array.from({ length: 60 }, (_, i) => data[i * 4]!);

      return line.slice(1).reduce((sum, value, i) => sum + Math.abs(value - line[i]!), 0) / 59;
    };
    /** As after a RAW photo was decoded for the comparison. */
    const open = async (id: string) => {
      engine.setComparing(true);
      engine.stage = { ...engine.stage, zoom: 0 };
      [canvas.width, canvas.height] = [300, 200];
      await engine.show({ id, file, seed: 1 });
      await harness.lookAtScreen();
      viewer.open.decoded.look = { ...viewer.open.decoded.look, linear: true };
      const bitmap = await createImageBitmap(file);
      const pixels = { kind: "bitmap", bitmap, width: 6000, height: 4000 };

      return { id, pixels };
    };
    const kept = () => [viewer.full?.pixels, viewer.open.detail].filter(Boolean).length;

    const wide = await open("wide");
    viewer.full = { id: "wide" };
    const soft = await compare(1800, 1200, 1.8);
    viewer.full = wide;
    await compare(300, 200, 20);
    // With the usual extra around it, this is too much at once. The part from before is too small.
    const sharp = await compare(1800, 1200, 1.8);

    // This part covers what the viewer needs, but would get jagged there.
    viewer.full = await open("jagged");
    await compare(2400, 1600, 2);
    const { part, smaller } = viewer.open.detail!;
    const jagged = { smaller, covers: part.left <= 0.16 && part.left + part.width >= 0.84 };
    [canvas.width, canvas.height] = [2550, 1500];
    engine.stage = { ...engine.stage, zoom: 0.625 };
    const during = kept();
    engine.setComparing(false);
    await harness.lookAtScreen();
    const after = kept();

    // The viewer looks at another place, and there is no memory for it.
    viewer.full = await open("full");
    await compare(1500, 1000, 2);
    [canvas.width, canvas.height] = [600, 400];
    engine.stage = { ...engine.stage, zoom: 1, centerX: 1, centerY: 0.5 };
    const isLoaded = kept();
    const memory = harness.watchMemory();
    memory.broken = 0;
    engine.setComparing(false);
    await harness.lookAtScreen();

    return { soft, sharp, jagged, during, after, isLoaded, failed: kept(), asked: memory.requests };
  });
  // Safari makes photos smaller in a sharper way than the others.
  expect(result.sharp).toBeGreaterThan(result.soft * 1.4);
  expect(result).toMatchObject({
    jagged: { smaller: false, covers: true },
    during: 2,
    after: 0,
    isLoaded: 2,
    failed: 0,
  });
  expect(result.asked).toBeGreaterThan(0);
});

test("a comparison never shows another photo or crop than the one it was asked for", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const { engine } = harness;
    const { DEFAULTS } = await import("/src/engine/settings.ts" as string);
    const { WHOLE } = await import("/src/engine/crop.ts" as string);
    const paint = (left: string, right: string) =>
      harness.paint(400, 300, [
        { x: 0, y: 0, width: 200, height: 300, color: left },
        { x: 200, y: 0, width: 200, height: 300, color: right },
      ]);
    const [red, blue] = [
      await paint("rgb(200 60 50)", "rgb(60 140 60)"),
      await paint("rgb(50 60 200)", "rgb(50 60 200)"),
    ];
    const target = document.createElement("canvas");
    const draw = (film: string) =>
      engine.drawOpen(target, { ...DEFAULTS, film }, { width: 200, height: 150 }, () => true);
    const nothing = await draw("kodak_gold_200");
    await engine.show({ id: "red", file: red, seed: 1 });
    const asked = await draw("kodak_gold_200");
    const beforeCrop = draw("kodak_portra_160");
    engine.setCrop("red", { ...WHOLE, width: 0.5 });
    const crop = await beforeCrop;
    // The viewer can show the whole photo, to choose another crop, before the picture is there.
    const beforeWhole = draw("fujifilm_velvia_50");
    engine.stage = { ...engine.stage, whole: true };
    const isDrawn = await beforeWhole;
    const [r, g] = target.getContext("2d")!.getImageData(180, 75, 1, 1).data;
    engine.stage = { ...engine.stage, whole: false };
    const beforePhoto = draw("kodak_ektar_100");
    await engine.show({ id: "blue", file: blue, seed: 1 });

    return { nothing, asked, crop, isDrawn, isRed: r! > g! + 50, photo: await beforePhoto };
  });
  expect(result).toEqual({
    nothing: false,
    asked: true,
    crop: false,
    isDrawn: true,
    isRed: true,
    photo: false,
  });
});

test("colours are the same in browsers without wide colours", async ({ page, browserName }) => {
  const { looks, wide } = await page.evaluate(async () => {
    const { harness } = window;
    const colors = ["red", "lime", "blue", "rgb(255 60 50)", "rgb(255 220 150)", "white"];
    const gray = { x: 0, y: 0, width: 360, height: 60, color: "rgb(76 76 76)" };
    const paint = (size: number) =>
      harness.paint(360, 60, [
        gray,
        ...colors.map((color, i) => ({
          x: i * 60 + 30 - size / 2,
          y: 30 - size / 2,
          width: size,
          height: size,
          color,
        })),
      ]);
    const large = await paint(40);
    // Clarity compares a place with what is around it.
    const small = await paint(12);
    const develop = async (change: object) => {
      const file = "clarity" in change ? small : large;
      await harness.develop(file, { film: "fujifilm_velvia_50", grain: 0, halation: 0, ...change });

      return colors.map(
        (_, i) => harness.measure({ x: i * 60 + 28, y: 28, width: 4, height: 4 }).mean,
      );
    };
    const changes = { plain: {}, lamps: { lights: 3 }, clarity: { clarity: 100 } };
    const gl = harness.canvas.getContext("webgl2")!;
    const wide = "unpackColorSpace" in gl && gl.unpackColorSpace === "display-p3";
    const looks = [];

    for (const [name, change] of Object.entries(changes)) {
      const usual = await develop(change);

      if (wide) {
        gl.unpackColorSpace = "srgb";
      }

      looks.push({ name, usual, basic: await develop(change) });

      if (wide) {
        gl.unpackColorSpace = "display-p3";
      }
    }

    return { looks, wide };
  });

  // Otherwise both are the same, and this only checks the colours themselves.
  expect(wide || browserName === "webkit").toBe(true);

  for (const { name, usual, basic } of looks) {
    // Firefox reads pure blue as 244 in P3, and the others as 245. Brighter lamps start there, so one step counts a lot.
    const [strict, loose] = browserName === "firefox" ? [9, 25] : [4, 9];
    const limit = name === "lamps" ? loose : strict;
    usual.forEach((color, i) => {
      expect(distance(color, basic[i]!), `${name}, colour ${i}`).toBeLessThan(limit);
    });
  }

  // Each one is still itself, neither pale nor black.
  const colors = looks[0]!.basic;
  expect(distance(colors[0]!, [210, 90, 75])).toBeLessThan(8);
  expect(distance(colors[1]!, [68, 162, 84])).toBeLessThan(8);
  expect(distance(colors[2]!, [126, 86, 188])).toBeLessThan(8);
});

test("the colours of RAW photos stay", async ({ page }) => {
  const color = await page.evaluate(async () => {
    const { harness } = window;
    await harness.develop(await harness.raw(320, 240, "color"), {
      film: "fujifilm_velvia_50",
      grain: 0,
      halation: 0,
      lights: 3,
      clarity: 50,
    });

    return harness.measure({ x: 140, y: 100, width: 40, height: 40 }).mean;
  });
  expect(distance(color, [189, 60, 35])).toBeLessThan(5);
});

test("the file for video programs has the colours of the photo", async ({ page }) => {
  // Everything that a colour table cannot hold is on here, and must stay out of the file.
  const local = { grain: 200, halation: 300, clarity: 80, vignette: -80, leak: 60, dust: 100 };
  const looks = [
    { film: "kodak_portra_400", contrast: 20, curve: "0,20 255,235", mixRedHue: 40 },
    { film: "cinestill_800t" },
    { film: "arri_alexa", strength: 70 },
  ];
  const colors: Rgb[] = [
    [0, 0, 0],
    [255, 255, 255],
    [128, 128, 128],
    [200, 60, 50],
    [60, 170, 80],
    [50, 80, 200],
    [224, 172, 140],
  ];

  for (const look of looks) {
    const [text, photo] = await page.evaluate(
      async ([wanted, extra, list]) => {
        const { harness } = window;
        const file = await harness.paint(
          list.length * 16,
          16,
          list.map((color, i) => ({
            x: i * 16,
            y: 0,
            width: 16,
            height: 16,
            color: `rgb(${color.join(" ")})`,
          })),
        );
        await harness.develop(file, { ...wanted, ...harness.FLAT });
        const shown = list.map(
          (_, i) => harness.measure({ x: i * 16 + 4, y: 4, width: 8, height: 8 }).mean,
        );

        return [await harness.cube({ ...wanted, ...extra }), shown] as const;
      },
      [look, local, colors] as const,
    );
    const rows = text.split("\n").filter((line) => /^\d/.test(line));
    expect(text).toContain("LUT_3D_SIZE 33\n");
    expect(rows).toHaveLength(33 ** 3);
    const table = rows.map((row) => row.split(" ").map((value) => Number(value) * 255) as Rgb);

    for (const [i, color] of colors.entries()) {
      const place = color.map((value) => (value / 255) * 32);
      const low = place.map((value) => Math.min(31, Math.floor(value)));
      const mixed: Rgb = [0, 0, 0];

      for (let corner = 0; corner < 8; corner++) {
        const [r, g, b] = [corner & 1, (corner >> 1) & 1, corner >> 2] as const;
        const share = [r, g, b].reduce((product, bit, k) => {
          const part = place[k]! - low[k]!;

          return product * (bit ? part : 1 - part);
        }, 1);
        const row = table[((low[2]! + b) * 33 + low[1]! + g) * 33 + low[0]! + r]!;
        row.forEach((value, k) => {
          mixed[k]! += share * value;
        });
      }

      expect(distance(mixed, photo[i]!), `${look.film} ${color}`).toBeLessThan(3);
    }
  }
});
