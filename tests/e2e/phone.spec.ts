import { expect, test } from "@playwright/test";
import { addPhotos, openApp } from "./app-page";

test("keeps every button on the screen of a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openApp(page);

  for (const name of ["Undo", "Add photos", "Save", "Result only", "Hold for original"]) {
    const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(box.x + box.width, name).toBeLessThanOrEqual(360);
  }
});

test("fits a phone screen and every control can be reached", async ({ page }) => {
  await openApp(page);
  const { width } = page.viewportSize()!;

  for (const name of ["Add photos", "Save", "Side by side", "100%"]) {
    const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(box.x + box.width, name).toBeLessThanOrEqual(width);
  }

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
  await addPhotos(page, "photo.heic");
  await page.getByRole("button", { name: "CineStill 800T" }).tap();
  await expect(page.getByRole("heading", { name: "CineStill 800T" })).toBeVisible();
  const strength = page.getByRole("slider", { name: "Strength" });
  await strength.scrollIntoViewIfNeeded();
  await expect(strength).toBeInViewport();
});
