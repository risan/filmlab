import { readFileSync } from "node:fs";
import { expect, type Locator, type Page } from "@playwright/test";

/** The headers that Cloudflare will send, because the preview server ignores public/_headers. */
export const securityHeaders = Object.fromEntries(
  readFileSync("public/_headers", "utf8")
    .split(/^\/\*$/m)[1]!
    .split(/^\/|^#/m)[0]!
    .split("\n")
    .filter((line) => line.startsWith("  "))
    .map((line) => {
      const colon = line.indexOf(":");

      return [line.slice(2, colon), line.slice(colon + 1).trim()];
    }),
);

export interface Watch {
  problems: string[];
  requests: string[];
}

/** Opens the app the way visitors get it, and collects everything that must not happen. */
export async function openApp(page: Page): Promise<Watch> {
  const watch: Watch = { problems: [], requests: [] };
  page.on("pageerror", (error) => watch.problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      watch.problems.push(message.text());
    }
  });
  page.on("request", (request) => watch.requests.push(request.url()));
  // No test may reach the real servers for errors and visits.
  await page.route("https://*.risanb.com/**", (route) => route.abort());
  await page.route("/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...securityHeaders } });
  });
  await page.goto("/");
  await waitForPhoto(page);

  return watch;
}

export async function waitForPhoto(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: /^Photo 1/ })).toBeVisible();
  await expect(page.getByText("Opening photo…")).toBeHidden();
}

export const openTab = (page: Page, name: string) => page.getByRole("tab", { name }).click();

export const fixture = (name: string) => `tests/fixtures/${name}`;

export async function addPhotos(page: Page, ...names: string[]): Promise<void> {
  await page.getByTestId("photo-files").setInputFiles(names.map(fixture));
  await expect(
    page.getByRole("button", { name: new RegExp(`^Photo ${names.length}, `) }),
  ).toBeVisible();
  await expect(page.getByText("Opening photo…")).toBeHidden();
}

/** Average colour of a small area of the visible picture. `x` and `y` run from 0 to 1 across the canvas. */
export async function colorAt(page: Page, x: number, y: number): Promise<[number, number, number]> {
  const box = (await page.locator(".area canvas").boundingBox())!;
  const shot = await page.screenshot({
    clip: { x: box.x + box.width * x - 4, y: box.y + box.height * y - 4, width: 8, height: 8 },
  });

  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const context = new OffscreenCanvas(1, 1).getContext("2d")!;
    context.drawImage(await createImageBitmap(new Blob([bytes])), 0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;

    return [r!, g!, b!] as [number, number, number];
  }, shot.toString("base64"));
}

export const difference = (a: readonly number[], b: readonly number[]) =>
  Math.max(...a.map((value, k) => Math.abs(value - b[k]!)));

/** The window with this many films, once every picture is there in its final size. */
export async function comparison(page: Page, films: number): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: "Compare films" });
  const pictures = dialog.getByRole("img", { name: /^Your photo on/ });
  await expect(pictures).toHaveCount(films);
  await expect(dialog.locator("canvas[aria-busy=true]")).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const sizes = await pictures.evaluateAll((list) =>
    (list as HTMLCanvasElement[]).map((canvas) => {
      const { width, height } = canvas.getBoundingClientRect();
      const density = Math.min(2, window.devicePixelRatio);

      return Math.max(
        Math.abs(canvas.width - width * density),
        Math.abs(canvas.height - height * density),
      );
    }),
  );
  expect(Math.max(...sizes)).toBeLessThanOrEqual(1);

  return dialog;
}

/** Chooses from a list, such as "Film format". */
export async function choose(page: Page, list: string, name: string): Promise<void> {
  await page.getByRole("combobox", { name: list, exact: true }).click();
  await page.getByRole("option", { name }).first().click();
}
