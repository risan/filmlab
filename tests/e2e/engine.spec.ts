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
  expect(distance(seen.collection.colors[0]!, [217, 45, 40])).toBeLessThan(5);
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

  const [background] = result.at(-1)!;
  const glow = result[12]![0];
  expect(glow[0] - background[0], "red glow around the lamp").toBeGreaterThan(20);
  expect(glow[0], "the glow is red").toBeGreaterThan(glow[2] + 20);
});

test("grain follows the film and the slider, and keeps the brightness", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { harness } = window;
    const file = await harness.paint(1600, 400, [
      { x: 0, y: 0, width: 1600, height: 400, color: "rgb(118 118 118)" },
    ]);
    const measure = async (film: string, grain: number, longSide = 0) => {
      await harness.develop(file, { film, grain }, { longSide });

      return harness.measure({ x: 100, y: 50, width: 600, height: 100 });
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

test("large photos are reduced while they are read, and keep their real size", async ({ page }) => {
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
        whole += values[0] instanceof Blob ? 1 : 0;

        return open(...values);
      },
    });
    const thumbnail = await io.decodeThumbnail(jpeg, () => true);
    const look = async (file: File) => {
      const { overview, fullWidth, fullHeight } = await io.decodeOverview(file, "srgb", {});

      return [overview.width, overview.height, fullWidth, fullHeight] as number[];
    };

    return {
      thumbnail: [thumbnail.width, thumbnail.height],
      jpeg: await look(jpeg),
      raw: await look(await harness.raw(6000, 4000)),
      whole,
    };
  });
  expect(result).toMatchObject({
    thumbnail: [256, 171],
    jpeg: [2560, 1707, 6000, 4000],
    whole: 0,
  });
  const [width, , fullWidth, fullHeight] = result.raw;
  expect(width).toBeGreaterThan(1900);
  expect(width).toBeLessThan(3300);
  expect([fullWidth, fullHeight]).toEqual([6000, 4000]);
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
      developed += (values[0] as { fullLimit?: number }).fullLimit ? 1 : 0;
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
      const { width = 0, height = 0 } = values.at(-1) as { width?: number; height?: number };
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
    await new Promise((resolve) => setTimeout(resolve, 500));
    const before = await look();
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
