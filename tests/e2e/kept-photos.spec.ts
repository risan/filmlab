import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Page } from "@playwright/test";
import { addPhotos, choose, fixture, openApp, openFinish, openTab, waitForPhoto } from "./app-page";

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
      serviceWorkers: "block",
    });
    await use(normal);
    await normal.close();
    rmSync(folder, { recursive: true, force: true });
  },
});

interface Write {
  time: number;
  record: { id: string; removed?: boolean; crop?: { turns: number; angle: number } };
}

declare global {
  interface Window {
    /** The photos that the page has given to the storage. */
    writes: Write[];
    /** Lets everything run that does not wait for a timer or for the browser. */
    withoutWaiting(): Promise<void>;
  }
}

const watchWrites = (page: Page) =>
  page.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    window.writes = [];
    window.withoutWaiting = async () => {
      for (let i = 0; i < 100; i++) {
        await Promise.resolve();
      }
    };
    IDBObjectStore.prototype.put = function (...values) {
      if (this.name === "photos") {
        window.writes.push({ time: performance.now(), record: values[0] });
      }

      return put.apply(this, values);
    };
  });

const frames = (page: Page) => page.getByRole("button", { name: /^Photo \d/ });
const names = (page: Page) =>
  frames(page).evaluateAll((all) => all.map((frame) => frame.getAttribute("aria-label")));
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** What the browser has stored: the number of photos, of files and their size. */
const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{
        photos: number;
        files: number;
        bytes: number;
        ids: string[];
        looks: unknown[];
        removed: number;
        thumbnails: number;
      }>((resolve) => {
        const open = indexedDB.open("filmlab");
        open.addEventListener("success", () => {
          const transaction = open.result.transaction(["photos", "files"]);
          const photos = transaction.objectStore("photos").getAll();
          const files = transaction.objectStore("files").getAll();
          transaction.addEventListener("complete", () => {
            open.result.close();
            resolve({
              photos: photos.result.length,
              ids: photos.result.map(({ id }) => id).sort(),
              files: files.result.length,
              bytes: files.result.reduce((sum: number, file: File) => sum + file.size, 0),
              removed: photos.result.filter((photo) => photo.removed).length,
              thumbnails: photos.result.filter(
                (photo) => photo.preview?.picture instanceof ArrayBuffer,
              ).length,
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

test("photos that come and go quickly after a reload are stored", async ({ page }) => {
  await page.addInitScript(() => {
    const { put } = IDBObjectStore.prototype;
    const fail = (error: unknown) => {
      document.documentElement.dataset.failed = String(error);
    };
    IDBObjectStore.prototype.put = function (...values) {
      this.transaction.addEventListener("abort", () => fail(this.transaction.error));

      try {
        return put.apply(this, values);
      } catch (error) {
        fail(error);
        throw error;
      }
    };
  });
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp", "photo.heic");
  // Never blobs, which Safari cannot store in the moment before a page ends, or again after a reload.
  await expect.poll(async () => (await stored(page)).thumbnails).toBe(3);

  for (let i = 0; i < 3; i++) {
    await page.reload();
    await waitForPhoto(page);

    for (let j = 0; j < 4; j++) {
      await button(page, "Remove all").first().click();
      await button(page, "Bring back").click();
      await waitForPhoto(page);
      await expect.poll(() => stored(page)).toMatchObject({ photos: 3, removed: 0, thumbnails: 3 });
    }

    await expect(page.locator("[data-failed]")).toHaveCount(0);
  }
});

test("photos come back without a small picture that cannot be read, and get a new one", async ({
  page,
}) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp", "photo.heic");
  await expect.poll(async () => (await stored(page)).thumbnails).toBe(3);
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open("filmlab");
        open.addEventListener("success", () => {
          const transaction = open.result.transaction("photos", "readwrite");
          const records = transaction.objectStore("photos");
          const all = records.getAll();
          all.addEventListener("success", () => {
            const [first, second, third] = all.result;
            const { picture } = first.preview;
            // The way that the first version stored it, and two that make no sense.
            const blob = new Blob([picture], { type: "image/jpeg" });
            records.put({ ...first, preview: undefined, thumbnail: { width: 9, picture: blob } });
            records.put({ ...second, preview: { width: 160n, height: 120, picture } });
            records.put({ ...third, preview: { width: 9, height: 9, picture: null } });
          });
          transaction.addEventListener("complete", () => {
            open.result.close();
            resolve(undefined);
          });
        });
      }),
  );
  await page.reload();
  await waitForPhoto(page);
  await expect(frames(page)).toHaveCount(3);
  await expect.poll(async () => (await stored(page)).thumbnails).toBe(3);
});

test("a single edit is stored at once, and a moving slider only now and then", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp", "photo.heic");
  await expect.poll(async () => (await stored(page)).thumbnails).toBe(3);
  await openTab(page, "Crop");
  await page.waitForTimeout(500);
  await watchWrites(page);
  // Safari drops what is still waiting when the page ends. Coming back to the page has nothing to store.
  const atOnce = await button(page, "Turn right").evaluate(async (turn: HTMLElement) => {
    document.dispatchEvent(new Event("visibilitychange"));
    turn.click();
    await window.withoutWaiting();

    return window.writes.map(({ record }) => record.crop?.turns);
  });
  expect(atOnce).toEqual([1]);

  // Edits have a pause now. A photo that goes or comes back does not wait for its end.
  const marks = await page.evaluate(async () => {
    const press = async (name: string) => {
      const found = [...document.querySelectorAll("button")].find(
        (one) => (one.ariaLabel ?? one.textContent.trim()) === name,
      );
      window.writes.length = 0;
      found!.click();
      await window.withoutWaiting();

      return window.writes.map(({ record }) => record.removed === true);
    };
    // Drawing can take longer than the pause, so the clock stands still.
    const now = performance.now();
    performance.now = () => now;
    await press("Turn right");
    const marks = { gone: await press("Remove photo.heic"), back: await press("Bring back") };
    // The clock of the browser again.
    delete (performance as { now?: () => number }).now;

    return marks;
  });
  expect(marks).toEqual({ gone: [true], back: [false] });
  await page.waitForTimeout(400);

  // Also while a removed photo can still be brought back.
  await button(page, "Remove photo.heic").click();
  await expect(button(page, "Bring back")).toBeVisible();
  await expect.poll(async () => (await stored(page)).removed).toBe(1);
  await page.waitForTimeout(400);
  const { times, turns, first, isLast } = await page
    .getByRole("slider", { name: "Straighten" })
    .evaluate(async (slider: HTMLInputElement) => {
      const { writes } = window;
      writes.length = 0;
      /** When the page had time for something, about every 20 milliseconds. */
      const turns: number[] = [];
      const elapsed = () => performance.now() - turns[0]!;
      const takeTurn = async () => {
        await window.withoutWaiting();
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
      };
      const move = (value: number) => {
        turns.push(performance.now());
        slider.value = String(value);
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      };
      move(0.5);
      await window.withoutWaiting();
      const first = writes.length;

      // A slow computer needs longer for the same number of movements.
      for (let i = 1; elapsed() < 1000 || (writes.length < 3 && elapsed() < 15_000); i++) {
        await takeTurn();
        move((i % 20) / 2 + 1);
      }

      // Where the slider stopped is stored as well, and then nothing more.
      const isLast = () => writes.at(-1)?.record.crop?.angle === Number(slider.value);

      for (let rest = 0; rest < 20 && elapsed() < 20_000; rest += isLast() ? 1 : 0) {
        await takeTurn();
        turns.push(performance.now());
      }

      return { times: writes.map(({ time }) => time), turns, first, isLast: isLast() };
    });
  expect(first).toBe(1);
  expect(isLast).toBe(true);
  expect(times.length).toBeGreaterThan(3);

  for (const [i, time] of times.slice(1).entries()) {
    const due = times[i]! + 300;
    // The storage may take a moment longer for one than for the next.
    expect(time).toBeGreaterThan(due - 50);
    // Counted in turns, because a slow computer is late with everything.
    expect(turns.filter((turn) => turn > due && turn < time).length).toBeLessThan(4);
  }
});

test("removed photos are deleted from the browser, and can be brought back at once", async ({
  page,
}) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await expect.poll(() => stored(page)).toMatchObject({ photos: 2, files: 2 });
  await button(page, "Photo 2, photo.webp").click();
  await button(page, "Remove photo.webp").click();
  await button(page, "Bring back").click();
  await expect(button(page, "Photo 2, photo.webp")).toHaveAttribute("aria-current", "true");
  await button(page, "Remove photo.webp").click();
  // The file is deleted when the message with the way back has gone.
  expect(await stored(page)).toMatchObject({ photos: 2, files: 2 });
  const { size } = new Blob([readFileSync(fixture("rotated.jpg"))]);
  await expect
    .poll(() => stored(page), { timeout: 15_000 })
    .toMatchObject({ photos: 1, files: 1, bytes: size });
  await addPhotos(page, "photo.webp", "photo.heic");
  await expect.poll(() => stored(page)).toMatchObject({ photos: 3, files: 3 });

  // From a fresh page, so the files come out of the storage that is being emptied.
  await page.reload();
  await waitForPhoto(page);
  await button(page, "Remove all").first().click();
  await expect(page.getByText("Drop photos here")).toBeVisible();
  await expect.poll(() => stored(page)).toMatchObject({ photos: 3, files: 3, removed: 3 });
  const { ids } = await stored(page);
  // Edits wait for a moment, but this must not: a page that ends before would delete the photos.
  // Until it is done, the browser asks before it leaves.
  await watchWrites(page);
  const back = await button(page, "Bring back").evaluate(async (back: HTMLElement) => {
    back.click();
    await window.withoutWaiting();
    // Looked at first, because the question before leaving stores what is still waiting.
    const ids = window.writes
      .filter(({ record }) => !record.removed)
      .map(({ record }) => record.id);

    return {
      // A photo may be stored again when it gets its small picture.
      ids: [...new Set(ids)].sort(),
      asks: !dispatchEvent(new Event("beforeunload", { cancelable: true })),
    };
  });
  expect(back).toEqual({ ids, asks: true });
  await expect.poll(() => stored(page)).toMatchObject({ photos: 3, files: 3, removed: 0 });
  expect(
    await page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true }))),
  ).toBe(true);
  await page.reload();
  await waitForPhoto(page);
  // Not only three frames, because there are three sample photos as well.
  await expect
    .poll(() => names(page))
    .toEqual(["Photo 1, rotated.jpg", "Photo 2, photo.webp", "Photo 3, photo.heic"]);
  await expect(page.getByRole("alert")).toHaveCount(0);

  await button(page, "Help").click();
  await button(page, "Remove all photos").click();
  await expect(page.getByText("Drop photos here")).toBeVisible();
  // Leaving at once deletes them as well.
  await page.reload();
  await expect(page.getByText("Sample photos.")).toBeVisible();
  await expect.poll(() => stored(page)).toMatchObject({ photos: 0, files: 0 });
});

