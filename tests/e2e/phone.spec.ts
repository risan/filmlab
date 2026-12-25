import { expect, test, type Page } from "@playwright/test";
import {
  addLargePhoto,
  addPhotos,
  choose,
  comparison,
  fixture,
  linesOf,
  openApp,
  openFinish,
  openTab,
} from "./app-page";

const FINGERS = "Only in Chromium, a test can move fingers over the screen";

declare global {
  interface Window {
    /** Whether each button is there, and inside of the viewer and of the screen, on all sides. */
    buttonsInside(bar: Element): boolean[];
  }
}

const addButtonsInside = (page: Page) =>
  page.addInitScript(() => {
    window.buttonsInside = (bar) => {
      const main = document.querySelector("main")!.getBoundingClientRect();
      // What is under the viewer must not be covered.
      const viewer = bar.closest(".viewer")!.getBoundingClientRect();

      return [...bar.querySelectorAll("button")].map((button) => {
        const { width, height, left, right, top, bottom } = button.getBoundingClientRect();

        return (
          width > 20 &&
          height > 20 &&
          left >= viewer.left &&
          right <= viewer.right &&
          top >= main.top &&
          bottom <= Math.min(viewer.bottom, main.bottom, innerHeight)
        );
      });
    };
  });

const buttonsInside = (page: Page) =>
  page.evaluate(() => window.buttonsInside(document.querySelector(".viewer .bar")!));

test("all three bars fit every screen with every size of text", async ({ page }) => {
  await addButtonsInside(page);
  await openApp(page);

  /** What the bars show. People can ask their browser for larger text. */
  const measure = () =>
    page.evaluate(() => {
      const header = document.querySelector("header")!;
      const title = header.querySelector("h1")!;
      const viewer = document.querySelector(".viewer")!;
      const bar = viewer.querySelector(".bar")!;
      const tabs = document.querySelector(".tabs")!;
      const isShown = (parent: Element, part: string) =>
        parent.querySelector<HTMLElement>(part)!.getClientRects().length > 0;
      const boxes = (parts: Iterable<Element>) =>
        [...parts].map((part) => part.getBoundingClientRect());
      const end = (parts: Iterable<Element>) => Math.max(...boxes(parts).map(({ right }) => right));

      return [16, 20, 24, 32].map((text) => {
        document.documentElement.style.fontSize = `${text}px`;
        // Names that are only there for screen readers are one pixel wide.
        const names = [...tabs.querySelectorAll<HTMLElement>(".label")].filter(
          ({ offsetWidth }) => offsetWidth > 1,
        );
        const places = boxes(names);

        return {
          text,
          right: end(header.children),
          words: isShown(header, ".word"),
          photos: isShown(header, ".wide-only"),
          name: getComputedStyle(title).fontSize !== "0px",
          isCut: title.scrollWidth > title.clientWidth,
          tools: {
            room: viewer.getBoundingClientRect().width,
            buttons: window.buttonsInside(bar),
            rows: new Set(boxes(bar.children).map(({ top }) => Math.round(top))).size,
            words: [...bar.querySelectorAll(".wide-only")].map(
              (word) => word.getClientRects().length > 0,
            ),
          },
          tabs: {
            past: end(tabs.children) - tabs.getBoundingClientRect().right,
            names: names.length,
            open: tabs.querySelector<HTMLElement>("[aria-selected=true] .label")!.offsetWidth,
            gap: Math.min(...places.slice(1).map(({ left }, i) => left - places[i]!.right)),
            isCut: names.some(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth),
          },
        };
      });
    });

  for (const hasFont of [true, false]) {
    if (!hasFont) {
      // Until the font is there, and when it never comes, another one stands in.
      await page.route("**/*.woff2", (route) => route.abort());
      await page.reload();
      await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
    }

    // The longest name.
    await openTab(page, "Darkroom");

    for (const width of [
      320, 360, 390, 412, 430, 440, 480, 490, 559, 560, 600, 640, 667, 728, 844, 900, 1280,
    ]) {
      for (const height of [390, 800]) {
        await page.setViewportSize({ width, height });

        for (const seen of await measure()) {
          const { text, right, words, photos, name, isCut, tools, tabs } = seen;
          const where = `${width} x ${height}, text ${text}, ${hasFont ? "own" : "other"} font`;
          expect(right, where).toBeLessThanOrEqual(width);
          expect(tools.buttons, where).toEqual(Array(7).fill(true));
          expect(tabs.past, where).toBeLessThanOrEqual(0);
          expect(tabs.gap, where).toBeGreaterThan(3);
          expect(tabs.open, where).toBeGreaterThan(1);

          if (hasFont) {
            expect(isCut, where).toBe(false);
            expect(tabs.isCut, where).toBe(false);
            // Two rows take the room of the photo, so they are only for another font.
            expect(tools.rows, where).toBe(1);
          }

          // Nothing goes away before it has to.
          if (text === 16) {
            expect(words, where).toBe(width >= 360);
            expect(name, where).toBe(width >= 440);
            expect(photos, where).toBe(width >= 490);
            expect(tools.words, where).toEqual(Array(4).fill(tools.room >= 720));
            expect(tabs.names, where).toBe(5);
          }
        }
      }
    }
  }

  // A name that is not shown can still be read out.
  await page.setViewportSize({ width: 568, height: 320 });

  for (const name of ["Film", "Edit", "Crop", "Darkroom", "Presets"]) {
    const tab = page.getByRole("tab", { name, exact: true });
    await expect(tab).toBeVisible();
    const { width } = (await tab.locator(".label").boundingBox())!;
    expect(width > 1, name).toBe(name === "Darkroom");
  }

  // Crop has its own toolbar.
  await openTab(page, "Crop");
  await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible();
  expect(await buttonsInside(page)).toEqual([true]);
});

