import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { addExif, readExif } from "../../src/io/exif";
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
  const camera = readExif(new Uint8Array(data).buffer)!;
  expect(camera.image.map((entry) => Buffer.from(entry.data).toString()).join()).toContain(
    "Test Phone",
  );
  const size = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(
      new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]),
    );

    return [bitmap.width, bitmap.height];
  }, data.toString("base64"));
  expect(size).toEqual([1600, 1200]);
  await expect(page.getByText("Saved to your downloads.")).toBeVisible();
});

test("a saved photo only contains the GPS location when the user wants it", async ({ page }) => {
  const original = Uint8Array.from(readFileSync(fixture("rotated.jpg"))).buffer;
  const latitude = Uint8Array.from({ length: 24 }, (_, i) => 200 + i);
  const date = new TextEncoder().encode("2026:01:02 03:04:05\0");
  const info = {
    ...readExif(original)!,
    photo: [{ tag: 0x9003, type: 2, count: 20, data: date }],
    place: [
      { tag: 1, type: 2, count: 2, data: new TextEncoder().encode("N\0") },
      { tag: 2, type: 5, count: 3, data: latitude },
    ],
  };
  const values = (entries: { tag: number; data: Uint8Array }[]) =>
    entries.map(({ tag, data }) => [tag, ...data]);
  const photo = addExif(new Blob([original]), info, 1200, 1600);
  await openApp(page);
  await page.getByTestId("photo-files").setInputFiles({
    name: "holiday.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(await photo.arrayBuffer()),
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const remove = page.getByLabel("Remove the GPS location");
  await expect(remove).toBeChecked();

  for (const removed of [true, false]) {
    await remove.setChecked(removed);
    const { data } = await save(page, "Save photo");
    // Looks at the whole file, because the reader stops at the first block it finds.
    expect(data.includes(latitude)).toBe(!removed);
    const saved = readExif(Uint8Array.from(data).buffer)!;
    expect(values(saved.place)).toEqual(removed ? [] : values(info.place));
    expect(values(saved.image)).toEqual(values(info.image));
    expect(values(saved.photo)).toEqual(values(info.photo));
  }

  // The other file types never contain it, so there is nothing to choose.
  await page.getByLabel("File type").selectOption("png");
  await expect(remove).toBeHidden();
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
  expect(name).toBe("filmlab.zip");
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
  expect(name).toBe("filmlab-presets.json");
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

test("clearing the exact value of a slider changes nothing", async ({ page }) => {
  await openApp(page);
  const exact = page.getByRole("spinbutton", { name: "Strength, exact value" });
  await exact.fill("");
  await exact.press("Enter");
  await expect(exact).toHaveValue("100");
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

/** The files inside a ZIP, without the time of day that makes every ZIP different. */
function unzip(data: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  let at = 0;

  while (data.readUInt32LE(at) === 0x04034b50) {
    const [size, name] = [data.readUInt32LE(at + 18), data.readUInt16LE(at + 26)];
    const start = at + 30 + name;
    files.set(
      data.toString("utf8", at + 30, start),
      createHash("sha256")
        .update(data.subarray(start, start + size))
        .digest("hex"),
    );
    at = start + size;
  }

  return files;
}

test("nothing can change a batch while it is being saved", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.heic");
  await page.getByRole("button", { name: "Gold 200" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const calm = unzip((await save(page, "Save 2 photos")).data);
  expect([...calm.keys()]).toEqual(["rotated Gold 200.jpg", "photo Gold 200.jpg"]);
  // Changes the film behind the window as soon as the first photo is in work, and tries to undo.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector(".progress")) {
        observer.disconnect();
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }),
        );
        [...document.querySelectorAll<HTMLButtonElement>(".film")]
          .find((button) => button.textContent!.includes("Velvia 50"))!
          .click();
      }
    });
    observer.observe(document.querySelector("dialog")!, { childList: true, subtree: true });
  });
  const disturbed = unzip((await save(page, "Save 2 photos")).data);
  expect(disturbed).toEqual(calm);
  await expect(page.locator(".film[aria-pressed=true]")).toContainText("Velvia 50");
});