test("the tab that was opened last keeps the photos, and the other one says so", async ({
  page,
  context,
}) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await expect.poll(() => stored(page)).toMatchObject({ photos: 2 });
  const newer = await context.newPage();
  await openApp(newer);
  await expect(frames(newer)).toHaveCount(2);
  const note = (tab: Page) => tab.getByText("Film Lab is open in a newer tab");
  await expect(note(page)).toBeVisible();
  await expect(note(newer)).toBeHidden();

  // The older one goes on, but can neither delete nor change what is stored.
  await page.locator(".film", { hasText: "Velvia 50" }).click();
  await button(page, "Remove rotated.jpg").click();
  await openFinish(page);
  await choose(page, "Border", "White");
  expect(await page.evaluate(() => localStorage.getItem("filmlab.finish"))).toBeNull();
  await openTab(newer, "Crop");
  await button(newer, "Turn right").click();
  await expect.poll(async () => (await stored(page)).looks).toContainEqual([undefined, 1]);
  expect(await stored(page)).toMatchObject({ photos: 2, files: 2 });
  await button(page, "Go on here").click();
  await expect(frames(page)).toHaveCount(2);
  await expect(page.getByRole("heading", { name: "Kodak Portra 400" })).toBeVisible();
  await expect(note(page)).toBeHidden();
  await expect(note(newer)).toBeVisible();
});

