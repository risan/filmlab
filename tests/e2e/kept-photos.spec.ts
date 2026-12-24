import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Page } from "@playwright/test";
import { addPhotos, fixture, openApp, openTab, waitForPhoto } from "./app-page";

/** The windows of tests are private ones, where Safari does not store files. There, use a normal one. */
const test = base.extend({
  context: async (
    { browserName, playwright, context, baseURL, viewport, deviceScaleFactor },
    use,
  ) => {
    if (browserName !== "webkit") {
      await use(context);

      return;
    }

    const folder = mkdtempSync(join(tmpdir(), "filmlab-"));
    const normal = await playwright.webkit.launchPersistentContext(folder, {
      baseURL,
      viewport,
      deviceScaleFactor,
    });
    await use(normal);
    await normal.close();
    rmSync(folder, { recursive: true, force: true });
  },
});

const frames = (page: Page) => page.getByRole("button", { name: /^Photo \d/ });
const names = (page: Page) =>
  frames(page).evaluateAll((all) => all.map((frame) => frame.getAttribute("aria-label")));
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** What the browser has stored: the number of photos, of files and their size. */
const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ photos: number; files: number; bytes: number; looks: unknown[] }>((resolve) => {
        const open = indexedDB.open("filmlab");
        open.addEventListener("success", () => {
          const transaction = open.result.transaction(["photos", "files"]);
          const photos = transaction.objectStore("photos").getAll();
          const files = transaction.objectStore("files").getAll();
          transaction.addEventListener("complete", () => {
            open.result.close();
            resolve({
              photos: photos.result.length,
              files: files.result.length,
              bytes: files.result.reduce((sum: number, file: File) => sum + file.size, 0),
              looks: photos.result.map((photo) => [photo.own?.contrast, photo.crop?.turns]),
            });
          });
        });
      }),
  );

test("photos, their own looks and crops are still there after a reload", async ({ page }) => {
  const watch = await openApp(page);
  expect(await stored(page)).toMatchObject({ photos: 0, files: 0 });
  await addPhotos(page, "rotated.jpg", "photo.dng", "photo.heic");
  await button(page, "Photo 2, photo.dng").click();
  await button(page, "This photo only").click();
  await openTab(page, "Edit");
  const contrast = page.getByRole("spinbutton", { name: "Contrast, exact value" });
  await contrast.fill("35");
  await contrast.press("Enter");
  await openTab(page, "Crop");
  await button(page, "Turn right").click();
  await expect.poll(async () => (await stored(page)).looks).toContainEqual([35, 1]);

  // The last change is made in the moment before the page goes.
  await button(page, "Turn right").click();
  await page.reload();
  await waitForPhoto(page);
  expect(await names(page)).toEqual([
    "Photo 1, rotated.jpg",
    "Photo 2, photo.dng",
    "Photo 3, photo.heic",
  ]);
  await expect(page.getByText("Your 3 photos are still here.")).toBeVisible();
  // The one that was open, with everything that was done to it.
  await expect(button(page, "Photo 2, photo.dng")).toHaveAttribute("aria-current", "true");
  await expect(button(page, "This photo only")).toHaveAttribute("aria-pressed", "true");
  await openTab(page, "Edit");
  await expect(contrast).toHaveValue("35");
  expect((await stored(page)).looks).toContainEqual([35, 2]);
  await button(page, "Photo 1, rotated.jpg").click();
  await expect(contrast).toHaveValue("0");
  // It opens and can be saved like before.
  await page.keyboard.press("Control+s");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /^Save 3 photos/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  expect(watch.problems).toEqual([]);
});