test("the toolbar stays on low screens with large text and a warning", async ({
  page,
  context,
}) => {
  await addButtonsInside(page);
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  const newer = await context.newPage();
  await newer.goto("/");
  await page.bringToFront();
  const goOn = page.getByRole("button", { name: "Go on here" });
  await expect(goOn).toBeVisible();

  for (const [width, height] of [
    [480, 320],
    [560, 320],
    [568, 320],
    [320, 480],
  ] as const) {
    await page.setViewportSize({ width, height });

    for (const text of [16, 24, 32]) {
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = `${size}px`;
        document.querySelector("main")!.scrollTop = 0;
      }, text);
      const where = `${width} x ${height}, text ${text}`;
      expect(await buttonsInside(page), where).toEqual(Array(7).fill(true));
      await goOn.scrollIntoViewIfNeeded();
      await expect(goOn, where).toBeInViewport({ ratio: 0.9 });
    }
  }
});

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

test("the photo has room on every phone, also between the bars of a browser", async ({ page }) => {
  await openApp(page);

  for (const [width, height, least, names, note] of [
    [320, 480, 80, false, false],
    [375, 500, 90, false, false],
    [375, 553, 120, false, false],
    [320, 568, 120, false, false],
    [390, 664, 160, false, true],
    [412, 839, 240, true, true],
    // On their sides, also phones that are wider than some computer windows.
    [568, 320, 120, false, false],
    [844, 390, 180, false, false],
    [932, 370, 160, false, false],
  ] as const) {
    await page.setViewportSize({ width, height });
    const size = `${width} by ${height}`;
    const room = async (part: string) =>
      (await page.locator(part).first().boundingBox())?.height ?? 0;
    expect(await room(".area"), size).toBeGreaterThanOrEqual(least);
    // The controls can still be used, and the roll still looks like film.
    expect(await room("#panel"), size).toBeGreaterThanOrEqual(140);
    expect(await room(".roll .frame"), size).toBe(48);
    expect(
      await page.locator(".roll .holes").evaluateAll((rows) => rows.map((row) => row.clientHeight)),
      size,
    ).toEqual([12, 12]);
    expect((await room(".roll .print")) > 0, `names at ${size}`).toBe(names);
    expect((await room(".sample")) > 0, `note at ${size}`).toBe(note);
  }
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
  test(`two fingers zoom into the photo: ${mode}`, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", FINGERS);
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

test("borders and dates fit into the save window of a phone", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Save", exact: true }).tap();
  const dialog = page.getByRole("dialog", { name: "Save" });
  await choose(page, "Border", "Polaroid");
  await choose(page, "Date", "Another day");

  for (const width of [412, 320]) {
    await page.setViewportSize({ width, height: 640 });
    expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await dialog.getByRole("button", { name: "Save photo" }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("button", { name: "Save photo" })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("img", { name: "How it will look" })).toHaveCount(1);
  }
});

test("all of the calendar can be reached on small phones and with large text", async ({ page }) => {
  await openApp(page);
  await openFinish(page);
  await choose(page, "Date", "Another day");
  const day = page.getByRole("button", { name: /^Day \d/ });

  for (const [width, height, text] of [
    [320, 568, 16],
    [320, 568, 24],
    [320, 640, 32],
    [568, 320, 16],
    [568, 320, 24],
  ] as const) {
    const where = `${width} x ${height}, text ${text}`;
    await page.setViewportSize({ width, height });
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}px`;
    }, text);
    await day.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await day.click();
    const popup = page.getByRole("dialog", { name: "Day" });
    await expect(popup, where).toBeInViewport({ ratio: 0.99 });
    const calendar = popup.locator("calendar-date");
    const cut = () => calendar.evaluate((box) => box.scrollWidth - box.clientWidth);
    expect(await cut(), where).toBe(0);

    for (const name of [/^Next/, /^Previous/, /^28 /]) {
      const button = popup.getByRole("button", { name });
      await button.scrollIntoViewIfNeeded();
      await expect(button, where).toBeInViewport({ ratio: 0.99 });
    }

    await page.keyboard.press("Escape");
    await expect(popup).toBeHidden();
  }
});

test("the smallest crop can still be moved and enlarged with a finger", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", FINGERS);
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
  const [original, film] = [0, 1].map((i) => page.locator(".names .tag").nth(i));
  await page.getByRole("button", { name: "Colour negative", exact: true }).tap();
  const widest = await page.locator(".film .name").evaluateAll((all) => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = getComputedStyle(document.querySelector(".names .tag")!).font;
    const width = (name: string) => context.measureText(name).width;

    return all.map((name) => name.textContent!.trim()).toSorted((a, b) => width(b) - width(a))[0]!;
  });
  await page.locator(".film", { hasText: widest }).first().tap();
  await expect(film!).toHaveText(widest);
  const widths: number[] = [];

  for (const [shape, ratio] of [
    ["Original", 4 / 3],
    ["Instagram post 4:5", 4 / 5],
    ["Instagram and TikTok story 9:16", 9 / 16],
  ] as const) {
    await page.setViewportSize({ width: 412, height: 839 });
    await page.getByRole("tab", { name: "Crop" }).tap();
    await page.getByRole("button", { name: shape, exact: true }).tap();
    await page.getByRole("tab", { name: "Film" }).tap();

    for (const [width, height, text] of [
      [412, 839, 16],
      [412, 839, 24],
      [360, 640, 16],
      [320, 568, 16],
      [320, 568, 24],
      [320, 480, 16],
      [568, 320, 16],
      [1280, 800, 16],
    ] as const) {
      await page.setViewportSize({ width, height });
      // People can ask their browser for larger text.
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = `${size}px`;
      }, text);
      await expect(async () => {
        const [a, b, box, room] = await page.evaluate(() =>
          [
            ...document.querySelectorAll(".names .tag"),
            document.querySelector(".area .frame")!,
            document.querySelector(".area")!,
          ].map((part) => part.getBoundingClientRect().toJSON() as DOMRect),
        );
        const where = `${shape} at ${width}, text ${text}`;
        // The photo has its new size, and is not still the one from before.
        const fitted = Math.min(room!.width, room!.height * ratio);
        expect(Math.abs(box!.width - fitted), where).toBeLessThan(2);
        expect(a!.right, where).toBeLessThan(b!.left);
        expect(a!.height, where).toBeLessThan(2 * text);
        expect(b!.height, where).toBe(a!.height);
        expect(a!.left, where).toBeGreaterThanOrEqual(room!.left);
        expect(b!.right, where).toBeLessThanOrEqual(room!.right);
        expect(a!.top, where).toBeGreaterThanOrEqual(room!.top);

        // With enough room, each one stays in its corner.
        if (box!.width > 24 + 8 + a!.width + b!.width) {
          expect(a!.left - box!.left, where).toBeCloseTo(12, 0);
          expect(box!.right - b!.right, where).toBeCloseTo(12, 0);
        }

        widths.push(box!.width);
      }).toPass({ timeout: 4000 });
    }
  }

  // From smaller than one name to wider than both.
  expect(Math.min(...widths)).toBeLessThan(60);
  expect(Math.max(...widths)).toBeGreaterThan(300);

  // The line between the halves passes behind the names, and a finger on a name still moves it.
  await page.setViewportSize({ width: 412, height: 839 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });
  // The photo gets its new size a moment after the screen.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const [photo, room] = [".area .frame", ".area"].map((part) =>
          document.querySelector(part)!.getBoundingClientRect(),
        );

        return Math.abs(photo!.height - room!.height);
      }),
    )
    .toBeLessThan(2);
  const divider = page.getByRole("slider", { name: "Compare original and film" });
  const onLine = await page.evaluate(() => {
    const names = document.querySelector<HTMLElement>(".names")!;
    const line = document.querySelector(".handle")!.getBoundingClientRect();
    const { top, height } = names.getBoundingClientRect();
    const at = [line.left + line.width / 2 + 10, top + height / 2] as const;
    const pressed = document.elementFromPoint(...at)!.className;
    names.querySelectorAll<HTMLElement>(".tag").forEach((tag) => {
      tag.style.pointerEvents = "auto";
    });
    const seen = document.elementFromPoint(...at)!.className;
    names.querySelectorAll<HTMLElement>(".tag").forEach((tag) => {
      tag.style.pointerEvents = "";
    });

    return { pressed, seen };
  });
  expect(onLine.pressed).toBe("handle");
  expect(onLine.seen).toContain("tag");
  await divider.focus();

  // A half that is almost closed loses its name, and the other one stays where it is.
  const before = await film!.boundingBox();

  for (let i = 0; i < 7; i++) {
    await page.keyboard.press("ArrowLeft");
  }

  await expect(original!).toBeHidden();
  expect(await film!.boundingBox()).toEqual(before);
});

test("looking at the original keeps its label in the corner of a narrow photo", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("tab", { name: "Crop" }).tap();
  await page.getByRole("button", { name: "Instagram and TikTok story 9:16", exact: true }).tap();
  await page.getByRole("tab", { name: "Film" }).tap();
  await page.keyboard.down("o");
  const label = page.locator(".area .tag.left");
  await expect(label).toHaveText("Original");
  const [box, photo] = [
    await label.boundingBox(),
    await page.locator(".area .frame").boundingBox(),
  ];
  expect(box!.x - photo!.x).toBeCloseTo(12, 0);
  await page.keyboard.up("o");
  await expect(label).toBeHidden();
});

test("a look is shared through the list of apps", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.share = async (data) => {
      document.title = data!.url!;
      // Closing the list is no error.
      throw new DOMException("Closed", "AbortError");
    };
  });
  await openApp(page);
  await openTab(page, "Presets");
  await page.getByRole("button", { name: /^Neon night/ }).click();
  await page.getByRole("button", { name: "Share a link to this look" }).click();
  await expect(page).toHaveTitle(/#look=3&name=Neon\+night&film=cinestill_800t/);
  await expect(page.getByLabel("could not copy the link")).toBeHidden();
});

test("the window to copy a look fits, and its button stays in sight", async ({ page }) => {
  await openApp(page);
  const files = Array.from({ length: 12 }, () => fixture("rotated.jpg"));
  await page.getByTestId("photo-files").setInputFiles(files);
  await page.getByRole("button", { name: "This photo only" }).tap();

  for (const size of [
    { width: 412, height: 839 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(size);
    await page.getByRole("button", { name: "Copy this look to other photos" }).tap();
    const dialog = page.getByRole("dialog", { name: "Copy this look" });
    await expect(dialog.getByRole("checkbox")).toHaveCount(11);
    const copy = dialog.getByRole("button", { name: /^Copy to/ });
    await expect(copy).toBeInViewport({ ratio: 1 });
    await dialog.getByRole("checkbox").first().check();
    // Wherever the list is scrolled to, no box to tick covers the button.
    const { x, y, width, height } = (await copy.boundingBox())!;
    const found = await dialog.evaluate(
      (element, { places, middle }) => {
        const tags = new Set<string>();

        for (let top = 0; top <= element.scrollHeight - element.clientHeight; top += 8) {
          element.scrollTop = top;

          for (const place of places) {
            const hit = document.elementFromPoint(place, middle)!;
            tags.add((hit.closest("button, input, li") ?? hit).tagName);
          }
        }

        return [...tags];
      },
      { places: [x + 12, x + width / 2, x + width - 12], middle: y + height / 2 },
    );
    expect(found).toEqual(["BUTTON"]);
    expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await dialog.getByRole("button", { name: "Cancel" }).tap();
  }
});

test("two fingers zoom into both compared pictures, and one finger moves them", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", FINGERS);
  await openApp(page);
  await addLargePhoto(page);
  await page.getByRole("button", { name: "Compare films" }).tap();
  const dialog = await comparison(page, 2);
  const box = (await dialog.locator(".picture").first().boundingBox())!;
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const touch = await page.context().newCDPSession(page);
  const fingers = (type: "touchStart" | "touchMove" | "touchEnd", ...places: number[]) =>
    touch.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: places.map((x, id) => ({ x: middle.x + x, y: middle.y, id })),
    });
  const zoomOf = () =>
    dialog
      .getByRole("img", { name: /^Your photo on/ })
      .first()
      .evaluate((canvas) => new DOMMatrix(getComputedStyle(canvas).transform).a);

  // Slowly, with both fingers on their way to the left. The gap grows from 200 to 240 pixels.
  await fingers("touchStart", -80);
  await fingers("touchStart", -80, 120);

  for (let i = 1; i <= 20; i++) {
    await fingers("touchMove", -80 - i * 4, 120 - i * 2);
  }

  await expect.poll(zoomOf).toBeCloseTo(1.2, 1);
  expect(await zoomOf()).toBeGreaterThan(1.17);
  await fingers("touchEnd");
  await dialog.getByRole("button", { name: "Show the whole photo" }).tap();

  // What was between the fingers stays between them, on both pictures.
  const between = (x: number) =>
    dialog.getByRole("img", { name: /^Your photo on/ }).evaluateAll(
      (list, at) =>
        list.map((canvas) => {
          const { a, e } = new DOMMatrix(getComputedStyle(canvas).transform);

          return (at - e) / a / (canvas as HTMLElement).offsetWidth;
        }),
      x,
    );
  await dialog.getByRole("button", { name: "Zoom in" }).tap();
  await expect.poll(zoomOf).toBeGreaterThan(2);
  const before = await between(20);
  const start = await zoomOf();
  await fingers("touchStart", -60);
  await fingers("touchStart", -60, 100);
  await fingers("touchMove", -100, 100);
  await fingers("touchMove", -120, 80);
  await expect.poll(zoomOf).toBeGreaterThan(start * 1.2);
  // The zoom is already right after the first movement, the place only after the second.
  await expect
    .poll(async () => {
      const after = await between(-20);

      return Math.max(...after.map((place, i) => Math.abs(place - before[i]!)));
    })
    .toBeLessThan(0.0005);
  await fingers("touchEnd");
  await dialog.getByRole("button", { name: "Show the whole photo" }).tap();

  await fingers("touchStart", -10);
  await fingers("touchStart", -10, 10);

  for (const gap of [30, 60, 90, 120]) {
    await fingers("touchMove", -gap, gap);
  }

  await fingers("touchEnd");
  await expect(dialog.getByRole("button", { name: "Show the whole photo" })).toBeVisible();
  await expect
    .poll(async () => Math.min(...(await linesOf(page, 2))), { timeout: 20_000 })
    .toBeGreaterThan(30);

  for (const start of [-100, -100]) {
    await fingers("touchStart", start);
    await fingers("touchMove", 0);
    await fingers("touchMove", 100);
    await fingers("touchEnd");
  }

  await expect
    .poll(async () => Math.max(...(await linesOf(page, 2))), { timeout: 20_000 })
    .toBeLessThan(20);
  await dialog.getByRole("button", { name: "Show the whole photo" }).tap();
  await comparison(page, 2);
});

test("two films can be compared on every phone without scrolling", async ({ page }) => {
  await openApp(page);

  // The last one is wider than its screen with such large text, and the browser stays zoomed out after it.
  for (const [width, height, text] of [
    [412, 839, 16],
    [320, 568, 16],
    [320, 568, 24],
    [568, 320, 16],
    [568, 320, 24],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}px`;
    }, text);

    for (const photo of [/^Photo 1/, /^Photo 2/]) {
      const screen = `${width} by ${height}, text ${text}, ${photo}`;
      await page.getByRole("button", { name: photo }).tap();
      await expect(page.getByText("Opening photo…")).toBeHidden();
      await page.getByRole("button", { name: "Compare films" }).tap();
      const dialog = await comparison(page, 2);
      await expect(dialog.getByRole("button", { name: "Add a film" })).toBeHidden();
      const film = dialog.getByRole("combobox", { name: "Film 2" });

      // It stays for the next time. Its name begins like the one of the first film.
      if (!(await film.textContent())!.includes("Portra 800")) {
        await choose(page, "Film 2", "Portra 800");
        await comparison(page, 2);
      }

      const sizes = await dialog.evaluate((element) => [
        element.scrollWidth - element.clientWidth,
        element.scrollHeight - element.clientHeight,
      ]);
      expect(sizes, screen).toEqual([0, 0]);
      const cut = await dialog
        .locator(".field .name")
        .evaluateAll((names) => names.map((name) => name.scrollWidth - name.clientWidth));
      expect(cut, screen).toEqual([0, 0]);

      for (const name of [/^Keep/, /^Use/]) {
        await expect(dialog.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
      }

      await dialog.getByRole("button", { name: "Close" }).tap();
    }
  }
});

test("a long film name leaves room for the buttons next to it", async ({ page }) => {
  await openApp(page);
  await page.locator(".film", { hasText: "Kodachrome" }).tap();
  const heading = page.getByRole("heading", { name: "Kodak Kodachrome 64" });

  for (const [width, height, text] of [
    [412, 839, 16],
    [320, 568, 16],
    [568, 320, 16],
    [568, 320, 24],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}px`;
    }, text);
    const screen = `${width} by ${height}, text ${text}`;
    expect(await heading.evaluate((e) => e.scrollWidth - e.clientWidth), screen).toBe(0);
    const name = (await heading.boundingBox())!;
    const compare = (await page.getByRole("button", { name: "Compare films" }).boundingBox())!;
    const heart = (await page
      .getByRole("button", { name: "Favourite", exact: true })
      .boundingBox())!;
    expect(name.x + name.width, screen).toBeLessThanOrEqual(compare.x);
    expect(compare.x + compare.width, screen).toBeLessThanOrEqual(heart.x);
    expect(compare.width, screen).toBeGreaterThanOrEqual(40);
  }
});
