import { expect, test } from "@playwright/test";
import { securityHeaders, waitForPhoto } from "./app-page";

test("the page about a film shows its pictures, and opens the app with that film", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  await page.route("**/films/**", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...securityHeaders } });
  });
  await page.goto("/films/");
  await expect(page.locator(".films li")).toHaveCount(53);
  await page.getByRole("link", { name: "Kodak Gold 200" }).click();
  await expect(page).toHaveTitle(/^Kodak Gold 200 film simulation/);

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
  await page.getByRole("link", { name: "Try it on your photos" }).click();
  await waitForPhoto(page);
  await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();
  await expect(page.getByRole("link", { name: "About this film" })).toHaveAttribute(
    "href",
    "/films/kodak-gold-200/",
  );
});