test("a film that cannot be loaded says so and can be tried again", async ({ page }) => {
  await page.route("**/kodak_ektar_100.bin", (route) => route.abort());
  await openApp(page);
  await page.getByRole("button", { name: "Ektar 100" }).click();
  const notice = page.getByRole("alert").filter({ hasText: "This film could not be loaded" });
  await expect(notice).toBeVisible();
  // The picture still shows the film from before, and says so.
  await expect(page.getByRole("img", { name: "desert.jpg on Portra 400" })).toBeVisible();
  await page.unroute("**/kodak_ektar_100.bin");
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(notice).toBeHidden();
  await expect(page.getByRole("img", { name: "desert.jpg on Ektar 100" })).toBeVisible();
});

test("a page that is older than the site says that it must be reloaded", async ({ page }) => {
  await page.route("**/kodak_ektar_100.bin", (route) => route.fulfill({ status: 404 }));
  await openApp(page);
  await page.getByRole("button", { name: "Ektar 100" }).click();
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("then reload this page");
  await expect(notice.getByRole("button")).toHaveCount(0);
});

test("photos that cannot be saved are named with the reason", async ({ page }) => {
  await openApp(page);
  await page
    .getByTestId("photo-files")
    .setInputFiles([fixture("rotated.jpg"), fixture("hdr.heic")]);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const { data } = await save(page, "Save 2 photos");
  expect([...unzip(data).keys()]).toEqual(["rotated Portra 400.jpg"]);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    /Could not save hdr\.heic\..*HDR/,
  );
});

test("a film that loads slowly does not hold up the next one", async ({ page }) => {
  const waiting: (() => void)[] = [];
  await page.route("**/kodak_ektar_100.bin", async (route) => {
    await new Promise<void>((resolve) => waiting.push(resolve));
    await route.abort();
  });
  await openApp(page);
  await page.getByRole("button", { name: "Ektar 100" }).click();
  await expect(page.getByText("Loading film…")).toBeVisible();
  await expect(page.getByRole("img", { name: "desert.jpg on Portra 400" })).toBeVisible();
  // The roll already has the new name, so the old pictures must be gone there.
  const roll = page.locator(".roll canvas");
  const widths = () =>
    roll.evaluateAll((list) => list.map((canvas) => (canvas as HTMLCanvasElement).width));
  await expect.poll(async () => Math.max(...(await widths()))).toBe(3);
  await page.getByRole("button", { name: "Gold 200" }).click();
  await expect.poll(async () => Math.min(...(await widths()))).toBeGreaterThan(3);
  await expect(page.getByRole("img", { name: "desert.jpg on Gold 200" })).toBeVisible();
  await expect(page.getByText("Loading film…")).toBeHidden();

  for (const resolve of waiting) {
    resolve();
  }

  // The late failure is about a film that nobody waits for any more.
  await page.waitForTimeout(500);
  await expect(page.getByRole("alert")).toBeHidden();
  await expect(page.getByRole("img", { name: "desert.jpg on Gold 200" })).toBeVisible();
});

test("RAW photos work again after the decoder could not be loaded", async ({ page }) => {
  await openApp(page);
  await page.route("**/*.wasm", (route) => route.abort());
  await page
    .getByTestId("photo-files")
    .setInputFiles([fixture("photo.dng"), fixture("rotated.jpg")]);
  await expect(page.getByRole("alert")).toContainText("photo.dng could not be opened");
  await page.getByRole("button", { name: /^Photo 2/ }).click();
  await expect(page.getByRole("alert")).toBeHidden();
  await page.unroute("**/*.wasm");
  await page.getByRole("button", { name: /^Photo 1/ }).click();
  await expect(page.getByText("Opening photo…")).toBeHidden();
  await expect(page.getByRole("alert")).toBeHidden();
});

test("a removed photo leaves nothing behind", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  const previews = page.locator(".film canvas");
  const widths = () =>
    previews.evaluateAll((list) => list.map((canvas) => (canvas as HTMLCanvasElement).width));
  await expect.poll(async () => Math.min(...(await widths()))).toBeGreaterThan(3);
  await page.getByTestId("photo-files").setInputFiles(fixture("photo.dng"));
  // Removes both, the second one while it is still being opened.
  await page.getByRole("button", { name: "Remove photo.dng" }).click();
  await page.getByRole("button", { name: "Remove rotated.jpg" }).click();
  await expect(page.getByText("Drop photos here")).toBeVisible();
  await expect.poll(async () => Math.max(...(await widths()))).toBe(3);
});

