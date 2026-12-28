import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addExif, readExif } from "../../src/io/exif";
import {
  addLargePhoto,
  addPhotos,
  choose,
  colorAt,
  comparison,
  difference,
  fixture,
  linesOf,
  openApp,
  chooseDay,
  openFinish,
  openTab,
  securityHeaders,
  waitForPhoto,
} from "./app-page";

const slider = (page: Page, name: string) => page.getByRole("slider", { name, exact: true });

async function setSlider(page: Page, name: string, value: string): Promise<void> {
  const exact = page.getByRole("spinbutton", { name: `${name}, exact value` });
  await exact.fill(value);
  await exact.press("Enter");
  await expect(slider(page, name)).toHaveValue(value);
}

/** Size of a saved picture, and the colour near its top left corner. */
async function look(page: Page, picture: Buffer): Promise<{ size: number[]; corner: number[] }> {
  return page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(
      new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]),
    );
    const { width, height } = bitmap;
    const context = new OffscreenCanvas(1, 1).getContext("2d")!;
    context.drawImage(bitmap, -width * 0.12, -height * 0.17);

    return { size: [width, height], corner: [...context.getImageData(0, 0, 1, 1).data] };
  }, picture.toString("base64"));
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
  await page.locator(".film", { hasText: "Velvia 50" }).click();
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

test("lets Cloudflare count visits, but sends nothing to other sites", async ({ page }) => {
  const sent: string[] = [];
  const count = "https://static.cloudflareinsights.com/beacon.min.js/v1";
  await page.route("**/cdn-cgi/rum", (route) => {
    sent.push("visit");

    return route.fulfill({ status: 204 });
  });
  await page.route("https://example.com/**", (route) => {
    sent.push("photo");

    return route.fulfill({ status: 204 });
  });
  // Stands in for the script that Cloudflare adds to the live page.
  await page.route(count, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      headers: { "access-control-allow-origin": "*" },
      body: 'fetch("/cdn-cgi/rum", { method: "POST" });',
    }),
  );
  await openApp(page);
  await page.addScriptTag({ url: count, type: "module" });
  await expect.poll(() => sent).toEqual(["visit"]);
  const send = () =>
    fetch("https://example.com/", { method: "POST", body: "photo" }).then(
      () => "sent",
      (error: Error) => error.name,
    );
  expect(await page.evaluate(send)).toBe("TypeError");
  expect(sent).toEqual(["visit"]);
});

