import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeFrame, stampText, type FrameChoice } from "../../src/frame";
import { dayTaken, readExif, type CameraInfo } from "../../src/io/exif";
import { TiffWriter } from "../../src/io/tiff";

const choice: FrameChoice = { border: "none", look: "digits", order: "ymd", mono: false };
const day = "2026-12-24";

describe("borders", () => {
  it("are not there when nobody wants anything", () => {
    expect(makeFrame(choice)).toBeUndefined();
    expect(makeFrame({ ...choice, border: "white", onlyDate: true })).toBeUndefined();
    const { margins } = makeFrame({ ...choice, date: day })!;
    expect(margins(3000, 2000)).toEqual({ x: 0, top: 0, bottom: 0 });
  });

  it("depend on the short side, and are thicker at the bottom of a Polaroid", () => {
    const { margins } = makeFrame({ ...choice, border: "wide" })!;
    expect(margins(3600, 2400)).toEqual({ x: 225, top: 225, bottom: 225 });
    expect(margins(2400, 3600)).toEqual({ x: 225, top: 225, bottom: 225 });
    const instant = makeFrame({ ...choice, border: "instant" })!.margins(2400, 2400);
    // 88 x 107 mm, a little higher than wide.
    expect((2400 + 2 * instant.x) / (2400 + instant.top + instant.bottom)).toBeCloseTo(0.8, 1);
    expect(instant.bottom).toBeGreaterThan(4 * instant.top);
    // 54 x 86 mm around 46 x 62 mm.
    const instax = makeFrame({ ...choice, border: "instax" })!.margins(2300, 3100);
    expect((2300 + 2 * instax.x) / 50).toBeCloseTo(54, 0);
    expect((3100 + instax.top + instax.bottom) / 50).toBeCloseTo(86, 0);
    expect(instax.bottom / instax.top).toBeCloseTo(17 / 7, 1);
  });

  /** What a frame draws, as the names and arguments of all calls. */
  function drawn(wanted: Partial<FrameChoice>, width: number, height: number) {
    const calls: [string, ...unknown[]][] = [];
    const context = new Proxy({} as OffscreenCanvasRenderingContext2D, {
      get:
        (_, name) =>
        (...values: unknown[]) =>
          calls.push([String(name), ...values]),
      set: () => true,
    });
    makeFrame({ ...choice, ...wanted })!.draw(context, width, height);

    return calls;
  }

  const lines = (wanted: Partial<FrameChoice>) =>
    drawn(wanted, 3600, 2400).filter(([name]) => name === "lineTo") as [string, number, number][];

  it("have the bars or points of the wanted digits, in the lower right corner", () => {
    // The mark, and the bars of 2, 6, 1, 2, 2 and 4.
    expect(lines({ date: day })).toHaveLength(1 + 5 + 6 + 2 + 5 + 5 + 4);
    expect(lines({ date: "2018-07-03" })).toHaveLength(1 + 2 + 7 + 3 + 5);
    // The points of 1, 8, 7 and 3.
    expect(lines({ date: "2018-07-03", look: "dots" })).toHaveLength(2 + 10 + 17 + 11 + 14);

    for (const look of ["digits", "dots"] as const) {
      for (const [, x, y] of lines({ date: day, look })) {
        expect(x).toBeGreaterThan(2700);
        expect(x).toBeLessThan(3320);
        expect(y).toBeGreaterThan(2100);
        expect(y).toBeLessThan(2300);
      }
    }
  });

  it("carry the date below the photo when it is wanted there", () => {
    const wanted = { border: "white", date: day, look: "border", onlyDate: true } as const;
    const calls = drawn(wanted, 3600, 2400);
    expect(calls.filter(([name]) => name === "fillText")).toEqual([
      ["fillText", "DEC 2026", 3600, 2400 + 75 / 2],
    ]);
    // The paper is not painted again.
    expect(calls.some(([name]) => name === "rect")).toBe(false);
    expect(drawn({ ...wanted, onlyDate: false }, 3600, 2400).some(([n]) => n === "rect")).toBe(
      true,
    );
  });
});

describe("the date", () => {
  it("is written as cameras did it", () => {
    const text = (...wanted: Parameters<typeof stampText>) =>
      stampText(...wanted).replaceAll("\u2009", "|");
    expect(text("2026-12-24", "ymd")).toBe("'26|12|24");
    expect(text("2005-01-09", "ymd")).toBe("'05| 1| 9");
    expect(text("2005-01-09", "mdy")).toBe(" 1| 9|'05");
    expect(text("2005-01-19", "dmy")).toBe("19| 1|'05");
  });

  it("is in all sample photos", () => {
    const days = ["desert", "night", "flowers"].map((name) =>
      dayTaken(readExif(new Uint8Array(readFileSync(`public/samples/${name}.jpg`)).buffer)!),
    );
    expect(days).toEqual(["2020-03-13", "2023-08-19", "2013-07-05"]);
  });

  const info = (dates: [tag: number, text: string][]): CameraInfo => ({
    little: true,
    image: [],
    photo: dates.map(([tag, text]) => {
      const data = new TextEncoder().encode(`${text}\0`);

      return { tag, type: 2, count: data.length, data };
    }),
    place: [],
  });

  it("is the day when the photo was taken, not when the file was changed", () => {
    const changed: [number, string] = [0x0132, "2026:05:06 10:00:00"];
    expect(dayTaken(info([changed, [0x9003, "2024:02:29 23:59:59"]]))).toBe("2024-02-29");
    expect(dayTaken(info([changed, [0x9003, "0000:00:00 00:00:00"]]))).toBe("2026-05-06");
    expect(dayTaken(info([changed, [0x9003, "1970:01:01 00:00:00"]]))).toBe("1970-01-01");
    expect(dayTaken(info([[0x9003, "    :  :     :  :  "]]))).toBeUndefined();
    expect(dayTaken(info([[0x9003, "2026:13:01 00:00:00"]]))).toBeUndefined();

    for (const missing of ["2026:02:29", "2026:02:31", "2026:04:31", "2026:11:31"]) {
      expect(dayTaken(info([[0x9003, `${missing} 00:00:00`]])), missing).toBeUndefined();
      expect(dayTaken(info([[0x9003, `${missing} 00:00:00`], changed])), missing).toBe(
        "2026-05-06",
      );
    }

    expect(dayTaken(info([]))).toBeUndefined();
  });
});

it("a drawing on a TIFF covers it, mixes with it, or leaves it as it was", async () => {
  const writer = new TiffWriter(3, 2);
  writer.write(new Float32Array(Array.from({ length: 6 }, () => [0.2, 0.2, 0.2, 1]).flat()), {
    x: 0,
    y: 0,
    width: 3,
    height: 2,
  });
  const data = new Uint8ClampedArray([255, 0, 0, 255, 255, 255, 255, 51, 9, 9, 9, 0]);
  writer.cover({ data } as unknown as ImageData, 1);
  const file = await writer.finish().arrayBuffer();
  const values = [...new Uint16Array(file.slice(file.byteLength - 36))];
  expect(values.slice(0, 9)).toEqual(Array.from({ length: 9 }, () => 13107));
  expect(values.slice(9)).toEqual([65535, 0, 0, 23593, 23593, 23593, 13107, 13107, 13107]);
});