test("a removed photo is gone even when nothing can replace it", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  const previews = page.locator(".film canvas");
  const widths = () =>
    previews.evaluateAll((list) => list.map((canvas) => (canvas as HTMLCanvasElement).width));
  await expect.poll(async () => Math.min(...(await widths()))).toBeGreaterThan(3);
  await page.evaluate(() => {
    window.createImageBitmap = () => Promise.reject(new Error("broken"));
  });
  await page.getByRole("button", { name: "Remove rotated.jpg" }).click();
  await expect(page.getByRole("alert")).toContainText("photo.webp could not be opened");
  await expect.poll(async () => Math.max(...(await widths()))).toBe(3);
});

test("zooming side by side stays at the point under the pointer", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await page.getByRole("button", { name: "Side by side" }).click();
  const area = page.locator(".area");
  const topLeft = async () => difference(await colorAt(page, 0.15, 0.4), [200, 60, 50]);
  await expect.poll(topLeft).toBeLessThan(6);
  const box = (await area.boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.dblclick(...at(0.65, 0.4));
  await expect(area).toHaveClass(/zoomed/);
  await expect.poll(topLeft).toBeLessThan(6);
  // Moves to the other corner of the photo, and goes back to the whole picture.
  await page.mouse.move(...at(0.45, 0.9));
  await page.mouse.down();
  await page.mouse.move(...at(0.05, 0.1), { steps: 4 });
  await page.mouse.up();
  await expect.poll(topLeft).toBeGreaterThan(20);
  await page.getByRole("button", { name: "Fit" }).click();
  await expect.poll(topLeft).toBeLessThan(6);
  await page.mouse.dblclick(...at(0.65, 0.4));
  await expect(area).toHaveClass(/zoomed/);
  await page.waitForTimeout(300);
  expect(await topLeft()).toBeLessThan(6);
});

test("Stop counts from the click, also when the last photo is just finished", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Nothing else happens after the encoder of a PNG file, so the download would start at once.
  await page.getByRole("combobox", { name: "File type" }).selectOption("png");
  await page.evaluate(() => {
    const convert = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = async function (options) {
      const blob = await convert.call(this, options);

      // Not for thumbnails, which are JPEG files.
      if (options?.type === "image/png") {
        [...document.querySelectorAll<HTMLButtonElement>("dialog[open] button")]
          .find((button) => button.textContent!.trim() === "Stop")!
          .click();
      }

      return blob;
    };
  });
  await page.getByRole("button", { name: "Save photo" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.waitForTimeout(500);
  expect(downloads).toBe(0);
});

test("a batch of hundred photos only draws the thumbnails on screen", async ({ page }) => {
  await openApp(page);
  const buffer = readFileSync(fixture("photo.webp"));
  await page.getByTestId("photo-files").setInputFiles(
    Array.from({ length: 100 }, (_, i) => ({
      name: `${i + 1}.webp`,
      mimeType: "image/webp",
      buffer,
    })),
  );
  const drawn = () =>
    page
      .locator(".roll canvas")
      .evaluateAll(
        (list) => list.filter((canvas) => (canvas as HTMLCanvasElement).width > 3).length,
      );
  await expect.poll(drawn).toBeGreaterThan(4);
  await page.getByRole("button", { name: /^Photo 100/ }).scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      page
        .locator(".roll canvas")
        .last()
        .evaluate((canvas) => (canvas as HTMLCanvasElement).width),
    )
    .toBeGreaterThan(3);
  expect(await drawn()).toBeLessThan(30);
});

test("the licences of all parts come with the site", async ({ request }) => {
  const text = await (await request.get("/licenses.txt")).text();

  for (const part of [
    "GNU GENERAL PUBLIC LICENSE",
    "CC BY-SA 4.0",
    "SIL OPEN FONT LICENSE",
    "Yuxi (Evan) You",
    // LibRaw and what it contains.
    "LibRaw LLC",
    "This code is licensed under a (3-clause) BSD license as follows",
    "THIS SOFTWARE IS PROVIDED BY ROLAND KARLSSON",
    "Parts of the Adobe DNG SDK 1.4",
    "typed-cstruct",
    // libheif and what it contains.
    "libde265 HEVC decoder",
    "Universite catholique de Louvain",
    "Emscripten authors",
    "Rich Felker",
    "LLVM Exceptions",
  ]) {
    expect(text.toUpperCase()).toContain(part.toUpperCase());
  }
});