test("photos are stored at once, also when the page goes away in the middle of it", async ({
  page,
  browserName,
}) => {
  await openApp(page);
  const buffer = readFileSync(fixture("rotated.jpg"));
  const many = Array.from({ length: 30 }, (_, i) => ({
    name: `${i + 1}.jpg`,
    mimeType: "image/jpeg",
    buffer,
  }));
  const questions: string[] = [];
  page.on("dialog", async (dialog) => {
    questions.push(dialog.type());
    await dialog.accept();
  });
  await page.getByTestId("photo-files").setInputFiles(many);
  await expect(frames(page)).toHaveCount(30);
  await page.reload();

  // Safari drops what still waits, so there somebody has to agree first.
  if (browserName === "webkit") {
    expect(questions).toEqual(["beforeunload"]);
    await expect(page.getByRole("button", { name: "Photo 1, 1.jpg" })).toBeVisible();
  } else {
    await expect(frames(page)).toHaveCount(30);
    expect((await names(page)).slice(8, 10)).toEqual(["Photo 9, 9.jpg", "Photo 10, 10.jpg"]);
  }

  await expect(page.getByText("Opening photo…")).toBeHidden();
});

test("a photo that ended the page does not end it again", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await expect.poll(() => stored(page)).toMatchObject({ photos: 2 });
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("filmlab.opening")))
    .toBe("[]");
  const mark = JSON.stringify([await page.evaluate(() => localStorage.getItem("filmlab.open"))]);

  // Every photo is marked while it is decoded.
  await page.evaluate(() => {
    const store = Storage.prototype.setItem;
    const marks: string[] = [];
    Object.assign(window, { marks });
    Storage.prototype.setItem = function (key: string, value: string) {
      marks.push(value);
      store.call(this, key, value);
    };
  });
  await button(page, "Photo 2, photo.webp").click();
  await expect(page.locator(".frame .handle")).toBeVisible();
  await button(page, "Photo 1, rotated.jpg").click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { marks: string[] }).marks))
    .toContain(mark);

  // What stays behind when the browser stops the page in the middle of it.
  await page.addInitScript((value) => {
    if (!sessionStorage.getItem("done")) {
      sessionStorage.setItem("filmlab.opening", value);
      sessionStorage.setItem("done", "yes");
    }
  }, mark);

  // It stays closed until somebody asks for it, however often the page is loaded.
  for (let visit = 0; visit < 2; visit++) {
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("may be too large for this device");
    await expect(page.getByText("Opening photo…")).toBeHidden();
    await button(page, "Photo 2, photo.webp").click();
    await expect(page.getByRole("alert")).toBeHidden();
    await expect(page.locator(".frame .handle")).toBeVisible();
    await button(page, "Photo 1, rotated.jpg").click();
    await expect(page.getByRole("alert")).toBeVisible();
  }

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
    const watch = await openApp(page);
    await addPhotos(page, "rotated.jpg");
    await expect(page.getByText("could not keep all photos")).toBeVisible();
    // Each photo that is added later says so again, and nobody is asked before leaving.
    await expect(page.getByText("could not keep all photos")).toBeHidden({ timeout: 10_000 });
    await page.getByTestId("photo-files").setInputFiles(fixture("photo.webp"));
    await expect(page.getByText("could not keep all photos")).toBeVisible();
    page.on("dialog", (dialog) => watch.problems.push(dialog.type()));
    await page.reload();
    await expect(page.getByText("Sample photos.")).toBeVisible();
    expect(watch.problems).toEqual([]);
  },
);

