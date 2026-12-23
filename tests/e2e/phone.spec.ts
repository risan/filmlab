import { expect, test } from "@playwright/test";
import { addPhotos, fixture, openApp } from "./app-page";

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

test("shows the photo and the controls on a phone held sideways", async ({ page }) => {
  for (const [width, height] of [
    [812, 375],
    [667, 375],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openApp(page);
    const picture = (await page.locator(".area .frame").boundingBox())!;
    expect(picture.height).toBeGreaterThan(130);
    await expect(page.getByRole("slider", { name: "Compare original and film" })).toBeInViewport();
    await expect(page.getByRole("tab", { name: "Look" })).toBeInViewport();
  }
});

test("shares finished photos, and drops them when the choices change", async ({ page }) => {
  await page.addInitScript(() => {
    const shared: string[][] = [];
    Object.assign(window, { shared });
    navigator.canShare = () => true;
    navigator.share = async (data) => {
      shared.push(data!.files!.map((file) => file.name));
    };
  });
  await openApp(page);
  await page
    .getByTestId("photo-files")
    .setInputFiles([fixture("rotated.jpg"), fixture("photo.webp")]);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Save 2 photos" }).click();
  await page.getByRole("button", { name: "Share or save to Photos" }).click();
  expect(await page.evaluate(() => (window as unknown as { shared: string[][] }).shared)).toEqual([
    ["rotated Portra 400.jpg", "photo Portra 400.jpg"],
  ]);
  // Without sharing, several photos arrive as one file.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("filmlab.zip");
  await page.getByRole("button", { name: "This photo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Share or save to Photos" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Save photo" })).toBeVisible();
});
