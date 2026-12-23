import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { readExif } from "../../src/io/exif";
import { addPhotos, colorAt, difference, fixture, openApp } from "./app-page";

const slider = (page: Page, name: string) => page.getByRole("slider", { name, exact: true });

async function setSlider(page: Page, name: string, value: string): Promise<void> {
  const exact = page.getByRole("spinbutton", { name: `${name}, exact value` });
  await exact.fill(value);
  await exact.press("Enter");
  await expect(slider(page, name)).toHaveValue(value);
}

async function save(page: Page, button: string): Promise<{ name: string; data: Buffer }> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: button }).click(),
  ]);

  return { name: download.suggestedFilename(), data: readFileSync(await download.path()) };
}

test("starts with samples, changes film, and talks to no other server", async ({
  page,
  baseURL,
}) => {
  const watch = await openApp(page);
  await expect(page.getByRole("heading", { name: "Kodak Portra 400" })).toBeVisible();
  const portra = await colorAt(page, 0.7, 0.2);
  await page.getByRole("button", { name: "Velvia 50" }).click();
  await expect(page.getByRole("heading", { name: "Fujifilm Velvia 50" })).toBeVisible();
  await expect
    .poll(async () => difference(await colorAt(page, 0.7, 0.2), portra))
    .toBeGreaterThan(5);
  expect(
    watch.requests.filter(
      (url) => !url.startsWith(baseURL!) && !url.startsWith("blob:") && !url.startsWith("data:"),
    ),
  ).toEqual([]);
  expect(watch.problems).toEqual([]);
});

test("compares by slider, side by side, and by holding a button", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  // The lower right quarter of the test photo is light gray, which film changes only a little, so look at the red one.
  const original = [200, 60, 50];
  const handle = slider(page, "Compare original and film");
  await expect
    .poll(async () => difference(await colorAt(page, 0.3, 0.3), original))
    .toBeLessThan(6);
  await handle.focus();

  for (let i = 0; i < 10; i++) {
    await handle.press("ArrowLeft");
  }

  await expect(handle).toHaveAttribute("aria-valuenow", "0");
  await expect
    .poll(async () => difference(await colorAt(page, 0.3, 0.3), original))
    .toBeGreaterThan(12);

  await page.getByRole("button", { name: "Result only" }).click();
  const hold = page.getByRole("button", { name: "Hold for original" });
  await hold.hover();
  await page.mouse.down();
  await expect
    .poll(async () => difference(await colorAt(page, 0.3, 0.3), original))
    .toBeLessThan(6);
  await page.mouse.up();
  await expect
    .poll(async () => difference(await colorAt(page, 0.3, 0.3), original))
    .toBeGreaterThan(12);

  await page.getByRole("button", { name: "Side by side" }).click();
  await expect
    .poll(async () => difference(await colorAt(page, 0.15, 0.4), original))
    .toBeLessThan(6);
  await expect
    .poll(async () => difference(await colorAt(page, 0.65, 0.4), original))
    .toBeGreaterThan(12);
});

test("sliders change the picture, undo and reset bring it back", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Result only" }).click();
  await setSlider(page, "Grain", "0");
  const before = await colorAt(page, 0.5, 0.75);
  await setSlider(page, "Brightness", "1.5");
  await expect
    .poll(async () => (await colorAt(page, 0.5, 0.75))[1] - before[1])
    .toBeGreaterThan(25);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(slider(page, "Brightness")).toHaveValue("0");
  await expect.poll(async () => difference(await colorAt(page, 0.5, 0.75), before)).toBeLessThan(3);
  await page.getByRole("button", { name: "Reset all sliders" }).click();
  await expect(slider(page, "Grain")).toHaveValue("100");
});

test("dragging a slider is one step for undo", async ({ page }) => {
  await openApp(page);
  const contrast = slider(page, "Contrast");
  await contrast.scrollIntoViewIfNeeded();
  const box = (await contrast.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(contrast).not.toHaveValue("0");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(contrast).toHaveValue("0");
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("saves one photo in full size, upright, with its camera information", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const { name, data } = await save(page, "Save photo");
  expect(name).toBe("rotated Portra 400.jpg");
  const exif = Buffer.from(readExif(new Uint8Array(data).buffer)!).toString("latin1");
  expect(exif).toContain("Test Phone");
  const size = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(
      new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]),
    );

    return [bitmap.width, bitmap.height];
  }, data.toString("base64"));
  expect(size).toEqual([1600, 1200]);
  await expect(page.getByText("Saved to your downloads.")).toBeVisible();
});

test("edits and saves HEIC, RAW and JPEG together", async ({ page }) => {
  const watch = await openApp(page);
  await addPhotos(page, "photo.heic", "photo.dng", "rotated.jpg");
  await expect(page.getByRole("button", { name: /^Photo 4/ })).toBeHidden();
  await page.getByRole("button", { name: /^Photo 2/ }).click();
  await page.getByRole("button", { name: "This photo only" }).click();
  await page.getByRole("button", { name: "Ektar 100" }).click();
  await page.getByRole("button", { name: /^Photo 1/ }).click();
  await expect(page.getByRole("heading", { name: "Kodak Portra 400" })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByLabel("Size").selectOption({ label: "1080 pixels on the long side" });
  const { name, data } = await save(page, "Save 3 photos");
  expect(name).toBe("filmsim.zip");
  const content = data.toString("latin1");
  expect(content).toContain("photo Portra 400.jpg");
  expect(content).toContain("photo Ektar 100.jpg");
  expect(content).toContain("rotated Portra 400.jpg");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByText("Not readable")).toBeHidden();
  expect(watch.problems).toEqual([]);
});