test("says what the browser cannot store, delete or read, and goes on", async ({ page }) => {
  // Each of these makes one kind of request fail, as long as its name is set on the window.
  await page.addInitScript(() => {
    const { put, delete: remove } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if ("full" in window && value instanceof File && value.name === "photo.heic") {
        throw new DOMException("Full", "QuotaExceededError");
      }

      return put.call(this, value, key);
    };
    IDBObjectStore.prototype.delete = function (key) {
      if ("stuck" in window) {
        Object.assign(window, { tries: ((window as { tries?: number }).tries ?? 0) + 1 });
        throw new DOMException("Broken", "UnknownError");
      }

      return remove.call(this, key);
    };
  });
  const watch = await openApp(page);
  await page.evaluate(() => Object.assign(window, { full: true }));
  await addPhotos(page, "rotated.jpg", "photo.heic", "photo.webp");
  await expect(page.getByText("could not keep all photos")).toBeVisible();
  // The others are stored, and nothing is left of the one that did not fit.
  await expect.poll(() => stored(page)).toMatchObject({ photos: 2, files: 2 });
  await expect(frames(page)).toHaveCount(3);

  // Removing one makes room, but the browser does not manage to do it at first.
  await page.evaluate(() => {
    Reflect.deleteProperty(window, "full");
    Object.assign(window, { stuck: true });
  });
  await button(page, "Remove rotated.jpg").click();
  await expect(page.getByText("could not delete the removed photos yet")).toBeVisible({
    timeout: 15_000,
  });
  expect(await stored(page)).toMatchObject({ photos: 2, files: 2 });
  // It tries again every few seconds, not all the time.
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => (window as { tries?: number }).tries)).toBeLessThan(4);
  await page.evaluate(() => Reflect.deleteProperty(window, "stuck"));
  const sizes = ["photo.heic", "photo.webp"].map((name) => readFileSync(fixture(name)).length);
  await expect
    .poll(() => stored(page), { timeout: 15_000 })
    .toMatchObject({ photos: 2, files: 2, bytes: sizes[0]! + sizes[1]! });

  // A photo that cannot be read stays stored, and does not keep the others away.
  await page.addInitScript(() => {
    const { get } = IDBObjectStore.prototype;
    let count = 0;
    IDBObjectStore.prototype.get = function (key) {
      if (count++ === 0) {
        throw new DOMException("Broken", "UnknownError");
      }

      return get.call(this, key);
    };
  });
  await page.reload();
  await expect(page.getByText("Some of your photos could not be read")).toBeVisible();
  await expect(frames(page)).toHaveCount(1);
  await page.waitForTimeout(500);
  expect(await stored(page)).toMatchObject({ photos: 2, files: 2 });

  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("Blocked", "SecurityError");
    };
  });
  await page.reload();
  await expect(page.getByText("Sample photos.")).toBeVisible();
  await addPhotos(page, "rotated.jpg");
  await expect(page.getByText("could not keep all photos")).toBeVisible();
  // Nothing of this is an error of the site, so nothing is reported.
  expect(watch.problems).toEqual([]);
});

