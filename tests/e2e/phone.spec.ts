import { expect, test } from "@playwright/test";
import { fixture, openApp } from "./app-page";

test("fits every phone screen, and every control can be reached", async ({ page }) => {
  await openApp(page);

  for (const [width, height] of [
    [412, 839],
    [360, 640],
    [320, 568],
    [568, 320],
    [844, 390],
  ] as const) {
    const size = { width, height };
    await page.setViewportSize(size);
    const names = [
      "Undo",
      "Redo",
      "Add photos",
      "Save",
      "Result only",
      "Hold for original",
      "Film roll",
    ];

    for (const name of [...names, "100%", "Controls"]) {
      const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
      expect(box.x, `${name} at ${width}`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} at ${width}`).toBeLessThanOrEqual(width);
      expect(Math.round(box.height), name).toBeGreaterThanOrEqual(40);
    }

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      size.width,
    );
    // The buttons under the photo end where the controls begin.
    const bar = page.locator(".bar");
    expect(await bar.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  }

  await page.setViewportSize({ width: 412, height: 839 });
  await page.locator(".film", { hasText: "CineStill 800T" }).tap();
  await expect(page.getByRole("heading", { name: "CineStill 800T" })).toBeVisible();
  const strength = page.getByRole("slider", { name: "Strength" });
  await strength.scrollIntoViewIfNeeded();
  await expect(strength).toBeInViewport();
  // Folded away, the photo gets the room, and a tab brings the controls back.
  const height = async () => (await page.locator(".area").boundingBox())!.height;
  const before = await height();
  await page.getByRole("button", { name: "Controls" }).tap();
  await expect(strength).toBeHidden();
  expect(await height()).toBeGreaterThan(before + 150);
  await page.getByRole("tab", { name: "Edit" }).tap();
  await expect(page.getByRole("slider", { name: "Contrast" })).toBeVisible();
});

test("a deleted preset with a long name can be brought back", async ({ page }) => {
  await openApp(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.getByRole("tab", { name: "Presets" }).tap();
  const name = "W".repeat(60);
  await page.getByLabel("Preset name").fill(name);
  await page.getByRole("button", { name: "Save preset" }).tap();
  await page.getByRole("button", { name: `Delete ${name}` }).tap();
  const undo = page.getByRole("button", { name: "Undo delete" });
  const box = (await undo.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await undo.tap();
  await expect(page.getByRole("button", { name: `Delete ${name}` })).toBeVisible();
});

for (const mode of ["Slider", "Result only"]) {
  test(`two fingers zoom into the photo: ${mode}`, async ({ page }) => {
    await openApp(page);
    await page.getByRole("button", { name: mode, exact: true }).tap();
    const area = page.locator(".area");
    const box = (await area.boundingBox())!;
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const touch = await page.context().newCDPSession(page);
    const fingers = (type: "touchStart" | "touchMove" | "touchEnd", gap: number, still = -gap) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd"
            ? []
            : [
                { x: middle.x + still, y: middle.y, id: 0 },
                { x: middle.x + gap, y: middle.y, id: 1 },
              ],
      });

    if (mode === "Result only") {
      // One finger looks at the original, until the second one joins.
      const original = page.getByText("Original", { exact: true });
      const touchPoints = [{ x: middle.x - 15, y: middle.y, id: 0 }];
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
      await expect(original).toBeVisible();
      await fingers("touchStart", 15);
      await expect(original).toBeHidden();
    } else {
      // Both fingers start on the comparison handle.
      await fingers("touchStart", 15);
    }

    for (const gap of [50, 80, 110]) {
      await fingers("touchMove", gap);
    }

    await fingers("touchEnd", 0);
    await expect(area).toHaveClass(/zoomed/);

    // Back again, with one finger on the handle and one on the photo.
    for (let i = 0; i < 3; i++) {
      await fingers("touchStart", 120, 0);
      await fingers("touchMove", 60, 0);
      await fingers("touchMove", 30, 0);
      await fingers("touchEnd", 0);
    }

    await expect(area).not.toHaveClass(/zoomed/);
  });
}

test("shows the photo and the controls on a phone held sideways", async ({ page }) => {
  await openApp(page);

  for (const width of [812, 667]) {
    await page.setViewportSize({ width, height: 375 });
    await expect
      .poll(async () => (await page.locator(".area .frame").boundingBox())!.height)
      .toBeGreaterThan(130);
    await expect(page.getByRole("slider", { name: "Compare original and film" })).toBeInViewport();
    await expect(page.getByRole("tab", { name: "Film" })).toBeInViewport();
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

test("the smallest crop can still be moved and enlarged with a finger", async ({ page }) => {
  await openApp(page);
  await page.getByRole("tab", { name: "Crop" }).tap();
  const box = page.getByTestId("crop");
  await expect(box).toBeVisible();
  const touch = await page.context().newCDPSession(page);
  const swipe = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const send = (type: "touchStart" | "touchMove" | "touchEnd", points: object[]) =>
      touch.send("Input.dispatchTouchEvent", { type, touchPoints: points as never });
    await send("touchStart", [{ ...from, id: 0 }]);
    await send("touchMove", [{ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, id: 0 }]);
    await send("touchMove", [{ ...to, id: 0 }]);
    await send("touchEnd", []);
  };
  const whole = (await box.boundingBox())!;
  const corner = async () => {
    const { x, y, width, height } = (await box.boundingBox())!;

    return { x: x + width, y: y + height, width, height };
  };
  await swipe({ x: whole.x + whole.width - 6, y: whole.y + whole.height - 6 }, whole);
  const small = await corner();
  expect(small.width).toBeLessThan(whole.width * 0.07);
  // Dragging what is cut off moves the part to keep.
  const middle = { x: whole.x + whole.width * 0.6, y: whole.y + whole.height * 0.6 };
  await swipe(middle, { x: middle.x + 60, y: middle.y + 40 });
  const shifted = await corner();
  expect(shifted.x - small.x).toBeCloseTo(60, -0.5);
  expect(shifted.width).toBeCloseTo(small.width, 0);
  // A finger just outside of the corner makes it larger again.
  const outside = { x: shifted.x + 10, y: shifted.y + 10 };
  await swipe(outside, { x: outside.x + 80, y: outside.y + 60 });
  const larger = await corner();
  expect(larger.width).toBeGreaterThan(small.width + 60);
  expect(larger.height).toBeGreaterThan(small.height + 40);
});

test("a long list stays above the keyboard of a phone", async ({ page }) => {
  await openApp(page);
  await page.getByRole("tab", { name: "Darkroom" }).tap();
  await page.getByText("Scan or print", { exact: true }).tap();
  const paper = page.getByRole("combobox", { name: "Scan or paper", exact: true });
  await paper.scrollIntoViewIfNeeded();
  await paper.tap();
  const search = page.getByRole("combobox", { name: "Search scan or paper" });
  await expect(search).toBeVisible();
  // No keyboard until somebody wants to search.
  await expect(search).not.toBeFocused();
  await search.tap();
  // Some browsers cover the lower part of the page, without telling the page itself.
  await page.evaluate(() => {
    const view = window.visualViewport!;
    Object.defineProperty(view, "height", { value: 400 });
    view.dispatchEvent(new Event("resize"));
  });
  await search.fill("2383");
  const choice = page.getByRole("option", { name: "Kodak Vision 2383" });
  await expect
    .poll(async () => {
      const box = (await choice.boundingBox())!;

      return box.y + box.height;
    })
    .toBeLessThanOrEqual(400);
  expect((await search.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await choice.tap();
  await expect(paper).toHaveText("Kodak Vision 2383");
});

test("a film becomes a favourite with the heart next to its name, not by accident on its picture", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Favourite", exact: true }).tap();
  const mark = page.getByRole("img", { name: "Favourite: Kodak Portra 400" });
  await expect(mark).toBeVisible();
  await page.locator(".film", { hasText: "Gold 200" }).tap();
  await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();
  // A finger on the mark chooses the film.
  const { x, y, width, height } = (await mark.boundingBox())!;
  await page.touchscreen.tap(x + width / 2, y + height / 2);
  await expect(page.getByRole("heading", { name: "Kodak Portra 400" })).toBeVisible();
  await expect(mark).toBeVisible();
});

test("the names on the two halves never cover each other, however narrow the photo is", async ({
  page,
}) => {
  await openApp(page);
  // The film with the longest name on screen.
  await page.getByRole("button", { name: "Colour negative", exact: true }).tap();
  const names = await page
    .locator(".film .name")
    .evaluateAll((all) => all.map((name) => name.textContent!.trim()));
  const longest = names.toSorted((a, b) => b.length - a.length)[0]!;
  await page.locator(".film", { hasText: longest }).first().tap();
  const [original, film] = [page.locator(".area .tag.left"), page.locator(".area .tag.right")];
  await expect(film).toHaveText(longest);
  const photo = page.locator(".area .frame");
  const area = page.locator(".area");
  const widths: number[] = [];

  for (const shape of [
    "Original",
    "1:1",
    "Instagram post 4:5",
    "Instagram and TikTok story 9:16",
  ]) {
    await page.setViewportSize({ width: 412, height: 839 });
    await page.getByRole("tab", { name: "Crop" }).tap();
    await page.getByRole("button", { name: shape, exact: true }).tap();
    await page.getByRole("tab", { name: "Film" }).tap();

    for (const [width, height] of [
      [412, 839],
      [360, 640],
      [320, 568],
      [568, 320],
      [1280, 800],
    ] as const) {
      await page.setViewportSize({ width, height });
      const where = `${shape} at ${width}`;
      await expect(async () => {
        const [a, b, box, room] = (await Promise.all(
          [original, film, photo, area].map((part) => part.boundingBox()),
        )) as { x: number; y: number; width: number; height: number }[];
        expect(a!.x + a!.width, where).toBeLessThan(b!.x);

        for (const tag of [a!, b!]) {
          expect(tag.x, where).toBeGreaterThanOrEqual(room!.x);
          expect(tag.x + tag.width, where).toBeLessThanOrEqual(room!.x + room!.width);
          expect(tag.y, where).toBeGreaterThanOrEqual(box!.y);
          expect(tag.y + tag.height, where).toBeLessThanOrEqual(box!.y + box!.height);
          // On one line.
          expect(tag.height, where).toBeLessThan(30);
        }

        widths.push(box!.width);
      }).toPass({ timeout: 4000 });
    }
  }

  // From smaller than one name to wider than both.
  expect(Math.min(...widths)).toBeLessThan(60);
  expect(Math.max(...widths)).toBeGreaterThan(300);
});
