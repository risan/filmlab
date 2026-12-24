import { describe, expect, it } from "vitest";
import { FORMATS } from "../../src/engine/settings";
import { makeFrame, stampText, type FrameChoice } from "../../src/frame";
import { dayTaken, type CameraInfo } from "../../src/io/exif";
import { TiffWriter } from "../../src/io/tiff";

const choice: FrameChoice = {
  border: "film",
  film: "Kodak Portra 400",
  mono: false,
  format: "35mm",
  number: 1,
};

describe("borders", () => {
  it("are not there when nobody wants anything", () => {
    expect(makeFrame({ ...choice, border: "none" })).toBeUndefined();
    const frame = makeFrame({ ...choice, border: "none", date: "2026-12-24" })!;
    expect(frame.margins(3000, 2000)).toEqual({ x: 0, y: 0 });
  });

  it("make 24 mm of picture a strip of 35 mm, along its long side", () => {
    const { margins } = makeFrame(choice)!;
    expect(margins(3600, 2400)).toEqual({ x: 100, y: 550 });
    expect(margins(2400, 3600)).toEqual({ x: 550, y: 100 });
    expect(margins(2400, 2400)).toEqual({ x: 100, y: 550 });
    // A square that lost a pixel to rounding.
    expect(margins(2399, 2400)).toEqual({ x: 99, y: 549 });
  });

  /** What a frame draws, as the names and arguments of all calls. */
  function drawn(wanted: FrameChoice, width: number, height: number): [string, ...unknown[]][] {
    const calls: [string, ...unknown[]][] = [];
    const context = new Proxy({} as OffscreenCanvasRenderingContext2D, {
      get:
        (_, name) =>
        (...values: unknown[]) =>
          calls.push([String(name), ...values]),
      set: () => true,
    });
    makeFrame(wanted)!.draw(context, width, height);

    return calls;
  }

  it("keep all holes and letters outside of the picture, whatever its shape", () => {
    for (const [width, height] of [
      [3600, 2400],
      [3200, 2400],
      [3000, 2400],
      [2400, 2400],
      [2400, 3000],
      [2400, 3600],
    ] as const) {
      const short = 2400 + 2 * 550;
      const calls = drawn(choice, width, height);
      const holes = calls.filter(([name]) => name === "roundRect") as [string, ...number[]][];
      const tops = new Set(holes.map(([, , y, , tall]) => [y!, y! + tall!].join()));
      expect(tops.size, `${width} x ${height}`).toBe(2);

      for (const [, , y, , tall] of holes) {
        const isOutside = y! + tall! <= 550 || (y! >= short - 550 && y! + tall! <= short);
        expect(isOutside, `${width} x ${height} at ${y}`).toBe(true);
      }

      const letters = calls.filter(([name]) => name === "fillText");
      expect(letters.map(([, text]) => text)).toEqual([
        "KODAK PORTRA 400",
        "1 ▸",
        "FILM LAB",
        "1A",
      ]);
      expect(letters.map(([, , , y]) => y)).toEqual([105, short - 105, short - 105, short - 105]);
      expect(calls.some(([name]) => name === "rotate")).toBe(height > width);
    }
  });

  it("name the film and the photo that they are for", () => {
    const calls = drawn({ ...choice, film: "Ilford HP5 Plus", number: 24 }, 3600, 2400);
    const letters = calls.filter(([name]) => name === "fillText").map(([, text]) => text);
    expect(letters).toEqual(["ILFORD HP5 PLUS", "24 ▸", "FILM LAB", "24A"]);
  });

  it("have the bars of the wanted digits, in the lower right corner", () => {
    const date = (day: string) =>
      drawn({ ...choice, border: "none", date: day }, 3600, 2400).filter(
        ([name]) => name === "lineTo",
      ) as [string, number, number][];
    // The mark, and the bars of 2, 6, 1, 2, 2 and 4.
    expect(date("2026-12-24")).toHaveLength(1 + 5 + 6 + 2 + 5 + 5 + 4);
    expect(date("2018-07-03")).toHaveLength(1 + 2 + 7 + 3 + 5);

    for (const [, x, y] of date("2026-12-24")) {
      expect(x).toBeGreaterThan(2400);
      expect(x).toBeLessThan(3500);
      expect(y).toBeGreaterThan(2000);
      expect(y).toBeLessThan(2300);
    }
  });

  it("are the same on all sides without holes", () => {
    for (const format of Object.keys(FORMATS).filter(
      (name) => name !== "35mm" && name !== "half",
    )) {
      expect(makeFrame({ ...choice, format })!.margins(3600, 2400), format).toEqual({
        x: 200,
        y: 200,
      });
    }

    expect(makeFrame({ ...choice, border: "white" })!.margins(3600, 2400)).toEqual({
      x: 125,
      y: 125,
    });
  });
});

describe("the date", () => {
  it("is written as cameras did it", () => {
    expect(stampText("2026-12-24")).toBe("'26 12 24");
    expect(stampText("2005-01-09")).toBe("'05  1  9");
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