test("a copied look is kept for all photos or for none", async ({ page }) => {
  await page.addInitScript(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (value: { order?: number }, key?: IDBValidKey) {
      const test = window as { failing?: boolean; last?: number };
      test.last = Math.max(test.last ?? 0, value.order ?? 0);

      if (test.failing && value.order === test.last) {
        throw new DOMException("Full", "QuotaExceededError");
      }

      return put.call(this, value, key);
    };
  });
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp", "photo.heic");
  await button(page, "This photo only").click();
  await openTab(page, "Edit");
  await page.getByRole("spinbutton", { name: "Contrast, exact value" }).fill("20");
  await page.keyboard.press("Enter");
  /** How many photos have the look. */
  const looks = async () =>
    (await stored(page)).looks.filter((look) => (look as unknown[])[0] === 20).length;
  await expect.poll(looks).toBe(1);

  // The last photo cannot be stored, so neither is the one before it.
  await page.evaluate(() => Object.assign(window, { failing: true }));
  await button(page, "Copy this look to other photos").click();
  await button(page, "Choose all").click();
  await button(page, "Copy to 2 photos").click();
  await expect(page.getByText("could not keep your last change")).toBeVisible();
  expect(await looks()).toBe(1);
  // The next change stores them all.
  await page.evaluate(() => Object.assign(window, { failing: false }));
  await page.getByRole("spinbutton", { name: "Warmth, exact value" }).fill("5");
  await page.keyboard.press("Enter");
  await expect.poll(looks).toBe(3);
});