test("removed photos are deleted from the browser, and can be brought back at once", async ({
  page,
}) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await expect.poll(() => stored(page)).toMatchObject({ photos: 2, files: 2 });
  await button(page, "Remove photo.webp").click();
  const { size } = new Blob([readFileSync(fixture("rotated.jpg"))]);
  await expect.poll(() => stored(page)).toMatchObject({ photos: 1, files: 1, bytes: size });
  await addPhotos(page, "photo.webp", "photo.heic");
  await expect.poll(() => stored(page)).toMatchObject({ photos: 3, files: 3 });

  // From a fresh page, so the files come out of the storage that is being emptied.
  await page.reload();
  await waitForPhoto(page);
  await button(page, "Remove all").first().click();
  await expect(page.getByText("Drop photos here")).toBeVisible();
  await expect.poll(() => stored(page)).toMatchObject({ photos: 0, files: 0 });
  await button(page, "Bring back").click();
  await waitForPhoto(page);
  await expect(frames(page)).toHaveCount(3);
  await expect.poll(() => stored(page)).toMatchObject({ photos: 3, files: 3 });
  await page.reload();
  await waitForPhoto(page);
  await expect(frames(page)).toHaveCount(3);
  await expect(page.getByRole("alert")).toHaveCount(0);

  await button(page, "Help").click();
  await button(page, "Remove all photos").click();
  await expect.poll(() => stored(page)).toMatchObject({ photos: 0, files: 0 });
  await page.reload();
  await expect(page.getByText("Sample photos.")).toBeVisible();
});

test("two tabs show the same photos and edits", async ({ page, context }) => {
  await openApp(page);
  const other = await context.newPage();
  await openApp(other);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await expect(button(other, "Photo 2, photo.webp")).toBeVisible();
  await expect(other.getByText("Sample photos.")).toBeHidden();
  await openTab(other, "Crop");
  await button(other, "Turn right").click();
  await expect.poll(async () => (await stored(page)).looks).toContainEqual([undefined, 1]);
  // Seen from here: a crop that is not the whole photo can be reset.
  await openTab(page, "Crop");
  await expect(button(page, "Reset crop")).toBeEnabled();
  await button(other, "Remove all").first().click();
  await expect(page.getByText("Drop photos here")).toBeVisible();
  await button(other, "Bring back").click();
  await expect(frames(page)).toHaveCount(2);
  await expect.poll(() => stored(page)).toMatchObject({ photos: 2, files: 2 });
});

test("a photo that ended the page does not end it again", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await expect.poll(() => stored(page)).toMatchObject({ photos: 2 });
  // What stays behind when the browser stops the page in the middle of it.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("done")) {
      const id = localStorage.getItem("filmlab.open");
      sessionStorage.setItem("filmlab.opening", JSON.stringify([id]));
      sessionStorage.setItem("done", "yes");
    }
  });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("may be too large for this device");
  await expect(page.getByText("Opening photo…")).toBeHidden();
  await button(page, "Photo 2, photo.webp").click();
  await expect(page.getByRole("alert")).toBeHidden();
  await button(page, "Photo 1, rotated.jpg").click();
  await button(page, "Open it again").click();
  await expect(page.locator(".frame .handle")).toBeVisible();

  // Leaving in the middle of opening is no such end.
  await page.reload();
  await page.reload();
  await waitForPhoto(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

base(
  "a private window in Safari says that it does not keep photos",
  async ({ page, browserName }) => {
    base.skip(browserName !== "webkit", "Other browsers do keep them until the window is closed");
    await openApp(page);
    await addPhotos(page, "rotated.jpg");
    await expect(page.getByText("could not keep all photos")).toBeVisible();
    await expect.poll(() => stored(page)).toMatchObject({ photos: 0, files: 0 });
  },
);

test("says so when there is no room, and goes on without storage", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (value instanceof File && value.name === "photo.heic") {
        throw new DOMException("Full", "QuotaExceededError");
      }

      return put.call(this, value, key);
    };
  });
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.heic", "photo.webp");
  await expect(page.getByText("could not keep all photos")).toBeVisible();
  // The others are stored, and nothing is left of the one that did not fit.
  await expect.poll(() => stored(page)).toMatchObject({ photos: 2, files: 2 });
  await expect(frames(page)).toHaveCount(3);

  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", {
      value: {
        open() {
          throw new DOMException("Blocked", "SecurityError");
        },
      },
    });
  });
  await page.reload();
  await expect(page.getByText("Sample photos.")).toBeVisible();
  await addPhotos(page, "rotated.jpg");
  await expect(page.getByText("could not keep all photos")).toBeVisible();
});