test("a broken file shows a message and does not stop the others", async ({ page }) => {
  await openApp(page);
  await page.getByTestId("photo-files").setInputFiles([
    { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") },
    { name: "broken.dng", mimeType: "", buffer: Buffer.from("not a photo") },
    { name: "good.jpg", mimeType: "image/jpeg", buffer: readFileSync(fixture("rotated.jpg")) },
  ]);
  await expect(page.getByRole("alert")).toContainText("broken.jpg could not be opened");
  await page.getByRole("button", { name: /^Photo 2/ }).click();
  await expect(page.getByRole("alert")).toContainText("broken.dng could not be opened");
  await page.getByRole("button", { name: /^Photo 3/ }).click();
  await expect(page.getByRole("alert")).toBeHidden();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const { data } = await save(page, "Save 3 photos");
  expect(data.toString("latin1")).toContain("good Portra 400.jpg");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("broken.jpg, broken.dng");
});

test("presets are saved, exported, imported and kept after a reload", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Gold 200" }).click();
  await setSlider(page, "Warmth", "25");
  await page.getByRole("tab", { name: "Presets" }).click();
  await page.getByLabel("Preset name").fill("Summer");
  await page.getByRole("button", { name: "Save preset" }).click();
  const { name, data } = await save(page, "Export file");
  expect(name).toBe("filmsim-presets.json");
  await page.getByRole("button", { name: "Delete Summer" }).click();
  await expect(page.getByRole("button", { name: "Summer" })).toBeHidden();
  await page
    .getByTestId("preset-file")
    .setInputFiles({ name, mimeType: "application/json", buffer: data });
  await expect(page.getByRole("button", { name: /^Summer/ })).toBeVisible();
  await page.getByRole("button", { name: /^Neon night/ }).click();
  await page.reload();
  await page.getByRole("tab", { name: "Presets" }).click();
  await page.getByRole("button", { name: /^Summer/ }).click();
  await page.getByRole("tab", { name: "Look" }).click();
  await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();
  await expect(slider(page, "Warmth")).toHaveValue("25");
  await page.getByRole("tab", { name: "Presets" }).click();
  await page
    .getByTestId("preset-file")
    .setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("oops") });
  await expect(page.getByText("This is not a preset file.")).toBeVisible();
});

test("the pro panel changes the picture and shows the film's curves", async ({ page }) => {
  const watch = await openApp(page);
  await page.getByRole("button", { name: "Result only" }).click();
  const before = await colorAt(page, 0.5, 0.75);
  await page.getByRole("tab", { name: "Pro" }).click();
  await page.getByText("Print", { exact: true }).click();
  await setSlider(page, "Yellow filter", "30");
  await expect
    .poll(async () => difference(await colorAt(page, 0.5, 0.75), before))
    .toBeGreaterThan(8);
  await page.getByLabel("Paper").selectOption({ label: "Kodak Vision 2383" });
  await page.getByText("Film data", { exact: true }).click();
  const chart = page.getByRole("img", { name: /^Characteristic curves/ });
  await expect(chart).toBeVisible();
  await chart.hover();
  await expect(page.locator(".at").first()).toBeVisible();
  expect(watch.problems).toEqual([]);
});

test("zooms to full size and back", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await page.getByRole("button", { name: "Result only" }).click();
  const area = (await page.locator(".area").boundingBox())!;
  await page.getByRole("button", { name: "100%" }).click();
  await expect(page.locator(".area")).toHaveClass(/zoomed/);
  // At full size the photo is larger than the screen: drag it until the red quarter fills the middle.
  await page.mouse.move(area.x + 100, area.y + 100);
  await page.mouse.down();
  await page.mouse.move(area.x + 700, area.y + 600, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await colorAt(page, 0.5, 0.5))[0]).toBeGreaterThan(130);
  await page.getByRole("button", { name: "Fit" }).click();
  await expect(page.locator(".area")).not.toHaveClass(/zoomed/);
});

test("stopping a batch saves nothing", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.heic", "photo.dng");
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Save 3 photos" }).click();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // The dialog is ready again once the photo in progress has been dropped.
  await expect(page.getByRole("button", { name: "Save 3 photos" })).toBeEnabled();
  expect(downloads).toEqual([]);
});

test("recovers when the graphics card resets", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await page.getByRole("button", { name: "Result only" }).click();
  await setSlider(page, "Grain", "0");
  const before = await colorAt(page, 0.3, 0.3);
  await page.locator(".area canvas").evaluate(async (canvas: HTMLCanvasElement) => {
    const extension = canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
    extension.loseContext();
    await new Promise((resolve) => setTimeout(resolve, 300));
    extension.restoreContext();
  });
  await expect.poll(async () => difference(await colorAt(page, 0.3, 0.3), before)).toBeLessThan(3);
  await setSlider(page, "Brightness", "1");
  await expect
    .poll(async () => difference(await colorAt(page, 0.3, 0.3), before))
    .toBeGreaterThan(10);
});