test("a link that comes while the kept photos are read is for the photo that was open", async ({
  page,
}) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await page.getByRole("button", { name: "Photo 2, photo.webp" }).click();
  await page.getByRole("button", { name: "This photo only" }).click();
  await expect.poll(async () => (await stored(page)).looks).toContainEqual([0, undefined]);
  // Reads the files slowly.
  await page.addInitScript(() => {
    const { get } = IDBObjectStore.prototype;
    const read = IDBObjectStore.prototype.getAll;
    let wait = 0;
    IDBObjectStore.prototype.getAll = function (...values) {
      wait = 1;

      return read.apply(this, values);
    };
    IDBObjectStore.prototype.get = function (key) {
      if (wait > 0) {
        wait = 0;
        location.hash = "#look=3&film=kodak_gold_200";
        dispatchEvent(new HashChangeEvent("hashchange"));
      }

      return get.call(this, key);
    };
  });
  await page.reload();
  await expect(page.getByText("This is a look on Kodak Gold 200.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();
  await page.getByRole("button", { name: "Photo 1, rotated.jpg" }).click();
  await expect(page.getByRole("heading", { name: "Kodak Portra 400" })).toBeVisible();
});

test("photos from another app leave a look for the open photo and warnings alone", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "firefox", "Its private windows have no storage for shared photos");
  const share = () =>
    page.evaluate(
      async (base64) => {
        const photo = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        const headers = { "content-type": "image/webp", "x-name": "left.webp", "x-modified": "1" };
        const cache = await caches.open("filmlab-shared");
        await cache.put("/share-photos/1/0000", new Response(photo, { headers }));
      },
      readFileSync(fixture("photo.webp"), "base64"),
    );
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await page.getByRole("button", { name: "Photo 2, photo.webp" }).click();
  await page.getByRole("button", { name: "This photo only" }).click();
  await expect.poll(async () => (await stored(page)).looks).toContainEqual([0, undefined]);
  await share();
  await page.evaluate(() => history.replaceState(null, "", "#look=3&film=kodak_gold_200"));
  await page.reload();
  await expect(frames(page)).toHaveCount(3);
  await expect(page.getByText("This is a look on Kodak Gold 200.")).toBeVisible();
  await page.getByRole("button", { name: "Photo 2, photo.webp" }).click();
  await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();
  await page.getByRole("button", { name: "Photo 3, left.webp" }).click();
  await expect(page.getByRole("heading", { name: "Kodak Portra 400" })).toBeVisible();
  await expect.poll(async () => (await stored(page)).photos).toBe(3);

  await share();
  await page.addInitScript(() => {
    const { get } = IDBObjectStore.prototype;
    let count = 0;
    IDBObjectStore.prototype.get = function (key) {
      if (count++ === 0) {
        throw new DOMException("Broken", "UnknownError");
      }

      return get.call(this, key);
    };
  });
  await page.reload();
  await expect(frames(page)).toHaveCount(3);
  await expect(page.getByText("Some of your photos could not be read")).toBeVisible();
});
