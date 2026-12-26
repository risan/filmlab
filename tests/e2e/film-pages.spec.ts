import { expect, test, type Locator, type Page } from "@playwright/test";
import { securityHeaders, waitForPhoto } from "./app-page";

/** Under the headers of the live site, and without a way to other servers. */
async function protect(page: Page, baseURL: string): Promise<string[]> {
  const outside: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();

    if (!url.startsWith(baseURL)) {
      outside.push(url);
      await route.abort();
    } else if (url.includes("/films/")) {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), ...securityHeaders } });
    } else {
      await route.continue();
    }
  });

  return outside;
}

test("the page about a film shows its pictures, and opens the app with that film", async ({
  page,
  baseURL,
}) => {
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  const outside = await protect(page, baseURL!);
  await page.goto("/films/");
  await expect(page.locator(".films li")).toHaveCount(63);
  await page.getByRole("link", { name: "Kodak Gold 200" }).click();
  await expect(page).toHaveTitle(/^Kodak Gold 200 film simulation/);

  await expect(page.locator("main .pair img")).toHaveCount(6);

  for (const picture of await page.locator("main .pair img").all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect
      .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(400);
  }

  await expect(page.getByRole("img", { name: "Characteristic curves" })).toBeVisible();

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }

  expect(problems).toEqual([]);
  expect(outside).toEqual([]);
  await page.getByRole("link", { name: "Try it on your photos" }).click();
  await waitForPhoto(page);
  await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();
  await expect(page.getByRole("link", { name: "About this film" })).toHaveAttribute(
    "href",
    "/films/kodak-gold-200/",
  );
});

/** Contrast of the text of a link with what is behind it, as WCAG 2 defines it. */
const contrastOf = (link: Locator) =>
  link.evaluate((element) => {
    const context = document.createElement("canvas").getContext("2d")!;
    const { color, backgroundColor } = getComputedStyle(element);
    const [low, high] = [color, backgroundColor]
      .map((paint) => {
        context.fillStyle = paint;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
          const part = value / 255;

          return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
        });

        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      })
      .toSorted((x, y) => x - y);

    return (high! + 0.05) / (low! + 0.05);
  });

for (const colorScheme of ["light", "dark"] as const) {
  test(`the film pages can be read without JavaScript, on a phone in ${colorScheme} mode`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      colorScheme,
      javaScriptEnabled: false,
      viewport: { width: 320, height: 640 },
    });
    const page = await context.newPage();
    const outside = await protect(page, baseURL!);
    const width = () => page.evaluate(() => document.documentElement.scrollWidth);
    const paper = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    await page.goto("/films/");
    await expect(page.locator(".films li")).toHaveCount(63);
    expect(await width()).toBe(320);
    const [brightness] = /\d+/.exec(await paper())!;
    expect(Number(brightness) > 128).toBe(colorScheme === "light");

    await page.getByRole("link", { name: "Kodak Vision3 500T" }).click();
    await expect(page.getByText("ISO 500")).toBeVisible();
    await expect(page.locator("main .pair img")).toHaveCount(6);
    expect(await width()).toBe(320);
    const button = page.getByRole("link", { name: "Try it on your photos" });
    expect(await contrastOf(button)).toBeGreaterThan(4.5);
    await button.hover();
    await page.waitForTimeout(300);
    expect(await contrastOf(button)).toBeGreaterThan(4.5);
    expect(outside).toEqual([]);
    await context.close();
  });
}
