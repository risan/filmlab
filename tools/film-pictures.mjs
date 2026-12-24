/**
 * Makes the example pictures of the film pages: every sample photo on every film, as WebP in public/pictures.
 *
 * Usage: node tools/film-pictures.mjs [film id]...
 * Run it again when the engine, the film data or a default setting changes how pictures look.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const OUT = "public/pictures";
const SAMPLES = ["desert", "flowers", "night"];
const LONG_SIDE = 640;
/** For the lists of films. */
const SMALL = 320;
const QUALITY = 0.72;

const wanted = process.argv.slice(2);
const { films } = JSON.parse(readFileSync("src/engine/data/manifest.json", "utf8"));
const ids = wanted.length > 0 ? wanted : films.map((film) => film.id);
mkdirSync(OUT, { recursive: true });

const server = await createServer({
  // Another copy of this project could be on the next free port.
  server: { host: "::1", port: 5298, strictPort: true },
  logLevel: "error",
});
await server.listen();
// Software rendering, so the pictures do not depend on the computer.
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});

/** Runs in the page. Without a film, it only makes the photo smaller. */
async function draw({ sample, film, longSide, quality }) {
  const { harness } = window;
  const file = await harness.load(`/samples/${sample}.jpg`);
  const blob = film ? await harness.render(file, { film }, { longSide }) : file;
  const full = await createImageBitmap(blob);
  const scale = longSide / Math.max(full.width, full.height);
  const [width, height] = [full.width, full.height].map((side) => Math.round(side * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(full, 0, 0, width, height);
  const picture = await canvas.convertToBlob({ type: "image/webp", quality });

  return Array.from(new Uint8Array(await picture.arrayBuffer()));
}

try {
  const page = await browser.newPage();
  await page.goto("http://[::1]:5298/tests/e2e/harness.html");
  await page.waitForFunction(() => "harness" in window);
  const save = async (name, options) => {
    const bytes = await page.evaluate(draw, { quality: QUALITY, longSide: LONG_SIDE, ...options });
    writeFileSync(`${OUT}/${name}.webp`, Buffer.from(bytes));
  };

  for (const sample of SAMPLES) {
    await save(`phone-${sample}`, { sample });
  }

  for (const film of ids) {
    for (const sample of SAMPLES) {
      await save(`${film}-${sample}`, { sample, film });
    }

    await save(`${film}-small`, { sample: SAMPLES[0], film, longSide: SMALL });
    console.log(film);
  }
} finally {
  await browser.close();
  await server.close();
}