test("counts visits and broken links on the live address, and sends nothing else there", async ({
  page,
  baseURL,
}) => {
  const live = "https://filmlab.risanb.com";
  const stats = "https://patrol.risanb.com";
  const sent: string[] = [];
  // The live address, served by this computer. No request may reach the real servers.
  await page.route("https://*.risanb.com/**", (route) => route.abort());
  await page.route(`${live}/**`, async (route) => {
    const path = route.request().url().slice(live.length);
    // The preview server has no 404 page.
    const response = await route.fetch({
      url: baseURL + (path === "/old/link" ? "/404.html" : path),
      // Firefox passes on the live name, and the preview server refuses that.
      headers: { ...route.request().headers(), host: new URL(baseURL!).host },
    });
    await route.fulfill({ response, headers: { ...response.headers(), ...securityHeaders } });
  });
  await page.route(`${stats}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    const isScript = pathname === "/script.js";
    sent.push(pathname);

    return route.fulfill({
      contentType: isScript ? "text/javascript" : "application/json",
      headers: { "access-control-allow-origin": "*" },
      // Stands in for the script of PagePatrol.
      body: isScript
        ? `fetch("${stats}/api/v1/views", { method: "POST", body: JSON.stringify(document.currentScript.dataset) });`
        : "{}",
    });
  });
  // Error reports go out with one of these two. The page stops them here, because a route may miss those of a page that
  // ends. This build is not the published one, so there must not be any.
  const reports: string[] = [];
  await page.exposeFunction("onReport", (url: string) => reports.push(url));
  await page.addInitScript(() => {
    const { fetch: send, navigator } = window;
    const stops = (url: unknown) => {
      const isReport = String(url).startsWith("https://patrol.risanb.com/api/ingest");

      if (isReport) {
        (window as never as { onReport: (url: string) => void }).onReport(String(url));
      }

      return isReport;
    };
    window.fetch = async (...values) => (stops(values[0]) ? new Response("{}") : send(...values));
    const beacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (...values) => stops(values[0]) || beacon(...values);
  });
  const view = page.waitForRequest(`${stats}/api/v1/views`);
  await page.goto(live);
  expect((await view).postDataJSON()).toEqual({ site: "filmlab.risanb.com" });
  const send = (url: string) =>
    fetch(url, { method: "POST", body: "photo" }).then(
      () => "sent",
      (error: Error) => error.name,
    );
  expect(await page.evaluate(send, `${stats}/upload`)).toBe("TypeError");
  expect(sent).toEqual(["/script.js", "/api/v1/views"]);
  // A page that is left sends its reports at once.
  await page.evaluate(() => {
    console.error(new Error("Only a test"));
    dispatchEvent(new PageTransitionEvent("pagehide"));
  });
  await page.waitForTimeout(300);
  expect(reports).toEqual([]);

  const missing = page.waitForRequest(`${stats}/api/v1/views`);
  await page.goto(`${live}/old/link`);
  expect((await missing).postDataJSON()).toEqual({
    site: "filmlab.risanb.com",
    auto: "false",
    missing: "",
  });

  const film = page.waitForRequest(`${stats}/api/v1/views`);
  await page.goto(`${live}/films/kodak-gold-200/`);
  expect((await film).postDataJSON()).toEqual({ site: "filmlab.risanb.com" });

  // The browser names a request before the list has it.
  const all = Array.from({ length: 3 }, () => ["/script.js", "/api/v1/views"]).flat();
  await expect.poll(() => sent).toEqual(all);

  // A copy on another address sends nothing, also from its 404 page.
  await page.goto("/404.html", { waitUntil: "networkidle" });
  await page.goto("/films/kodak-gold-200/", { waitUntil: "networkidle" });
  expect(sent).toEqual(all);
});

test("finds films by kind, and follows the film when it changes", async ({ page }) => {
  await openApp(page);
  const kind = (name: string) => page.getByRole("button", { name, exact: true });
  await kind("Black and white").click();
  await page.locator(".film", { hasText: "Tri-X 400" }).click();
  await expect
    .poll(async () => {
      const color = await colorAt(page, 0.7, 0.2);

      return Math.max(...color) - Math.min(...color);
    })
    .toBeLessThan(3);
  await openTab(page, "Edit");
  await expect(page.getByRole("slider", { name: "Contrast" })).toBeVisible();
  await expect(page.getByRole("slider", { name: "Saturation" })).toBeHidden();
  await openTab(page, "Film");
  // Portra is not a black and white film, so the list moves on to its own kind.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(kind("Colour negative")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".film[aria-pressed=true]")).toContainText("Portra 400");
  // Longer lists are sorted by maker.
  await expect(page.locator(".maker").first()).toHaveText("Kodak");
  await openTab(page, "Edit");
  await expect(page.getByRole("slider", { name: "Saturation" })).toBeVisible();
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
  await handle.dblclick();
  await expect(handle).toHaveAttribute("aria-valuenow", "50");

  for (let i = 0; i < 10; i++) {
    await handle.press("ArrowLeft");
  }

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

test("pressing the photo shows the original, and still moves and zooms it", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await page.getByRole("button", { name: "Result only" }).click();
  await setSlider(page, "Grain", "0");
  const area = page.locator(".area");
  const box = (await area.boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  const original = page.getByText("Original", { exact: true });
  const fromOriginal = async () => difference(await colorAt(page, 0.3, 0.3), [200, 60, 50]);
  await expect.poll(fromOriginal).toBeGreaterThan(12);
  await page.mouse.move(...at(0.3, 0.6));
  await page.mouse.down();
  await expect.poll(fromOriginal).toBeLessThan(6);
  await page.mouse.up();
  await expect.poll(fromOriginal).toBeGreaterThan(12);

  // The same at full size, where a drag still moves the photo.
  await page.mouse.dblclick(...at(0.3, 0.3));
  await expect(area).toHaveClass(/zoomed/);
  await page.mouse.down();
  await expect.poll(fromOriginal).toBeLessThan(6);
  await page.mouse.up();
  const before = await colorAt(page, 0.3, 0.3);
  await page.mouse.move(...at(0.9, 0.9));
  await page.mouse.down();
  await page.mouse.move(...at(0.05, 0.05), { steps: 5 });
  await expect(original).toBeHidden();
  await expect
    .poll(async () => difference(await colorAt(page, 0.3, 0.3), before))
    .toBeGreaterThan(20);
  await page.mouse.up();
  await page.mouse.dblclick(...at(0.5, 0.5));
  await expect(area).not.toHaveClass(/zoomed/);

  // The key works too. Each way to look at the original only ends itself.
  await page.keyboard.down("o");
  await expect.poll(fromOriginal).toBeLessThan(6);
  await page.mouse.click(...at(0.5, 0.5));
  await expect(original).toBeVisible();
  await page.keyboard.down("Control");
  await page.keyboard.up("o");
  await page.keyboard.up("Control");
  await expect(original).toBeHidden();
  await expect.poll(fromOriginal).toBeGreaterThan(12);
  await page.getByRole("button", { name: "Hold for original" }).click();
  await page.mouse.move(...at(0.5, 0.5));
  await page.mouse.down();
  await expect(original).toBeVisible();
  // In another window, nobody hears that the button is up again.
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(original).toBeHidden();
  await page.mouse.up();
});

test("sliders change the picture, undo and reset bring it back", async ({ page }) => {
  await openApp(page);
  const undo = page.getByRole("button", { name: "Undo" });
  await openTab(page, "Edit");
  // A whole drag is one step, and an emptied field is none.
  const contrast = slider(page, "Contrast");
  await contrast.scrollIntoViewIfNeeded();
  const box = (await contrast.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(contrast).not.toHaveValue("0");
  const moved = await contrast.inputValue();
  await undo.click();
  await expect(contrast).toHaveValue("0");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(contrast).toHaveValue(moved);
  await page.keyboard.press("Control+z");
  await expect(contrast).toHaveValue("0");
  await page.keyboard.press("Control+Shift+z");
  await expect(contrast).toHaveValue(moved);
  await undo.click();
  await openTab(page, "Film");
  const exact = page.getByRole("spinbutton", { name: "Strength, exact value" });
  await exact.fill("");
  await exact.press("Enter");
  await expect(exact).toHaveValue("100");
  await expect(undo).toBeDisabled();

  await page.getByRole("button", { name: "Result only" }).click();
  await setSlider(page, "Grain", "0");
  const before = await colorAt(page, 0.5, 0.75);
  await openTab(page, "Edit");
  await setSlider(page, "Brightness", "1.5");
  await expect
    .poll(async () => (await colorAt(page, 0.5, 0.75))[1] - before[1])
    .toBeGreaterThan(25);
  await undo.click();
  await expect(slider(page, "Brightness")).toHaveValue("0");
  await expect.poll(async () => difference(await colorAt(page, 0.5, 0.75), before)).toBeLessThan(3);
  await page.getByRole("button", { name: "Reset all sliders" }).click();
  await openTab(page, "Film");
  await expect(slider(page, "Grain")).toHaveValue("100");
});

test("saves one photo in full size, with its location only when the user wants it", async ({
  page,
}) => {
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
  const photo = Buffer.from(await addExif(new Blob([original]), info, 1200, 1600).arrayBuffer());
  // Lies on its side in the file, like the original: the value of tag 0x0112 is 6 in place of 1.
  const upright = Buffer.from("01120003000000010001", "hex");
  photo[photo.indexOf(upright) + 9] = 6;
  await openApp(page);
  await page.getByTestId("photo-files").setInputFiles({
    name: "holiday.jpg",
    mimeType: "image/jpeg",
    buffer: photo,
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const remove = page.getByLabel("Remove the GPS location");
  await expect(remove).toBeChecked();

  for (const removed of [true, false]) {
    await remove.setChecked(removed);
    const { name, data } = await save(page, "Save photo");
    expect(name).toBe("holiday Portra 400.jpg");
    await expect(page.getByText("Saved to your downloads.")).toBeVisible();
    const { size, corner } = await look(page, data);
    expect(size).toEqual([1600, 1200]);
    expect(corner[0], "the red quarter is at the top left").toBeGreaterThan(corner[1]! + 80);
    // Looks at the whole file, because the reader stops at the first block it finds.
    expect(data.includes(latitude)).toBe(!removed);
    const saved = readExif(Uint8Array.from(data).buffer)!;
    expect(values(saved.place)).toEqual(removed ? [] : values(info.place));
    expect(values(saved.image)).toEqual(values(info.image));
    expect(values(saved.photo)).toEqual(values(info.photo));
  }

  // The other file types never contain it, so there is nothing to choose.
  await choose(page, "File type", "PNG");
  await expect(remove).toBeHidden();
});

/** Colours at places of a saved picture, in pixels. */
const colors = (page: Page, picture: Buffer, places: [x: number, y: number][]) =>
  page.evaluate(
    async ([base64, at]) => {
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]),
      );
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);

      return at.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3));
    },
    [picture.toString("base64"), places] as const,
  );

const PNG = Buffer.from("89504e470d0a1a0a", "hex");

type Part = [x: number, y: number, width: number, height: number];
/** How many pixels of a part of a picture are orange like a date, or dark like letters on paper. */
const count = (page: Page, picture: Buffer, part: Part, kind: "orange" | "dark") =>
  page.evaluate(
    async ([base64, [x, y, width, height], wanted]) => {
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]),
      );
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(x, y, width, height);

      return Array.from({ length: data.length / 4 }, (_, i) => data.subarray(i * 4, i * 4 + 3))
        .map(([r, g, b]) =>
          wanted === "orange"
            ? r! > 240 && g! > 140 && g! < 185 && b! < 110
            : Math.max(r!, g!, b!) < 120,
        )
        .filter(Boolean).length;
    },
    [picture.toString("base64"), part, kind] as const,
  );
const orange = (page: Page, picture: Buffer, part: Part) => count(page, picture, part, "orange");

test("a border and a date from the Edit panel are on the large picture and in the file", async ({
  page,
}) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await openFinish(page);
  const layers = page.locator(".area canvas[aria-hidden]");
  const handle = page.locator(".frame .handle");
  const height = async () => (await handle.boundingBox())!.height;
  await expect(layers).toHaveCount(0);
  const whole = await height();
  await choose(page, "Border", "White");
  await expect(layers).toHaveCount(1);
  // The photo gets smaller, so the border is on the screen as well: 24 parts of 25.5.
  await expect.poll(async () => (await height()) / whole).toBeCloseTo(24 / 25.5, 2);

  // Its camera wrote 2 January 2026 into it. The original has no date, whatever is compared.
  await choose(page, "Date", "Day of the photo");
  await expect(layers).toHaveCount(2);
  await handle.focus();

  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("ArrowRight");
  }

  const box = (await handle.boundingBox())!;
  const area = (await page.locator(".area").boundingBox())!;
  const clip = await layers.last().evaluate((canvas) => getComputedStyle(canvas).clipPath);
  expect(Number(/([\d.]+)px\)$/.exec(clip)![1])).toBeCloseTo(box.x + box.width / 2 - area.x, 0);
  await page.getByRole("button", { name: "Hold for original" }).focus();
  await page.keyboard.down("Space");
  await expect(layers).toHaveCount(1);
  await page.keyboard.up("Space");
  await expect(layers).toHaveCount(2);

  await choose(page, "Date", "Another day");
  await chooseDay(page, "1998-07-05");

  // With keys as well, which are no shortcuts of the app in there.
  const day = page.getByRole("button", { name: /^Day \d/ });
  await day.click();
  const inCalendar = (name: RegExp) =>
    page.getByRole("dialog", { name: "Day" }).getByRole("button", { name });
  await expect(inCalendar(/^5 /)).toBeFocused();
  await page.keyboard.press("h");
  await page.keyboard.press("ArrowRight");
  await expect(inCalendar(/^6 /)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(day).toHaveText("6 July 1998");
  await expect(day).toBeFocused();

  // It opens at the chosen day again, and the button above it belongs to it as well.
  const month = page.getByRole("dialog", { name: "Day" }).getByRole("combobox", { name: "Month" });
  await day.click();
  await month.selectOption("2");
  await page.keyboard.press("Escape");
  await expect(month).toBeHidden();
  await day.click();
  await expect(month).toHaveValue("7");
  await expect(inCalendar(/^6 /)).toBeFocused();
  await day.focus();
  await page.keyboard.press("h");
  await expect(month).toBeVisible();
  await page.keyboard.press("Escape");
  await chooseDay(page, "1998-07-05");

  // They are the same choices as in the Save window, and still there after a reload.
  await page.reload();
  await expect(layers).toHaveCount(2);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Save" });
  await expect(dialog.getByRole("combobox", { name: "Border" })).toContainText("White");
  await expect(dialog.getByRole("button", { name: "Day 5 July 1998" })).toBeVisible();
  await choose(page, "File type", "PNG");
  const file = await save(page, "Save photo");
  expect(await colors(page, file.data, [[2, 2]])).toEqual([[255, 255, 255]]);
  await dialog.getByRole("button", { name: "Close" }).click();

  await openTab(page, "Crop");
  await expect(layers).toHaveCount(0);
  await openFinish(page);
  await choose(page, "Look of the date", "Dots");
  await page.getByRole("button", { name: "Reset border and date" }).click();
  await choose(page, "Date", "Day of the photo");
  await expect(page.getByRole("combobox", { name: "Look of the date" })).toHaveText("Digital");
  await choose(page, "Date", "None");
  await expect(layers).toHaveCount(0);
  await expect(handle).toBeVisible();
});

test("the calendar closes when its button scrolls away, not for a scroll before it opened", async ({
  page,
}) => {
  await openApp(page);
  await openFinish(page);
  await choose(page, "Date", "Another day");
  await page.getByRole("button", { name: /^Day \d/ }).click();
  const calendar = page.getByRole("dialog", { name: "Day" });
  await expect(calendar).toBeVisible();
  const panel = page.locator(".panel");

  // As a slow device tells about it, too late.
  await panel.evaluate((element) => element.dispatchEvent(new Event("scroll")));
  await page.waitForTimeout(300);
  await expect(calendar).toBeVisible();

  await panel.evaluate((element) => element.scrollBy(0, -100));
  await expect(calendar).toBeHidden();
});

test("the border and the date fit the large picture in every view, and leave the original alone", async ({
  page,
}) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await openFinish(page);
  // The names are above the picture.
  await page.addStyleTag({ content: ".area .tag { display: none }" });
  const box = (await page.locator(".area").boundingBox())!;
  const area = { x: box.x, y: box.y, width: Math.floor(box.width), height: Math.floor(box.height) };
  const show = async (clip = area) => {
    // Drawing, and then the layers above it.
    await page.waitForTimeout(400);

    return page.screenshot({ clip, scale: "css" });
  };
  const half = { ...area, width: Math.floor(area.width / 2) - 1 };
  const right = { ...half, x: area.x + area.width - half.width };
  /** The colours along a line through the middle, without repeating one. */
  const line = async (clip: typeof area, isAcross: boolean) => {
    const length = isAcross ? clip.width : clip.height;
    const places = Array.from({ length }, (_, i): [number, number] =>
      isAcross ? [i, Math.floor(clip.height / 2)] : [Math.floor(clip.width / 2), i],
    );

    return (await colors(page, await show(clip), places)).map(String);
  };
  /** From the outside: the page, the border, and then only the photo until the border comes back. */
  const fits = async (clip: typeof area) => {
    for (const isAcross of [true, false]) {
      const found = await line(clip, isAcross);
      const [first, last] = [found.indexOf("255,255,255"), found.lastIndexOf("255,255,255")];
      // Outside of the picture is the page, also when that is a line only.
      const background = "217,217,217";
      expect(first).toBeGreaterThanOrEqual(0);
      expect(last - first).toBeGreaterThan(100);
      expect(found.slice(first, last + 1)).not.toContain(background);
      // The same on both sides, so the border is around this photo.
      expect(Math.abs(first - (found.length - 1 - last))).toBeLessThanOrEqual(2);
    }
  };
  const view = (name: string) => page.getByRole("button", { name, exact: true });
  const isDated = async (clip: typeof area) =>
    (await orange(page, await show(clip), [0, 0, clip.width, clip.height])) > 10;

  await view("Side by side").click();
  await view("100%").click();
  const original = await show(half);
  await view("Fit").click();
  await choose(page, "Border", "White");
  await choose(page, "Date", "Another day");
  await chooseDay(page, "1998-07-05");
  await fits(right);
  expect(await isDated(right)).toBe(true);
  expect(await isDated(half)).toBe(false);
  await view("Hold for original").focus();
  await page.keyboard.down("Space");
  await fits(area);
  expect(await isDated(area)).toBe(false);
  await page.keyboard.up("Space");
  await view("100%").click();
  expect((await show(half)).equals(original)).toBe(true);

  // In the lower right corner of the enlarged photo.
  await view("Result only").click();
  await view("100%").click();
  expect(await isDated(area)).toBe(false);

  for (let i = 0; i < 6; i++) {
    await page.mouse.move(area.x + area.width - 20, area.y + area.height - 20);
    await page.mouse.down();
    await page.mouse.move(area.x + 20, area.y + 20, { steps: 3 });
    await page.mouse.up();
  }

  expect(await isDated(area)).toBe(true);
  await view("Fit").click();
  await fits(area);

  // With more space below the photo, all of it is still on the screen.
  await choose(page, "Border", "Polaroid");
  const column = await line(area, false);
  const [start, end] = [column.indexOf("255,255,255"), column.lastIndexOf("255,255,255")];
  expect(Math.abs(start - (column.length - 1 - end))).toBeLessThanOrEqual(2);
  const thick = (rows: string[]) => rows.findIndex((color) => color !== "255,255,255");
  const seen = column.slice(start, end + 1);
  expect(thick(seen.toReversed()) / thick(seen)).toBeCloseTo(7.8 / 1.6, 0);
  await choose(page, "Border", "White");

  // After a crop, the border is around what is left.
  await openTab(page, "Crop");
  await page.getByRole("button", { name: /right/i }).first().click();
  await openTab(page, "Edit");
  await fits(area);
  expect(await isDated(area)).toBe(true);
});

test("letters on the border and dots are on the large picture, but not on the original", async ({
  page,
}) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await openFinish(page);
  await choose(page, "Border", "Polaroid");
  await choose(page, "Date", "Day of the photo");
  await choose(page, "Look of the date", "On the border");
  // The names are above the picture.
  await page.addStyleTag({ content: ".area .tag { display: none }" });
  const area = page.locator(".area");
  const { y, width, height } = (await area.boundingBox())!;
  const view = (name: string) => page.getByRole("button", { name, exact: true });
  /** Left and right half of what is below the photo: only paper and the page. */
  const letters = async () => {
    await page.waitForTimeout(400);
    const picture = await area.screenshot({ scale: "css" });
    const photo = (await page.locator(".area .frame").boundingBox())!;
    const half = Math.floor(width / 2);
    const top = Math.ceil(photo.y + photo.height - y) + 1;
    const part = (left: number): Part => [left, top, half, Math.floor(height) - top];

    return [
      await count(page, picture, part(0), "dark"),
      await count(page, picture, part(half), "dark"),
    ] as const;
  };

  for (const mode of ["Slider", "Side by side", "Result only"]) {
    await view(mode).click();
    const [left, right] = await letters();
    expect(left, mode).toBe(0);
    expect(right, mode).toBeGreaterThan(20);
    await view("Hold for original").focus();
    await page.keyboard.down("Space");
    expect(await letters(), mode).toEqual([0, 0]);
    await page.keyboard.up("Space");
  }

  // All of it is the original now.
  await view("Slider").click();
  await page.locator(".frame .handle").focus();

  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("ArrowRight");
  }

  expect(await letters()).toEqual([0, 0]);
  await view("Result only").click();
  const dated = async () => {
    await page.waitForTimeout(400);

    return orange(page, await area.screenshot({ scale: "css" }), [0, 0, width, height]);
  };
  const before = await dated();
  await choose(page, "Look of the date", "Dots");
  expect(await letters()).toEqual([0, 0]);
  expect(await dated()).toBeGreaterThan(before + 10);
});

test("stored borders and dates that make no sense become usual ones", async ({ page }) => {
  await openApp(page);
  const today = await page.evaluate(() =>
    new Date().toLocaleDateString("en-GB", { dateStyle: "long" }),
  );
  const field = (name: string) => page.getByRole("combobox", { name, exact: true });

  for (const [stored, border, date, day] of [
    // As it was before there were other borders and looks.
    ['{"border":"film","stamp":"own","ownDay":"1998-07-05"}', "None", "Another day", "5 July 1998"],
    ['{"border":"white","stamp":"own","ownDay":"2026-02-31"}', "White", "Another day", today],
    ['{"stamp":"own","ownDay":"2026-13-01","look":"x","order":1}', "None", "Another day", today],
    ['{"stamp":"own","ownDay":"0019-07-05"}', "None", "Another day", today],
    ['{"border"', "None", "None"],
    ["null", "None", "None"],
  ] as const) {
    await page.evaluate((text) => localStorage.setItem("filmlab.finish", text), stored);
    await page.reload();
    await openFinish(page);
    await expect(field("Border"), stored).toHaveText(border);
    await expect(field("Date"), stored).toHaveText(date);

    if (day) {
      await expect(page.getByRole("button", { name: `Day ${day}` }), stored).toBeVisible();
      await expect(field("Look of the date"), stored).toHaveText("Digital");
      await expect(field("Order"), stored).toHaveText("Year first");
    }
  }
});

test("saves a photo with a border and its date", async ({ page }) => {
  const watch = await openApp(page);
  // Its camera wrote 2 January 2026 into it.
  await addPhotos(page, "rotated.jpg");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await choose(page, "File type", "PNG");
  const preview = page.getByRole("img", { name: "How it will look" });
  await expect(preview).toBeHidden();
  const without = await save(page, "Save photo");
  const [width, height] = (await look(page, without.data)).size as [number, number];

  // A Polaroid has more space below the picture.
  await choose(page, "Border", "Polaroid");
  const unit = Math.min(width, height) / 24;
  const [x, y, below] = [1.45, 1.6, 7.8].map((part) => Math.floor(part * unit)) as [
    number,
    number,
    number,
  ];
  await expect
    .poll(() => preview.evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.height))
    .toBeCloseTo((width + 2 * x) / (height + y + below), 1);
  const instant = await save(page, "Save photo");
  expect((await look(page, instant.data)).size).toEqual([width + 2 * x, height + y + below]);
  const paper: [number, number][] = [
    [x - 1, height / 2],
    [width + x, height / 2],
    [width / 2, y - 1],
    [width / 2, height + y],
    [width / 2, height + y + below - 1],
  ];
  expect(await colors(page, instant.data, paper)).toEqual(paper.map(() => [255, 255, 255]));

  // All of the photo is as it was, up to its edges.
  const grid = Array.from({ length: 2000 }, (_, i): [number, number] => [
    (i * 397) % width,
    Math.round((i * (height - 1)) / 1999),
  ]);
  const inside = grid.map(([left, top]): [number, number] => [left + x, top + y]);
  const photo = await colors(page, without.data, grid);
  expect(await colors(page, instant.data, inside)).toEqual(photo);

  // Small letters on the border do not touch it either.
  await choose(page, "Date", "Day of the photo");
  await choose(page, "Look of the date", "On the border");
  const printed = await save(page, "Save photo");
  expect(await colors(page, printed.data, inside)).toEqual(photo);
  const letters = Array.from({ length: 400 }, (_, i): [number, number] => [
    width + x - i * 0.01 * unit,
    height + y + below / 2,
  ]);
  const dark = (await colors(page, printed.data, letters)).filter(([red]) => red! < 120);
  expect(dark.length).toBeGreaterThan(20);

  // The date is in the corner of the photo, and nowhere else.
  await choose(page, "Border", "None");
  await expect(page.getByRole("combobox", { name: "Look of the date" })).toContainText("Digital");
  const corner: [number, number, number, number] = [
    width * 0.6,
    height * 0.85,
    width * 0.4,
    height * 0.15,
  ];
  const stamped = await save(page, "Save photo");
  expect((await look(page, stamped.data)).size).toEqual([width, height]);
  const before = await orange(page, without.data, corner);
  expect(await orange(page, stamped.data, corner)).toBeGreaterThan(before + 200);
  const top: [number, number][] = [[width * 0.2, height * 0.2]];
  expect(await colors(page, stamped.data, top)).toEqual(await colors(page, without.data, top));

  // It is the day from the file: choosing the same one gives the same picture, and another one does not.
  await choose(page, "Date", "Another day");
  await chooseDay(page, "2026-01-02");
  expect((await save(page, "Save photo")).data.equals(stamped.data)).toBe(true);
  await chooseDay(page, "2026-01-03");
  expect((await save(page, "Save photo")).data.equals(stamped.data)).toBe(false);
  await choose(page, "Date", "Day of the photo");

  // Other digits and another order are other pictures.
  await choose(page, "Order", "Day first");
  const turned = await save(page, "Save photo");
  expect(turned.data.equals(stamped.data)).toBe(false);
  await choose(page, "Look of the date", "Dots");
  const dotted = await save(page, "Save photo");
  expect(dotted.data.equals(turned.data)).toBe(false);
  expect(await orange(page, dotted.data, corner)).toBeGreaterThan(before + 200);

  // With a size, the border is part of it.
  await choose(page, "Border", "White");
  await choose(page, "Size", "1080 pixels");
  const white = await save(page, "Save photo");
  const small = (await look(page, white.data)).size as [number, number];
  const edges: [number, number][] = [
    [2, 2],
    [small[0] - 3, small[1] / 2],
    [small[0] / 2, small[1] - 3],
  ];
  expect(await colors(page, white.data, edges)).toEqual(edges.map(() => [255, 255, 255]));
  expect(Math.max(...small)).toBeLessThanOrEqual(1080);
  expect(Math.max(...small)).toBeGreaterThan(1077);

  // A file that does not say its day gets another one, or none.
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByTestId("photo-files").setInputFiles(fixture("photo.webp"));
  await page.getByRole("button", { name: /^Photo 2/ }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("found no date in the file of the open photo")).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save 2 photos" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("filmlab.zip");
  await expect(page.getByText("One has no date on it")).toBeVisible();
  // The files in the ZIP are not compressed.
  const zip = readFileSync(await download.path());
  const second = zip.indexOf(PNG, zip.indexOf(PNG) + 1);
  const [first, last] = [zip.subarray(zip.indexOf(PNG), second), zip.subarray(second)];
  const dates = async (picture: Buffer) => {
    const [across, down] = (await look(page, picture)).size as [number, number];

    return orange(page, picture, [across * 0.6, down * 0.8, across * 0.35, down * 0.15]);
  };
  expect(await dates(first)).toBeGreaterThan(50);
  await page.getByRole("button", { name: "This photo", exact: true }).click();
  await choose(page, "Date", "Another day");
  await expect(page.getByText("found no date in the file")).toBeHidden();
  await chooseDay(page, "1998-07-05");
  const chosen = await save(page, "Save photo");
  await choose(page, "Date", "None");
  const bare = await save(page, "Save photo");
  expect(await dates(chosen.data)).toBeGreaterThan((await dates(bare.data)) + 50);
  // The one in the ZIP was saved without any date. After it come the names of all files.
  expect(last.subarray(0, bare.data.length).equals(bare.data)).toBe(true);
  await expect(page.getByText("Saved to your downloads.", { exact: true })).toBeVisible();
  expect(watch.problems).toEqual([]);
});

test("a TIFF has the same border and date as a PNG", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await choose(page, "Border", "Polaroid");
  await choose(page, "Date", "Another day");
  await choose(page, "Look of the date", "On the border");
  await choose(page, "Size", "1080 pixels");
  await choose(page, "File type", "PNG");
  const png = await save(page, "Save photo");
  await choose(page, "File type", "TIFF");
  const tiff = await save(page, "Save photo");
  const [width, height] = (await look(page, png.data)).size as [number, number];
  expect(tiff.data.length).toBeGreaterThan(width * height * 6);
  const pixels = tiff.data.subarray(tiff.data.length - width * height * 6);
  // Border, photo and letters, and the borders between the bands in which a TIFF is drawn.
  const places = Array.from({ length: 4000 }, (_, i): [number, number] => [
    (i * 7919) % width,
    Math.floor((i * height) / 4000),
  ]);
  const wanted = await colors(page, png.data, places);
  const far = places.filter(([x, y], i) =>
    wanted[i]!.some((value, k) => {
      const at = (y * width + x) * 6 + k * 2;

      return Math.abs(pixels.readUInt16LE(at) / 257 - value) > 3;
    }),
  );
  expect(far).toEqual([]);
});

test("edits and saves HEIC, RAW and JPEG together", async ({ page }) => {
  const watch = await openApp(page);
  await addPhotos(page, "photo.heic", "photo.dng", "rotated.jpg");
  await expect(page.getByRole("button", { name: /^Photo 4/ })).toBeHidden();
  await page.getByRole("button", { name: /^Photo 2/ }).click();
  await page.getByRole("button", { name: "This photo only" }).click();
  await page.locator(".film", { hasText: "Ektar 100" }).click();
  await page.getByRole("button", { name: /^Photo 1/ }).click();
  await expect(page.getByRole("heading", { name: "Kodak Portra 400" })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await choose(page, "Size", "1080 pixels");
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

test("broken files are named with the reason and do not stop the others", async ({ page }) => {
  await openApp(page);
  await page.getByTestId("photo-files").setInputFiles([
    { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") },
    { name: "broken.dng", mimeType: "", buffer: Buffer.from("not a photo") },
    { name: "good.jpg", mimeType: "image/jpeg", buffer: readFileSync(fixture("rotated.jpg")) },
    { name: "hdr.heic", mimeType: "image/heic", buffer: readFileSync(fixture("hdr.heic")) },
  ]);
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("broken.jpg could not be opened");
  await page.getByRole("button", { name: /^Photo 2/ }).click();
  await expect(notice).toContainText("broken.dng could not be opened");
  await page.getByRole("button", { name: /^Photo 3/ }).click();
  await expect(notice).toBeHidden();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const { data } = await save(page, "Save 4 photos");
  expect([...unzip(data).keys()]).toEqual(["good Portra 400.jpg"]);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    /Could not save broken\.jpg, broken\.dng\..*Could not save hdr\.heic\..*HDR/,
  );
});

/** Stands in for the script of PagePatrol, and gives the names that were counted. */
async function countedNames(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const names: string[] = [];
    window.pagePatrol = { click: (name) => void names.push(name) };
    (window as never as { countedNames: string[] }).countedNames = names;
  });

  return () => page.evaluate(() => (window as never as { countedNames: string[] }).countedNames);
}

test("counts photos of the visitor and saves, but no samples and no other files", async ({
  page,
}) => {
  const counted = await countedNames(page);
  await openApp(page);
  await page
    .getByTestId("photo-files")
    .setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(page.getByText("notes.txt is not a photo.")).toBeVisible();
  expect(await counted()).toEqual([]);
  await addPhotos(page, "photo.webp");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect(await counted()).toEqual(["Add photos"]);
  await save(page, "Save photo");
  expect(await counted()).toEqual(["Add photos", "Save photo"]);
});

test("photos can be dropped and pasted, but not behind the save window", async ({ page }) => {
  const counted = await countedNames(page);
  await openApp(page);
  const send = (type: "drop" | "paste", name: string) =>
    page.evaluate(
      ([kind, file]) => {
        const data = new DataTransfer();
        data.items.add(new File(["x"], file!, { type: "image/jpeg" }));
        const event =
          kind === "drop"
            ? new DragEvent("drop", { dataTransfer: data, cancelable: true })
            : new ClipboardEvent("paste", { clipboardData: data });

        if (event instanceof ClipboardEvent && !event.clipboardData?.files.length) {
          // Firefox leaves out the files of a paste that a script makes.
          Object.defineProperty(event, "clipboardData", { value: data });
        }

        window.dispatchEvent(event);
      },
      [type, name],
    );
  await send("drop", "dropped.jpg");
  await expect(page.getByRole("button", { name: "Photo 1, dropped.jpg" })).toBeVisible();
  await send("paste", "pasted.jpg");
  await expect(page.getByRole("button", { name: "Photo 2, pasted.jpg" })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await send("drop", "late.jpg");
  await send("paste", "late.jpg");
  await expect(page.getByRole("button", { name: /^Photo \d/ })).toHaveCount(2);
  expect(await counted()).toEqual(["Add photos", "Add photos"]);
});

test("the colours of a look are saved as a file for video programs", async ({ page }) => {
  const watch = await openApp(page);
  await openTab(page, "Presets");
  const usual = await save(page, "Save this look for video");
  expect(usual.name).toBe("Portra 400.cube");
  expect(usual.data.toString()).toMatch(
    /TITLE "Portra 400"\nLUT_3D_SIZE 33\n\n(\d\.\d{6}[ \n]){3}/,
  );
  // The name that somebody types is the name of the file, but it cannot hold every sign.
  await page.getByLabel("Preset name").fill('Rome: "day" 1/2');
  const named = await save(page, "Save this look for video");
  expect(named.name).toBe("Rome_ _day_ 1_2.cube");
  expect(named.data.toString()).toContain('TITLE "Rome: day 1/2"');
  await expect(page.getByText("Saved the colours of this look.")).toBeVisible();
  expect(watch.problems).toEqual([]);
});

test("presets are saved, exported, imported and kept after a reload", async ({ page }) => {
  await openApp(page);
  await page.locator(".film", { hasText: "Gold 200" }).click();
  await openTab(page, "Edit");
  await setSlider(page, "Warmth", "25");
  await openTab(page, "Presets");
  await page.getByLabel("Preset name").fill("Summer");
  await page.getByRole("button", { name: "Save preset" }).click();
  const { name, data } = await save(page, "Export file");
  expect(name).toBe("filmlab-presets.json");
  const summer = page.getByRole("button", { name: /^Summer/ });
  await page.getByRole("button", { name: "Delete Summer" }).click();
  await expect(summer).toBeHidden();
  await page.getByRole("button", { name: "Undo delete" }).click();
  await expect(summer).toBeVisible();
  await page.getByRole("button", { name: "Delete Summer" }).click();
  await expect(summer).toBeHidden();
  await page
    .getByTestId("preset-file")
    .setInputFiles({ name, mimeType: "application/json", buffer: data });
  await expect(page.getByRole("button", { name: /^Summer/ })).toBeVisible();
  await page.getByRole("button", { name: /^Neon night/ }).click();
  await page.reload();
  await page.getByRole("tab", { name: "Presets" }).click();
  await page.getByRole("button", { name: /^Summer/ }).click();
  await openTab(page, "Film");
  await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();
  await openTab(page, "Edit");
  await expect(slider(page, "Warmth")).toHaveValue("25");
  await page.getByRole("tab", { name: "Presets" }).click();
  await page
    .getByTestId("preset-file")
    .setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("oops") });
  await expect(page.getByText("This is not a preset file.")).toBeVisible();
});

test("the darkroom changes the picture and shows the film's curves", async ({ page }) => {
  const watch = await openApp(page);
  await page.getByRole("button", { name: "Result only" }).click();
  const before = await colorAt(page, 0.5, 0.75);
  await page.getByRole("tab", { name: "Darkroom" }).click();
  await page.getByText("Scan or print", { exact: true }).click();
  await setSlider(page, "Yellow filter", "30");
  await expect
    .poll(async () => difference(await colorAt(page, 0.5, 0.75), before))
    .toBeGreaterThan(8);
  await choose(page, "Scan or paper", "Kodak Vision 2383");
  await page.getByText("Film data", { exact: true }).click();
  const chart = page.getByRole("img", { name: /^Characteristic curves/ });
  await expect(chart).toBeVisible();
  await chart.hover();
  await expect(page.locator(".at").first()).toBeVisible();
  expect(watch.problems).toEqual([]);
});

test("the controls can be hidden, and stay hidden after a reload", async ({ page }) => {
  await openApp(page);
  const controls = page.getByRole("tab", { name: "Film" });
  const toggle = page.getByRole("button", { name: "Controls" });
  const width = async () => (await page.locator(".area").boundingBox())!.width;
  const before = await width();
  await toggle.click();
  await expect(controls).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(await width()).toBeGreaterThan(before + 300);
  await page.reload();
  await expect(page.getByRole("button", { name: /^Photo 1/ })).toBeVisible();
  await expect(controls).toBeHidden();
  await page.keyboard.press("h");
  await expect(controls).toBeVisible();
});

test("curves, one colour and tints change the picture", async ({ page }) => {
  const watch = await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await page.getByRole("button", { name: "Result only" }).click();
  await setSlider(page, "Grain", "0");
  await openTab(page, "Edit");
  const color = () => colorAt(page, 0.35, 0.3);
  const start = await color();
  const back = () => expect.poll(async () => difference(await color(), start)).toBeLessThan(4);

  // Pulls the middle of the curve up. A whole drag is one step.
  await page.getByText("Curves", { exact: true }).click();
  const chart = page.getByTestId("curve");
  // The mouse needs the final place of the chart, so the section has to be open completely.
  await chart.evaluate(async (element) => {
    const section = element.closest("details")!;
    await Promise.all(section.getAnimations({ subtree: true }).map(({ finished }) => finished));
    element.scrollIntoView({ block: "center" });
  });
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.2, { steps: 5 });
  await page.mouse.up();
  await expect(chart.getByRole("button")).toHaveCount(3);
  await expect.poll(async () => difference(await color(), start)).toBeGreaterThan(20);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(chart.getByRole("button")).toHaveCount(2);
  await back();
  // The same without a mouse, for red alone.
  await page.getByRole("button", { name: "Red", exact: true }).first().click();
  await page.getByRole("button", { name: "Add point" }).click();
  const point = chart.getByRole("button", { name: /^Point 2 of 3/ });
  await expect(point).toBeFocused();

  for (let i = 0; i < 11; i++) {
    await page.keyboard.press("Shift+ArrowDown");
  }

  await expect.poll(async () => start[0] - (await color())[0]).toBeGreaterThan(10);
  await page.keyboard.press("Delete");
  await expect(chart.getByRole("button")).toHaveCount(2);
  await back();
  // The keys go on with the point that has the focus.
  await expect(chart.getByRole("button", { name: /^Point 1 of 2/ })).toBeFocused();
  await page.keyboard.press("Shift+ArrowUp");
  await expect(chart.getByRole("button", { name: "Point 1 of 2: 0 becomes 10" })).toBeFocused();
  await page.getByRole("button", { name: "Undo", exact: true }).click();

  // The photo tells which colour it is.
  await page.getByText("Colour mixer", { exact: true }).click();
  await openTab(page, "Edit");
  await page.getByRole("button", { name: "Blue", exact: true }).last().click();
  await page.getByRole("button", { name: "Pick from photo" }).click();
  const area = (await page.locator(".area").boundingBox())!;
  await page.mouse.click(area.x + area.width * 0.35, area.y + area.height * 0.3);
  const saturation = page.getByRole("slider", { name: /^(Red|Orange) saturation$/ });
  await expect(saturation).toBeVisible();
  await expect(page.getByText("Original", { exact: true })).toBeHidden();
  const spread = async () => {
    const values = await color();

    return Math.max(...values) - Math.min(...values);
  };
  // The same with keys: from the middle to that place.
  const chosen = await saturation.getAttribute("aria-label");
  await page.getByRole("button", { name: "Blue", exact: true }).last().click();
  await expect(saturation).toBeHidden();
  await page.getByRole("button", { name: "Pick from photo" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^Place to pick a colour/ })).toBeFocused();

  for (const key of ["ArrowUp", "ArrowLeft"]) {
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press(key);
    }
  }

  await page.keyboard.press("Enter");
  await expect(saturation).toBeVisible();
  expect(await saturation.getAttribute("aria-label")).toBe(chosen);
  await expect(page.getByRole("button", { name: "Pick from photo" })).toBeFocused();
  const before = await spread();
  await saturation.fill("-100");
  await expect.poll(spread).toBeLessThan(before * 0.6);
  await page.getByRole("button", { name: "Reset colour mixer" }).click();
  await back();

  // The histogram follows the picture.
  const shape = () => page.locator(".histogram path").first().getAttribute("d");
  const first = await shape();
  expect(first).toContain("L63");
  await setSlider(page, "Brightness", "1");
  await expect.poll(shape).not.toBe(first);
  expect(watch.problems).toEqual([]);
});

test("a crop belongs to one photo, on screen, in the roll and in the file", async ({ page }) => {
  const watch = await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await openTab(page, "Crop");
  const pixels = page.getByText(/^\d+ × \d+ pixels$/);
  const size = async () => (await pixels.textContent())!.match(/\d+/g)!.map(Number);
  await expect(pixels).toBeVisible();
  const [width, height] = (await size()) as [number, number];
  await page.getByRole("button", { name: "Turn right" }).click();
  await expect.poll(size).toEqual([height, width]);
  await page.getByRole("button", { name: "1:1", exact: true }).click();
  const square = Math.min(width, height);
  await expect.poll(size).toEqual([square, square]);
  // Undo also lets go of the shape, or the next drag would bring it back.
  const pressed = page.getByRole("group", { name: "Shape" }).locator("[aria-pressed=true]");
  await page.keyboard.press("Control+z");
  await expect(pressed).toHaveText("Free");
  await page.getByRole("button", { name: "16:9", exact: true }).click();
  await page.getByRole("button", { name: "Turn left" }).click();
  const direction = page.getByRole("group", { name: "Direction" }).locator("[aria-pressed=true]");
  const [turned] = await direction.allTextContents();
  await page.keyboard.press("Control+z");
  await expect(direction).not.toHaveText(turned!);
  await expect(pressed).toHaveText("16:9");
  await page.getByRole("button", { name: "1:1", exact: true }).click();
  await expect.poll(size).toEqual([square, square]);

  // Dragging a corner keeps the shape, and is one step for undo.
  const corner = (await page.getByRole("button", { name: "Bottom right corner" }).boundingBox())!;
  const at = [corner.x + corner.width / 2 - 8, corner.y + corner.height / 2 - 8] as const;
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] - 160, at[1] - 160, { steps: 6 });
  await page.mouse.up();
  const [small, same] = (await size()) as [number, number];
  expect(small).toBeLessThan(square * 0.9);
  expect(Math.abs(small - same)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Control+z");
  await expect.poll(size).toEqual([square, square]);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(size).toEqual([small, same]);
  // Arrow keys move the part to keep, and do not open the next photo.
  const kept = page.getByTestId("crop");
  await kept.focus();
  const left = async () => (await kept.boundingBox())!.x;
  const before = await left();
  await page.keyboard.press("ArrowRight");
  await expect.poll(left).toBeGreaterThan(before);
  await expect(page.locator(".roll [aria-current]")).toHaveAccessibleName(/^Photo 1/);

  await page.getByRole("button", { name: "Done" }).click();
  await expect(kept).toBeHidden();
  const frame = page.locator(".area .frame");
  await expect
    .poll(async () => {
      const box = (await frame.boundingBox())!;

      return Math.abs(box.width - box.height);
    })
    .toBeLessThan(3);
  await expect
    .poll(async () => {
      const box = (await page.locator(".roll canvas").first().boundingBox())!;
      const ratio = await page
        .locator(".roll canvas")
        .first()
        .evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.height);

      return box.height > 0 ? ratio : 0;
    })
    .toBeCloseTo(1, 1);
  // The size to zoom to is that of the crop, which is small enough to be seen whole.
  await page.getByRole("button", { name: "100%" }).click();
  await expect.poll(async () => Math.round((await frame.boundingBox())!.width)).toBe(small);
  await page.getByRole("button", { name: "Fit" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "This photo", exact: true }).click();
  const file = await save(page, "Save photo");
  expect((await look(page, file.data)).size).toEqual([small, same]);
  await page.getByRole("button", { name: "Close" }).click();

  // The other photo is still whole, and has no locked shape.
  await page.getByRole("button", { name: /^Photo 2/ }).click();
  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: "Reset crop" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Free" })).toHaveAttribute("aria-pressed", "true");
  expect(watch.problems).toEqual([]);
});

test("the look of one photo is copied to chosen ones", async ({ page }) => {
  const watch = await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp", "photo.heic");
  const button = page.getByRole("button", { name: "Copy this look to other photos" });
  // All photos have the same look now.
  await expect(button).toBeHidden();
  await page.getByRole("button", { name: "This photo only" }).click();
  await page.locator(".film", { hasText: "CineStill 800T" }).click();
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Copy this look" });
  await expect(dialog.getByRole("checkbox")).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "Copy to 0 photos" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Choose all" }).click();
  await dialog.getByRole("checkbox", { name: "Photo 2, photo.webp" }).uncheck();
  await dialog.getByRole("button", { name: "Copy to 1 photo" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Copied this look to 1 photo.")).toBeVisible();
  const names = page.locator(".roll .print > span");
  await expect(names).toHaveText(["CineStill 800T", "Portra 400", "CineStill 800T"]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(names).toHaveText(["CineStill 800T", "Portra 400", "Portra 400"]);
  await expect(page.locator(".roll [aria-current]")).toHaveAccessibleName(/^Photo 3/);
  expect(watch.problems).toEqual([]);
});

test("lists work with keys and search, and close before the window around them", async ({
  page,
}) => {
  await openApp(page);
  await openTab(page, "Darkroom");
  const format = page.getByRole("combobox", { name: "Film format" });
  await format.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { selected: true })).toContainText("35mm");
  // Letters find a choice, and are no shortcuts while a list is open.
  await page.keyboard.type("half");
  await page.keyboard.press("Enter");
  await expect(format).toHaveText("Half frame");
  await expect(format).toBeFocused();
  await expect(page.getByRole("listbox")).toBeHidden();
  // Safari does not focus a button that is clicked, and a press on a heading must not take the keys away.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await format.dispatchEvent("click");
  await page.getByText("Sheet film").click();
  await expect(format).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.locator(".marked")).toContainText("4×5");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(format).toHaveText("Half frame");

  await page.getByText("Scan or print", { exact: true }).click();
  const paper = page.getByRole("combobox", { name: "Scan or paper", exact: true });
  await paper.click();
  const search = page.getByRole("combobox", { name: "Search scan or paper" });
  await expect(search).toBeFocused();
  await search.fill("nothing like this");
  await expect(page.getByText("Nothing found.")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByRole("option")).toHaveCount(10);
  // The first choice is marked again, also after moving through a shorter list.
  const marked = page.locator(`[id="${await search.getAttribute("aria-activedescendant")}"]`);
  await expect(marked).toContainText("Usual for this film");
  await search.fill("kodak");
  await page.keyboard.press("ArrowDown");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveAttribute("aria-activedescendant", /-0$/);
  await expect(page.getByRole("group", { name: "Cinema print film" })).toContainText("2383");
  // Enter that ends the typing of a character does not choose.
  await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(search).toBeVisible();
  // Also the words of a heading count.
  await search.fill("cinema 2383");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(paper).toHaveText("Kodak Vision 2383");
  await page.getByRole("button", { name: "Reset Scan or paper" }).click();
  await expect(paper).toHaveText("Usual for this film");

  await page.keyboard.press("Control+s");
  await page.getByRole("combobox", { name: "Size" }).click();
  await expect(page.getByRole("listbox", { name: "Size" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox", { name: "Size" })).toBeHidden();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("the film roll hides, and stays hidden", async ({ page }) => {
  await openApp(page);
  const roll = page.getByRole("navigation", { name: "Photos" });
  const button = page.getByRole("button", { name: "Film roll" });
  const height = async () => (await page.locator(".area").boundingBox())!.height;
  await expect(roll).toBeVisible();
  const before = await height();
  await button.click();
  await expect(roll).toBeHidden();
  expect(await height()).toBeGreaterThan(before + 80);
  await page.reload();
  await expect(button).toBeEnabled();
  await expect(roll).toBeHidden();
  await page.keyboard.press("p");
  await expect(roll).toBeVisible();
});

test("the film roll has the shape of real film on every screen", async ({ page }) => {
  await openApp(page);

  for (const width of [1280, 412]) {
    await page.setViewportSize({ width, height: 800 });
    const { holes, ratio } = await page.locator(".roll").evaluate((roll) => {
      const [first, second] = [...roll.querySelectorAll("li")].map(
        (item) => item.getBoundingClientRect().left,
      );
      const row = getComputedStyle(roll.querySelector(".row")!).fill;
      const pattern = roll.querySelector<SVGPatternElement>(/#[\w-]+/.exec(row)![0])!;
      const frame = roll.querySelector(".frame")!.getBoundingClientRect();

      return {
        holes: (second! - first!) / pattern.width.baseVal.value,
        ratio: frame.width / frame.height,
      };
    });
    expect(holes).toBeCloseTo(8, 3);
    expect(ratio).toBeCloseTo(1.5, 2);
  }
});

test("everything under the photo and in the sections fits at any width", async ({ page }) => {
  await openApp(page);

  for (const width of [900, 1010, 1024, 1070, 1090, 1280]) {
    await page.setViewportSize({ width, height: 760 });
    const viewer = (await page.locator(".viewer").boundingBox())!;
    const first = (await page.locator(".bar button").first().boundingBox())!;
    const last = (await page.getByRole("button", { name: "Film roll" }).boundingBox())!;
    expect(first.x, `${width}`).toBeGreaterThanOrEqual(viewer.x);
    expect(last.x + last.width, `${width}`).toBeLessThanOrEqual(viewer.x + viewer.width);
  }

  // A small phone on its side has the narrowest controls of all.
  await page.setViewportSize({ width: 568, height: 320 });

  for (const tab of ["Edit", "Darkroom"]) {
    await openTab(page, tab);
    const outside = await page.locator("#panel").evaluate(async (panel) => {
      panel.querySelectorAll("details").forEach((section) => {
        section.open = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 400));
      const { right } = panel.getBoundingClientRect();

      return [...panel.querySelectorAll("details button, details input, details .field")]
        .filter((element) => element.getBoundingClientRect().right > right)
        .map((element) => element.outerHTML.slice(0, 80));
    });
    expect(outside).toEqual([]);
  }
});

test("size and quality reach the saved file", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg");
  await page.evaluate(() => {
    const real = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function convert(options) {
      Object.assign(window, { quality: options?.quality });

      return real.call(this, options);
    };
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await choose(page, "Size", "1080 pixels");
  await setSlider(page, "JPEG quality", "70");
  const { data } = await save(page, "Save photo");
  expect(Math.max(...(await look(page, data)).size)).toBe(1080);
  expect(await page.evaluate(() => (window as never as { quality: number }).quality)).toBe(0.7);
});

test("sections open softly, and at once for people who want less motion", async ({
  page,
  browserName,
}) => {
  await openApp(page);
  await openTab(page, "Edit");
  const name = await page.locator("details:not([open]) summary").first().innerText();
  const section = page.locator("details", { has: page.locator("summary", { hasText: name }) });
  /** Opens or closes the section, and gives its height in the next picture on screen. */
  const heightAfter = (open: boolean) =>
    section.evaluate(async (element: HTMLDetailsElement, isOpen) => {
      element.open = isOpen;
      await new Promise(requestAnimationFrame);

      return element.getBoundingClientRect().height;
    }, open);

  await page.emulateMedia({ reducedMotion: "reduce" });
  const opened = await heightAfter(true);
  const closed = await heightAfter(false);
  expect(closed).toBeLessThan(60);
  expect(opened).toBeGreaterThan(250);

  // Starts halfway and then hardly moves, so it does not matter how fast this computer draws. Scripts cannot stop this
  // animation, because browsers do not list it.
  const slowDown = async () => {
    const usual = await page.evaluate(() => {
      const { style } = document.documentElement;
      const value = getComputedStyle(document.documentElement).getPropertyValue("--quick");
      style.setProperty("--quick", "1000s linear -500s");

      return value;
    });
    expect(Number.parseFloat(usual)).toBeGreaterThan(0);
  };
  await slowDown();

  for (const open of [true, false]) {
    if (browserName === "webkit") {
      // Safari finishes an animation that is going on, also when people now want less motion.
      await page.reload();
      await waitForPhoto(page);
      await openTab(page, "Edit");
      await slowDown();
    }

    // Both ways once without motion, which also ends an animation that is still going on.
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await heightAfter(open)).toBe(open ? opened : closed);
    expect(await heightAfter(!open)).toBe(open ? closed : opened);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const half = await heightAfter(open);
    expect(half).toBeGreaterThan(closed + 50);
    expect(half).toBeLessThan(opened - 50);
  }
});

test("says who made it and where the source code is", async ({ page }) => {
  await openApp(page);
  const controls = page.getByRole("complementary", { name: "Controls" });
  await expect(controls.getByRole("link", { name: "Made by Risan" })).toHaveAttribute(
    "href",
    "https://risanb.com",
  );
  await expect(controls.getByRole("link", { name: "Source code" })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\//,
  );
  await page.getByRole("button", { name: "Help" }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Source code" })).toBeVisible();
});

test("shapes wait for the photo that is opening", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.dng");
  await openTab(page, "Crop");
  await expect(page.getByRole("button", { name: "1:1", exact: true })).toBeEnabled();
  // The answer of the decoder is held back.
  await page.evaluate(() => {
    const real = createImageBitmap;
    Object.assign(window, {
      createImageBitmap: async (...values: Parameters<typeof real>) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));

        return real(...values);
      },
    });
  });
  await page.getByTestId("photo-files").setInputFiles(fixture("photo.webp"));
  await expect(page.getByRole("button", { name: "1:1", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "1:1", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "1:1", exact: true }).click();
  const [width, height] = (await page.getByText(/^\d+ × \d+ pixels$/).textContent())!.match(
    /\d+/g,
  )!;
  expect(width).toBe(height);
});

test("undo works right after a choice from a list, and resets reach hidden sliders", async ({
  page,
}) => {
  await openApp(page);
  await openTab(page, "Darkroom");
  const format = page.getByRole("combobox", { name: "Film format" });
  const start = (await format.textContent())!;
  await choose(page, "Film format", "Super 16");
  await expect(format).not.toHaveText(start);
  await page.keyboard.press("Control+z");
  await expect(format).toHaveText(start);
  await page.keyboard.press("Control+Shift+z");
  await expect(format).not.toHaveText(start);

  // Black and white film is printed on paper, and only paper can be preflashed.
  await openTab(page, "Film");
  await page.getByRole("button", { name: "Black and white" }).click();
  await page.locator(".film", { hasText: "Tri-X 400" }).click();
  await openTab(page, "Darkroom");
  await page.getByText("Scan or print", { exact: true }).click();
  await setSlider(page, "Preflash", "30");
  await choose(page, "Scan or paper", "Lab scan As photo labs");
  await expect(slider(page, "Preflash")).toBeHidden();
  await page.getByRole("button", { name: "Reset scan or print" }).click();
  await expect(slider(page, "Preflash")).toHaveValue("0");
  await expect(page.getByRole("button", { name: "Reset scan or print" })).toBeHidden();
});

test("keys work, but not while somebody types or a window is open", async ({ page }) => {
  await openApp(page);
  const current = page.locator(".roll [aria-current]");
  await page.keyboard.press("ArrowRight");
  await expect(current).toHaveAccessibleName(/^Photo 2/);
  // A slider keeps its arrow keys, and so do the tabs.
  await slider(page, "Grain").focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider(page, "Grain")).toHaveValue("105");
  await page.getByRole("tab", { name: "Film" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Edit" })).toBeFocused();
  await expect(current).toHaveAccessibleName(/^Photo 2/);
  await openTab(page, "Presets");
  await page.getByLabel("Preset name").pressSequentially("ohz?");
  await expect(page.getByLabel("Preset name")).toHaveValue("ohz?");
  await expect(page.getByRole("tab", { name: "Film" })).toBeVisible();
  await expect(page.getByText("Original", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Presets" }).focus();
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Help" })).toBeVisible();
  await page.keyboard.press("h");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tab", { name: "Film" })).toBeVisible();
  await page.keyboard.press("z");
  await expect(page.locator(".area")).toHaveClass(/zoomed/);
  await page.keyboard.press("Control+s");
  await expect(page.getByRole("dialog", { name: "Save" })).toBeVisible();
});

test("search engines find the text without running the app", async ({ request }) => {
  const html = await (await request.get("/")).text();
  expect(html).toContain("<h1>Film Lab: free film simulation for your photos</h1>");
  const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]!);
  expect(data["@type"]).toBe("WebApplication");
  const site = "https://filmlab.risanb.com";
  expect(html).toContain(`<link rel="canonical" href="${site}/" />`);

  for (const path of ["/share.jpg", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png"]) {
    const type = (await request.get(path)).headers()["content-type"];
    expect(type, path).toMatch(/^image\//);
  }

  const manifest = await (
    await request.get(/rel="manifest" href="([^"]+)"/.exec(html)![1]!)
  ).json();
  expect(manifest).toMatchObject({ name: "Film Lab", start_url: "/", display: "standalone" });
  expect(manifest.icons.length).toBeGreaterThan(1);

  for (const { src, type } of manifest.icons) {
    expect((await request.get(src)).headers()["content-type"], src).toContain(type);
  }

  expect(await (await request.get("/robots.txt")).text()).toContain(`${site}/sitemap.xml`);
  expect(await (await request.get("/sitemap.xml")).text()).toContain(`<loc>${site}/</loc>`);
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
  // The small pictures are there again as well.
  await expect
    .poll(() =>
      page
        .locator(".film canvas")
        .evaluateAll(
          (all) => all.filter((canvas) => (canvas as HTMLCanvasElement).width <= 3).length,
        ),
    )
    .toBe(0);
  await openTab(page, "Edit");
  await setSlider(page, "Brightness", "1");
  await expect
    .poll(async () => difference(await colorAt(page, 0.3, 0.3), before))
    .toBeGreaterThan(10);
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
  await page.locator(".film", { hasText: "Gold 200" }).click();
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
    observer.observe(document.querySelector("dialog[open]")!, { childList: true, subtree: true });
  });
  const disturbed = unzip((await save(page, "Save 2 photos")).data);
  expect(disturbed).toEqual(calm);
  await expect(page.locator(".film[aria-pressed=true]")).toContainText("Velvia 50");
});

test("a film that cannot be loaded says so and can be tried again", async ({ page }) => {
  await page.route("**/kodak_ektar_100.bin", (route) => route.abort());
  await page.route("**/kodak_gold_200.bin", (route) => route.fulfill({ status: 404 }));
  await openApp(page);
  const notice = page.getByRole("alert");
  // The site was updated and has other film data now.
  await page.locator(".film", { hasText: "Gold 200" }).click();
  await expect(notice).toContainText("then reload this page");
  await expect(notice.getByRole("button")).toHaveCount(0);
  await page.locator(".film", { hasText: "Ektar 100" }).click();
  await expect(notice).toContainText("This film could not be loaded");
  // The picture still shows the film from before, and says so.
  await expect(page.getByRole("img", { name: "desert.jpg on Portra 400" })).toBeVisible();
  await openTab(page, "Darkroom");
  await page.getByText("Film data", { exact: true }).click();
  const reload = page.getByRole("button", { name: "Load film data" });
  await expect(reload).toBeVisible();
  await page.unroute("**/kodak_ektar_100.bin");
  await reload.click();
  await expect(page.getByRole("img", { name: /^Characteristic curves/ })).toBeVisible();
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(notice).toBeHidden();
  await expect(page.getByRole("img", { name: "desert.jpg on Ektar 100" })).toBeVisible();
});

test("a film that loads slowly does not hold up the next one", async ({ page }) => {
  const waiting: (() => void)[] = [];
  await page.route("**/kodak_ektar_100.bin", async (route) => {
    await new Promise<void>((resolve) => waiting.push(resolve));
    await route.abort();
  });
  await openApp(page);
  await page.locator(".film", { hasText: "Ektar 100" }).click();
  await expect(page.getByText("Loading film…")).toBeVisible();
  await expect(page.getByRole("img", { name: "desert.jpg on Portra 400" })).toBeVisible();
  // The roll already has the new name, so the old pictures must be gone there.
  const roll = page.locator(".roll canvas");
  const widths = () =>
    roll.evaluateAll((list) => list.map((canvas) => (canvas as HTMLCanvasElement).width));
  await expect.poll(async () => Math.max(...(await widths()))).toBe(3);
  await page.locator(".film", { hasText: "Gold 200" }).click();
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

  // Also when the next photo cannot take its place.
  await page.getByTestId("photo-files").setInputFiles([
    { name: "good.jpg", mimeType: "image/jpeg", buffer: readFileSync(fixture("rotated.jpg")) },
    { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") },
  ]);
  await expect.poll(async () => Math.min(...(await widths()))).toBeGreaterThan(3);
  await page.getByRole("button", { name: "Remove good.jpg" }).click();
  await expect(page.getByRole("alert")).toContainText("broken.jpg could not be opened");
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
  await expect(area).not.toHaveClass(/zoomed/);
  await page.mouse.dblclick(...at(0.65, 0.4));
  await expect(area).toHaveClass(/zoomed/);
  await page.waitForTimeout(300);
  expect(await topLeft()).toBeLessThan(6);
  // The button goes to the full size as well.
  await page.getByRole("button", { name: "Fit" }).click();
  await page.getByRole("button", { name: "100%" }).click();
  await expect(area).toHaveClass(/zoomed/);
});

test("Stop saves nothing, also when the last photo is just finished", async ({ page }) => {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.heic", "photo.dng");
  let downloads = 0;
  page.on("download", () => downloads++);
  const open = page.getByRole("button", { name: "Save", exact: true });
  await open.click();
  await page.getByRole("button", { name: "Save 3 photos" }).click();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await open.click();
  // The dialog is ready again once the photo in progress has been dropped.
  await expect(page.getByRole("button", { name: "Save 3 photos" })).toBeEnabled();
  await page.getByRole("button", { name: "This photo", exact: true }).click();
  // Nothing else happens after the encoder of a PNG file, so the download would start at once.
  await choose(page, "File type", "PNG");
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

  // The open photo is in sight when the roll comes back.
  await page.getByRole("button", { name: /^Photo 90,/ }).click();
  await page.keyboard.press("p");
  await expect(page.locator(".roll")).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("p");
  await expect(page.getByRole("button", { name: /^Photo 91,/ })).toBeInViewport();
});

test("the licences of all parts come with the site", async ({ request }) => {
  const text = await (await request.get("/licenses.txt")).text();

  for (const part of [
    "GNU GENERAL PUBLIC LICENSE",
    "CC BY-SA 4.0",
    "SIL OPEN FONT LICENSE",
    "Yuxi (Evan) You",
    "PagePatrol",
    // LibRaw and what it contains.
    "LibRaw LLC",
    "This code is licensed under a (3-clause) BSD license as follows",
    "THIS SOFTWARE IS PROVIDED BY ROLAND KARLSSON",
    "Parts of the Adobe DNG SDK 1.4",
    "typed-cstruct",
    "Nick Williams",
    "Atomico",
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

test("a closing list lets presses through, and keys always show where they are", async ({
  page,
}) => {
  await openApp(page);
  await openTab(page, "Darkroom");
  const format = page.getByRole("combobox", { name: "Film format", exact: true });
  await format.click();
  const box = (await page.getByRole("option").nth(2).boundingBox())!;
  // Asked in the same moment, long before the list has faded away.
  const hit = await page.evaluate(
    ([x, y]) => {
      const popup = document.querySelector<HTMLElement>("[popover]:popover-open")!;
      const on = () => popup.contains(document.elementFromPoint(x!, y!));
      const before = on();
      popup.hidePopover();

      return { before, after: on() };
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(hit).toEqual({ before: true, after: false });

  for (const forcedColors of ["none", "active"] as const) {
    await page.emulateMedia({ forcedColors });
    const outline = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element) => {
          const { outlineStyle, outlineWidth } = getComputedStyle(element);

          return `${outlineStyle} ${outlineWidth}`;
        });
    await format.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    expect(await outline(".marked")).toBe("solid 2px");
    await page.keyboard.press("Escape");
    await openTab(page, "Edit");
    await page.locator("#panel input[type=range]:visible").first().focus();
    // Firefox only shows it when a key brought the focus there.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("ArrowRight");
    expect(await outline("input[type=range]:focus-visible")).toMatch(/^solid [1-9]/);
    await openTab(page, "Darkroom");
  }
});

/** Opens the crop of a photo, with what the tests of the shapes for social media need. */
async function openShapes(page: Page) {
  await openApp(page);
  await addPhotos(page, "rotated.jpg", "photo.webp");
  await openTab(page, "Crop");
  const social = page.getByRole("group", { name: "For social media" });
  const button = (name: string) => social.getByRole("button", { name });
  const chosen = (name: string) => expect(button(name)).toHaveAttribute("aria-pressed", "true");
  const pixels = () => page.getByText(/^\d+ × \d+ pixels$/).textContent();
  const ratio = async () => {
    const [width, height] = (await pixels())!.match(/\d+/g)!.map(Number) as [number, number];

    return width / height;
  };
  const isTall = () =>
    page.locator(".area .frame").evaluate((frame) => {
      const { width, height } = frame.getBoundingClientRect();

      return height > width;
    });
  /** The photo lies the other way after a turn, and the story still stands. */
  const turnsUpright = async (name: string, now: boolean) => {
    await page.getByRole("button", { name }).click();
    await expect.poll(isTall).toBe(now);
    await expect.poll(ratio).toBeCloseTo(9 / 16, 1);
    await chosen("Instagram and TikTok story");
  };

  return { social, button, chosen, pixels, ratio, isTall, turnsUpright };
}

test("crops to the shapes of social media, whichever way the photo is turned", async ({ page }) => {
  const { social, button, chosen, ratio, isTall, turnsUpright } = await openShapes(page);

  for (const [name, shape] of [
    ["Instagram post", 4 / 5],
    ["Instagram tall", 3 / 4],
    ["Instagram and TikTok story", 9 / 16],
    ["Instagram wide", 1.91],
    ["Pinterest pin", 2 / 3],
    ["YouTube thumbnail", 16 / 9],
    ["Facebook cover", 851 / 315],
    ["X header", 3],
  ] as const) {
    await social.getByRole("button", { name }).click();
    await expect.poll(ratio, name).toBeCloseTo(shape, 1);
  }

  await expect(social.getByRole("button")).toHaveCount(8);
  // Every app has its badge, and a story is for two of them.
  await expect(social.locator("svg")).toHaveCount(9);
  const upright = await isTall();
  await button("Instagram and TikTok story").click();
  // It cannot lie on its side, so there is no choice of direction.
  await expect(page.getByRole("group", { name: "Direction" })).toBeHidden();
  await turnsUpright("Turn right", !upright);
  await page.keyboard.press("Control+z");
  await expect.poll(isTall).toBe(upright);
  await chosen("Instagram and TikTok story");

  // Undo, redo and other photos bring back the shape as well, not only the rectangle.
  await button("X header").click();
  await page.keyboard.press("Control+z");
  await chosen("Instagram and TikTok story");
  await turnsUpright("Turn left", !upright);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await chosen("X header");
  await page.keyboard.press("Control+Shift+z");
  await turnsUpright("Turn right", !upright);
  await page.getByRole("button", { name: /^Photo 2/ }).click();
  await expect(page.getByRole("button", { name: "Free" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /^Photo 1/ }).click();
  await chosen("Instagram and TikTok story");
  await turnsUpright("Turn right", upright);
});

test("a social crop keeps its size in a turn, and its shape when a drag is undone", async ({
  page,
}) => {
  const { button, chosen, pixels, ratio, isTall, turnsUpright } = await openShapes(page);
  const upright = await isTall();
  await button("Instagram and TikTok story").click();

  // A small crop keeps its size when the photo is turned.
  const corner = (await page.getByRole("button", { name: "Bottom right corner" }).boundingBox())!;
  const at = [corner.x + corner.width / 2 - 8, corner.y + corner.height / 2 - 8] as const;
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] - 60, at[1] - 110, { steps: 6 });
  await page.mouse.up();
  const small = await pixels();
  await turnsUpright("Turn left", !upright);
  expect(await pixels()).toBe(small);
  await turnsUpright("Turn right", upright);
  expect(await pixels()).toBe(small);

  // Undo in the middle of a drag ends that drag, instead of mixing two shapes.
  await button("X header").click();
  await button("Instagram and TikTok story").click();
  const grip = (await page.getByRole("button", { name: "Right edge" }).boundingBox())!;
  const from = [grip.x + grip.width / 2 - 4, grip.y + grip.height / 2] as const;
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.keyboard.press("Control+z");
  await chosen("X header");
  await page.mouse.move(from[0] - 50, from[1], { steps: 4 });
  await page.mouse.up();
  await chosen("X header");
  expect(await ratio()).toBeCloseTo(3, 1);

  // Choosing the same again after a turn changes nothing, so the next undo takes the turn back.
  await page.getByRole("button", { name: "Reset crop" }).click();
  await button("X header").click();
  const before = await pixels();
  await page.getByRole("button", { name: "Turn right" }).click();
  await expect.poll(pixels).not.toBe(before);
  await button("X header").click();
  await page.keyboard.press("Control+z");
  await expect.poll(pixels).toBe(before);

  // The same numbers, but this one follows the photo.
  await button("YouTube").click();
  await page.getByRole("button", { name: "16:9", exact: true }).click();
  await expect(page.getByRole("group", { name: "Direction" })).toBeVisible();
  await page.keyboard.press("Control+z");
  await chosen("YouTube");
  await page.getByRole("button", { name: "Reset crop" }).click();
  await expect(page.getByRole("button", { name: "Free" })).toHaveAttribute("aria-pressed", "true");
});

test("all of a tab can be pressed, also the space around its tile", async ({ page }) => {
  await openApp(page);
  const missed = await page.getByRole("group", { name: "Compare" }).evaluate((group) =>
    [...group.querySelectorAll("button")].flatMap((button, i, { length }) => {
      const { left, right, top, bottom } = button.getBoundingClientRect();

      return [top + 1, bottom - 1].flatMap((y) =>
        // The outer corners of the whole group are round.
        [...(i > 0 ? [left + 1] : []), ...(i < length - 1 ? [right - 1] : [])].filter(
          (x) => document.elementFromPoint(x, y)?.closest("button") !== button,
        ),
      );
    }),
  );
  expect(missed).toEqual([]);
});

test("the logo moves when the page opens and under the pointer, unless people want less motion", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const moves: string[] = [];
    Object.assign(window, { moves });

    for (const type of ["animationstart", "animationend", "transitionrun", "transitionend"]) {
      document.addEventListener(type, (event) => {
        const part = event.target as Element;

        if (part.closest(".logo")) {
          moves.push(`${type} ${part.getAttribute("class")}`);
        }
      });
    }
  });
  const moves = () =>
    page.evaluate(() => (window as never as { moves: string[] }).moves.toSorted());
  const both = (type: string) =>
    ["end", "start"].flatMap((at) =>
      ["first", "holes", "second"].map((part) => `${type}${at} ${part}`),
    );
  const transform = () =>
    page.locator(".logo .holes").evaluate((group) => getComputedStyle(group).transform);
  await openApp(page);
  await expect.poll(moves).toEqual(both("animation"));
  // At rest, it is the plain letter.
  expect(await transform()).toBe("none");
  const title = page.getByRole("heading", { level: 1 });
  const under = ["end", "run"].flatMap((at) =>
    ["first", "holes", "second"].map((part) => `transition${at} ${part}`),
  );
  // Firefox can lose the pointer while it still arranges the page. Then all of this starts again.
  await expect(async () => {
    await page.mouse.move(600, 400);
    await expect.poll(transform, { timeout: 1000 }).toBe("none");
    await page.evaluate(() => {
      (window as never as { moves: string[] }).moves.length = 0;
    });
    await title.hover();
    await expect.poll(moves, { timeout: 1000 }).toEqual(under);
    // Longer than the move itself, so nothing can still be on its way.
    await page.waitForTimeout(500);
    expect(await title.evaluate((element) => element.matches(":hover"))).toBe(true);
    expect(await moves()).toEqual(under);
    expect(await transform()).toBe("matrix(1, 0, 0, 1, 0, -6.5)");
  }).toPass();

  await page.mouse.move(600, 400);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);
  await expect(async () => {
    await page.mouse.move(600, 400);
    await title.hover();
    await page.waitForTimeout(500);
    expect(await title.evaluate((element) => element.matches(":hover"))).toBe(true);
  }).toPass();
  // Nothing since the page opened, also not in a try that lost the pointer, and nothing that is still to come.
  expect(await moves()).toEqual([]);
  expect(await transform()).toBe("none");
  expect(
    await page.locator(".logo").evaluate((logo) => logo.getAnimations({ subtree: true }).length),
  ).toBe(0);
});

test("favourite films stay on this device, also after a reload", async ({ page }) => {
  const watch = await openApp(page);
  const kind = (name: string) => page.getByRole("button", { name, exact: true });
  const heart = kind("Favourite");
  // Every kind has a picture of its own.
  const pictures = await page
    .getByRole("group", { name: "Kind of film" })
    .locator("svg")
    .evaluateAll((all) => all.map((svg) => svg.innerHTML.replaceAll(/<!--.*?-->/g, "").trim()));
  expect(pictures.filter(Boolean)).toHaveLength(8);
  expect(new Set(pictures).size).toBe(8);
  await kind("Favourites").click();
  await expect(page.getByText("No favourites yet.")).toBeVisible();
  await expect(heart).toHaveAttribute("aria-pressed", "false");
  await heart.click();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".film")).toHaveText(["Portra 400"]);

  // The heart on a picture does not choose that film.
  await kind("Slide").click();
  const velvia = page.locator(".card", { hasText: "Velvia 50" });
  await velvia.hover();
  await velvia.locator(".heart").click();
  await expect(page.getByRole("heading", { name: "Kodak Portra 400" })).toBeVisible();
  await expect(kind("Favourite: Fujifilm Velvia 50")).toHaveAttribute("aria-pressed", "true");
  // The same with keys, and nothing about the photo changes.
  await velvia.locator(".film").focus();
  await page.keyboard.press("Tab");
  await expect(velvia.locator(".heart")).toBeFocused();
  await page.mouse.move(5, 400);
  await expect(velvia.locator(".heart")).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(velvia.locator(".heart")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();

  await page.reload();
  await kind("Favourites").click();
  await expect(page.locator(".film")).toHaveText(["Portra 400", "Velvia 50"]);
  // A film that is taken off stays until the list is left, so that can be taken back.
  await velvia.hover();
  await velvia.locator(".heart").click();
  await expect(page.locator(".film")).toHaveCount(2);
  await expect(velvia.locator(".heart")).toHaveAttribute("aria-pressed", "false");
  await kind("Popular").click();
  await kind("Favourites").click();
  await expect(page.locator(".film")).toHaveText(["Portra 400"]);

  // Nothing is sent anywhere, and broken data does no harm.
  expect(watch.requests.filter((url) => !/^(http:\/\/\[::1\]|blob:|data:)/.test(url))).toEqual([]);
  await page.evaluate(() =>
    localStorage.setItem("filmlab.favourites", '["nothing", 7, "kodak_gold_200"]'),
  );
  await page.reload();
  await kind("Favourites").click();
  await expect(page.locator(".film")).toHaveText(["Gold 200"]);
  await page.evaluate(() => localStorage.setItem("filmlab.favourites", "{broken"));
  await page.reload();
  await kind("Favourites").click();
  await expect(page.getByText("No favourites yet.")).toBeVisible();
  expect(watch.problems).toEqual([]);
});

test("two tabs share their favourites", async ({ page, context }) => {
  await openApp(page);
  const other = await context.newPage();
  await openApp(other);
  const kind = (tab: Page, name: string) => tab.getByRole("button", { name, exact: true });

  for (const tab of [page, other]) {
    await kind(tab, "Favourites").click();
  }

  await kind(other, "Favourite").click();
  await expect(page.locator(".film")).toHaveText(["Portra 400"]);
  // Taken off in the other tab, it is no press of this one that could be taken back.
  await kind(other, "Favourite").click();
  await expect(page.getByText("No favourites yet.")).toBeVisible();
  await expect(other.locator(".film")).toHaveText(["Portra 400"]);
});

test("a long section can be closed from far down, and its title stays in sight", async ({
  page,
}) => {
  await openApp(page);
  await page.setViewportSize({ width: 390, height: 640 });
  await openTab(page, "Edit");
  const title = page.locator("summary", { hasText: "Light" });
  await page.getByRole("slider", { name: "Blacks" }).evaluate((element) => {
    element.scrollIntoView({ block: "end" });
  });
  await title.click();
  await page.waitForTimeout(400);
  const top = (await page.locator("#panel").boundingBox())!.y;
  expect((await title.boundingBox())!.y).toBeGreaterThanOrEqual(top);
  await expect(title).toBeInViewport({ ratio: 1 });
});

test("the title of an open section stands out, and stays while its sliders move past", async ({
  page,
}) => {
  await openApp(page);
  await openTab(page, "Darkroom");
  const panel = page.locator("#panel");
  const title = (name: string) => page.locator("summary", { hasText: name });
  const style = (name: string) =>
    title(name).evaluate((element) => {
      const { backgroundColor, fontSize, fontWeight } = getComputedStyle(element);

      return {
        backgroundColor,
        fontSize: Number.parseFloat(fontSize),
        fontWeight: Number(fontWeight),
      };
    });
  const closed = await style("Grain");
  await title("Scan or print").click();
  // A print has more sliders than a scan.
  await choose(page, "Scan or paper", "Kodak Portra Endura");
  await title("Grain").click();
  const open = await style("Grain");
  expect(open.backgroundColor).not.toBe(closed.backgroundColor);
  const label = await page.getByText("Shadow contrast", { exact: true }).evaluate((element) => {
    const { fontSize, fontWeight } = getComputedStyle(element);

    return { fontSize: Number.parseFloat(fontSize), fontWeight: Number(fontWeight) };
  });
  expect(open.fontSize).toBeGreaterThan(label.fontSize);
  expect(open.fontWeight).toBeGreaterThanOrEqual(label.fontWeight + 200);

  // Far down in the section, its title is still at the top, and nothing shows through.
  await page.getByRole("slider", { name: "Yellow filter" }).evaluate((element) => {
    element.scrollIntoView({ block: "start" });
  });
  const top = (await panel.boundingBox())!.y;
  await expect
    .poll(async () => Math.round((await title("Scan or print").boundingBox())!.y - top))
    .toBe(0);
  const bar = (await title("Scan or print").boundingBox())!;
  const yellow = (await page.getByText("Yellow filter", { exact: true }).boundingBox())!;
  expect(yellow.y).toBeGreaterThanOrEqual(bar.y + bar.height - 24);
  // Closed from there, the title does not jump out of sight.
  await title("Scan or print").click();
  await expect(title("Scan or print")).toBeInViewport({ ratio: 1 });
  await expect
    .poll(async () => (await title("Scan or print").boundingBox())!.y - top)
    .toBeGreaterThanOrEqual(0);
});

test("a look can be sent as a link, and opened without losing the own one", async ({ page }) => {
  const watch = await openApp(page);
  await page.locator(".film", { hasText: "Gold 200" }).click();
  await openTab(page, "Edit");
  await setSlider(page, "Warmth", "25");
  await openTab(page, "Presets");
  await page.getByLabel("Preset name").fill("Summer & sun");
  // Not every browser lets a test read the clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => void (document.title = text) },
    });
  });
  const copy = page.getByRole("button", { name: "Copy a link to this look" });
  await expect(copy).toHaveAttribute("data-pagepulse-click", "Share look");
  await copy.click();
  await expect(page.getByText("Copied a link to this look.")).toBeVisible();
  const link = await page.title();
  expect(link).toMatch(/^http:\/\/\[::1\]:4198\/#look=3&name=Summer/);

  // Somebody else, with a look of their own.
  await page.getByRole("button", { name: /^Neon night/ }).click();
  await page.goto("about:blank");
  await page.goto(link);
  await waitForPhoto(page);
  await expect(page.getByText("This is the look “Summer & sun”.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await page.getByRole("button", { name: "Back to mine" }).click();
  await expect(page.getByRole("heading", { name: "CineStill 800T" })).toBeVisible();

  // Also in a page that is already open. The same look twice has no way back to offer.
  const paste = (hash: string) => page.evaluate((text) => void (location.hash = text), hash);

  for (const action of [1, 0]) {
    await paste(new URL(link).hash);
    await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to mine" })).toHaveCount(action);
  }

  await paste("#look=3&film=kodak_go");
  await expect(page.getByText("cannot read the look in this link")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Kodak Gold 200" })).toBeVisible();

  // Without a clipboard, it can be copied by hand. Without a name, it says the film.
  await openTab(page, "Presets");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  await page.getByRole("button", { name: "Copy a link to this look" }).click();
  const field = page.getByLabel("could not copy the link");
  await expect(field).toHaveValue(/#look=3&film=kodak_gold_200&warmth=25$/);
  expect(await page.evaluate(() => getSelection()?.toString())).toContain("#look=3");
  const unnamed = new URL(await field.inputValue()).hash;
  await page.getByRole("button", { name: /^Neon night/ }).click();
  await expect(field).toBeHidden();

  // Nothing changes behind an open window. The look comes when it is closed.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await paste(unnamed);
  await page.waitForTimeout(300);
  await expect(page.getByText("This is a look on")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByText("This is a look on Kodak Gold 200.")).toBeVisible();

  // Also after more changes, and it can be done again.
  await openTab(page, "Edit");
  await setSlider(page, "Warmth", "-10");
  await page.getByRole("button", { name: "Back to mine" }).click();
  await openTab(page, "Film");
  await expect(page.getByRole("heading", { name: "CineStill 800T" })).toBeVisible();
  expect(watch.problems).toEqual([]);
});

/** Average colour of the same part of a photo, however large it is on screen and whatever is around it. */
async function skyOf(page: Page, picture: Locator, shape = 4 / 3): Promise<number[]> {
  const box = (await picture.boundingBox())!;
  const width = Math.min(box.width, box.height * shape);
  const height = width / shape;
  const shot = await page.screenshot({
    clip: {
      x: box.x + (box.width - width) / 2 + width * 0.7,
      y: box.y + (box.height - height) / 2 + height * 0.05,
      width: width * 0.2,
      height: height * 0.2,
    },
  });

  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const sums = [0, 0, 0];

    for (let i = 0; i < data.length; i += 4) {
      for (let k = 0; k < 3; k++) {
        sums[k]! += data[i + k]!;
      }
    }

    return sums.map((sum) => sum / (data.length / 4));
  }, shot.toString("base64"));
}

test("compares films on large pictures, and uses the one that is chosen", async ({ page }) => {
  const watch = await openApp(page);
  const viewer = page.locator(".area canvas");
  const compare = page.getByRole("button", { name: "Compare films" });
  const before = await skyOf(page, viewer);
  // The comparison shows what the photo will look like, so it needs the sliders too.
  await openTab(page, "Edit");
  await setSlider(page, "Brightness", "-1");
  await openTab(page, "Film");
  await expect.poll(async () => difference(await skyOf(page, viewer), before)).toBeGreaterThan(20);
  await compare.click();
  const dialog = await comparison(page, 2);
  const pictures = dialog.getByRole("img", { name: /^Your photo on/ });
  expect((await pictures.first().boundingBox())!.width).toBeGreaterThan(500);
  await expect(dialog.getByRole("button", { name: "Keep Kodak Portra 400" })).toBeVisible();
  const portra = await skyOf(page, pictures.first());

  await choose(page, "Film 2", "Velvia 50");
  // Two pictures are about as large as the one of the viewer. In smaller ones, the same part cannot be measured exactly.
  await comparison(page, 2);
  await expect(pictures.nth(1)).toHaveAccessibleName("Your photo on Fujifilm Velvia 50");
  const velvia = await skyOf(page, pictures.nth(1));
  expect(difference(velvia, portra)).toBeGreaterThan(20);
  await dialog.getByRole("button", { name: "Add a film" }).click();
  await dialog.getByRole("button", { name: "Add a film" }).click();
  await comparison(page, 4);
  await expect(dialog.getByRole("button", { name: "Add a film" })).toBeHidden();
  // Every film is there only once.
  const names = await pictures.evaluateAll((list) => list.map((canvas) => canvas.ariaLabel));
  expect(new Set(names).size).toBe(4);
  await dialog.getByRole("combobox", { name: "Film 1" }).click();
  await expect(dialog.getByRole("option", { name: "Velvia 50" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Remove Kodak Gold 200" }).click();
  await comparison(page, 3);

  await dialog.getByRole("button", { name: "Use Fujifilm Velvia 50" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Fujifilm Velvia 50" })).toBeVisible();
  await expect.poll(async () => difference(await skyOf(page, viewer), velvia)).toBeLessThan(2);
  await openTab(page, "Edit");
  await expect(slider(page, "Brightness")).toHaveValue("-1");

  // One step back brings the film before. A press on a picture chooses it as well.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await openTab(page, "Film");
  await expect(page.getByRole("heading", { name: "Kodak Portra 400" })).toBeVisible();
  await expect.poll(async () => difference(await skyOf(page, viewer), portra)).toBeLessThan(2);
  await compare.click();
  await comparison(page, 3);
  await dialog.getByRole("img", { name: "Your photo on Fujifilm Velvia 50" }).click();
  await expect(page.getByRole("heading", { name: "Fujifilm Velvia 50" })).toBeVisible();
  // The browser reports the closing a moment later, when the window is open again.
  await compare.click();
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("dialog[open] .close")!.click();
    document.querySelector<HTMLElement>(".compare")!.click();
  });
  await comparison(page, 3);
  expect(watch.problems).toEqual([]);
});

/** Every step of the zoom is a drawing of its own, and here they are made without a graphics card. */
const SLOWLY = { timeout: 20_000 };

test("zooms into the same detail on all compared films", async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 560 });
  const watch = await openApp(page);
  await addLargePhoto(page);
  await page.getByRole("button", { name: "Compare films" }).click();
  const dialog = await comparison(page, 2);
  // Film and grain make the lines weaker, but whole, they are nearly gone.
  const least = async () => Math.min(...(await linesOf(page, 2)));
  const most = async () => Math.max(...(await linesOf(page, 2)));
  expect(await most()).toBeLessThan(25);
  await dialog.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(least, SLOWLY).toBeGreaterThan(40);

  // Somebody who looks closely does not choose a film by accident.
  const picture = dialog.locator(".picture").first();
  await picture.click();
  await expect(dialog).toBeVisible();
  const { x, y, width, height } = (await picture.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 280, y + height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(most, SLOWLY).toBeLessThan(25);
  // The keys bring the lines back.
  const steps = Math.round(280 / (width * 0.2));
  await dialog.getByRole("button", { name: "Show the whole photo" }).focus();

  for (let i = 0; i < steps; i++) {
    await page.keyboard.press("ArrowRight");
  }

  await expect.poll(least, SLOWLY).toBeGreaterThan(40);

  // Another film shows the same place. The keys still work, although the list has the focus.
  await choose(page, "Film 2", "Velvia 50");
  await expect.poll(least, SLOWLY).toBeGreaterThan(40);
  await page.keyboard.press("z");
  await expect(dialog.getByRole("button", { name: "Zoom in" })).toBeVisible();
  await page.keyboard.press("z");
  await expect(dialog.getByRole("button", { name: "Show the whole photo" })).toBeVisible();
  // The button that had the focus goes away.
  await dialog.getByRole("button", { name: "Add a film" }).click();
  await dialog
    .getByRole("button", { name: /^Remove/ })
    .last()
    .click();
  await page.keyboard.press("z");
  await expect(dialog.getByRole("button", { name: "Zoom in" })).toBeVisible();
  await page.keyboard.press("z");
  await expect(dialog.getByRole("button", { name: "Show the whole photo" })).toBeVisible();

  // The press began on a detail, so it does not choose a film, although the whole photo is there at its end.
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.wheel(0, 3000);
  await expect(dialog.getByRole("button", { name: "Zoom in" })).toBeVisible();
  await page.mouse.up();
  await expect(dialog).toBeVisible();

  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.wheel(0, 3000);
  await expect(dialog.getByRole("button", { name: "Zoom in" })).toBeVisible();
  await comparison(page, 2);
  await page.mouse.wheel(0, -1200);
  await expect(dialog.getByRole("button", { name: "Show the whole photo" })).toBeVisible();
  await dialog.getByRole("button", { name: "Show the whole photo" }).focus();
  await page.keyboard.press("z");
  await comparison(page, 2);
  // The mouse moved while it was down, so this was no press.
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 40, y + height / 2, { steps: 3 });
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await dialog.locator(".picture").nth(1).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Fujifilm Velvia 50" })).toBeVisible();
  expect(watch.problems).toEqual([]);
});

test("pictures can go away while a close-up is on its way", async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 560 });
  const watch = await openApp(page);
  await addLargePhoto(page);
  await page.getByRole("button", { name: "Compare films" }).click();
  const dialog = await comparison(page, 2);
  await dialog.getByRole("button", { name: "Add a film" }).click();
  await dialog.getByRole("button", { name: "Add a film" }).click();
  await comparison(page, 4);
  const picture = dialog.locator(".picture").first();
  const { x, y, width, height } = (await picture.boundingBox())!;
  const zoomOf = () =>
    picture
      .locator("canvas")
      .first()
      .evaluate((canvas) => new DOMMatrix(getComputedStyle(canvas).transform).a);
  await page.mouse.move(x + width / 2, y + height / 2);

  // Very small steps add up, up to the largest zoom.
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -4);
  }

  await expect.poll(zoomOf).toBeGreaterThan(1.03);
  await page.mouse.wheel(0, -4000);

  await expect.poll(zoomOf).toBeGreaterThan(20);
  const largest = await zoomOf();
  await dialog
    .getByRole("button", { name: /^Remove/ })
    .last()
    .click();
  await dialog
    .getByRole("button", { name: /^Remove/ })
    .last()
    .click();
  // Two pictures are larger, so they reach the same size of a pixel earlier.
  await expect.poll(zoomOf).toBeLessThan(largest * 0.95);
  await linesOf(page, 2);

  // The graphics card does not finish until it may. The histogram of the viewer reads smaller pictures.
  await page.evaluate(() => {
    const { prototype } = WebGL2RenderingContext;
    const { clientWaitSync, readPixels } = prototype;
    const state = Object.assign(window, { held: true, reads: 0, broken: false });
    prototype.clientWaitSync = function (...values) {
      return state.held ? this.TIMEOUT_EXPIRED : clientWaitSync.apply(this, values);
    };
    prototype.readPixels = function (...values: unknown[]) {
      const isLarge = (values[2] as number) > 256;
      state.reads += Number(isLarge);

      if (state.broken && isLarge) {
        throw new Error("The graphics card gave up");
      }

      (readPixels as (...all: unknown[]) => void).apply(this, values);
    };
  });
  const reads = () => page.evaluate(() => (window as unknown as { reads: number }).reads);
  const box = (await picture.boundingBox())!;
  expect(box.width).toBeGreaterThan(256);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2);
  await expect.poll(reads).toBe(2);
  // Both pictures wait for this one now.
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.mouse.up();
  await page.evaluate(async () => {
    Object.assign(window, { held: false });
    await new Promise((resolve) => setTimeout(resolve, 500));
  });
  expect(await reads(), "nothing is drawn for a closed window").toBe(2);
  await page.getByRole("button", { name: "Compare films" }).click();
  await comparison(page, 2);
  expect(watch.problems).toEqual([]);

  // A close-up that fails leaves the whole picture alone, and the next one works again.
  await page.evaluate(() => Object.assign(window, { broken: true }));
  await dialog.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(() => watch.problems.length).toBeGreaterThan(1);
  const [whole, closeUp] = [picture.locator("canvas").first(), picture.locator("canvas").last()];
  await expect(whole).toHaveAttribute("aria-busy", "false");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(closeUp).toBeHidden();
  expect(await whole.evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeGreaterThan(256);
  await page.evaluate(() => Object.assign(window, { broken: false }));
  await page.keyboard.press("ArrowRight");
  await expect(closeUp).toBeVisible();
});

test("comparing films shows the crop, and says when a film cannot be loaded", async ({ page }) => {
  await page.route("**/kodak_gold_200.bin", (route) => route.abort());
  await openApp(page);
  const viewer = page.locator(".area canvas");
  const upright = await skyOf(page, viewer);
  await page.getByRole("button", { name: "Result only" }).click();
  await openTab(page, "Crop");
  await page.getByRole("button", { name: "Turn left" }).click();
  await openTab(page, "Film");
  await expect
    .poll(async () => difference(await skyOf(page, viewer, 3 / 4), upright))
    .toBeGreaterThan(20);
  const uncropped = await skyOf(page, viewer, 3 / 4);
  // Only the lower half stays, which is another part of the photo.
  await openTab(page, "Crop");
  const edge = (await page.getByRole("button", { name: "Top edge", exact: true }).boundingBox())!;
  const all = (await page.getByTestId("crop").boundingBox())!;
  const [x, y] = [edge.x + edge.width / 2, edge.y + edge.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + all.height / 2, { steps: 4 });
  await page.mouse.up();
  await openTab(page, "Film");
  await page.getByRole("button", { name: "Compare films" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare films" });
  await expect(dialog.getByRole("alert")).toContainText("This film could not be loaded");
  // Another film takes its place, and the message goes away.
  await choose(page, "Film 2", "Velvia 50");
  await comparison(page, 2);
  const picture = dialog.getByRole("img", { name: "Your photo on Kodak Portra 400" });
  const { width, height } = (await picture.boundingBox())!;
  expect(width / height).toBeCloseTo(3 / 2, 1);
  const cropped = await skyOf(page, picture, width / height);
  expect(difference(cropped, uncropped)).toBeGreaterThan(20);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect
    .poll(async () => difference(await skyOf(page, viewer, width / height), cropped))
    .toBeLessThan(2);
});

test("a film that works again in the comparison also gets into the large picture", async ({
  page,
}) => {
  let isOffline = true;
  await page.route("**/kodak_ektar_100.bin", (route) =>
    isOffline ? route.abort() : route.continue(),
  );
  await openApp(page);
  await page.locator(".film", { hasText: "Ektar 100" }).click();
  await expect(page.getByRole("alert")).toContainText("This film could not be loaded");
  isOffline = false;
  await page.getByRole("button", { name: "Compare films" }).click();
  const dialog = await comparison(page, 2);
  await dialog.getByRole("button", { name: "Keep Kodak Ektar 100" }).click();
  await expect(page.getByRole("img", { name: "desert.jpg on Ektar 100" })).toBeVisible();
  await expect(page.getByRole("alert")).toBeHidden();
});

test("a very narrow crop can be compared, and its messages can be read", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route("**/kodak_gold_200.bin", (route) => route.abort());
  await openApp(page);
  await openTab(page, "Crop");
  const edge = (await page
    .getByRole("button", { name: "Bottom edge", exact: true })
    .boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2, 0, { steps: 4 });
  await page.mouse.up();
  await openTab(page, "Film");
  await page.getByRole("button", { name: "Compare films" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare films" });
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("This film could not be loaded");
  expect((await dialog.locator(".picture").first().boundingBox())!.height).toBeLessThan(30);
  await expect(alert).toBeInViewport({ ratio: 1 });
  // Nothing covers the message, and it covers no controls.
  const { y, height: tall } = (await alert.boundingBox())!;
  const field = (await dialog.getByRole("combobox", { name: "Film 2" }).boundingBox())!;
  expect(y + tall).toBeLessThanOrEqual(field.y);
  await choose(page, "Film 2", "Velvia 50");
  await comparison(page, 2);
});
