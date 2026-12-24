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
    expect(dayTaken(info([[0x9003, "    :  :     :  :  "]]))).toBeUndefined();
    expect(dayTaken(info([[0x9003, "2026:13:01 00:00:00"]]))).toBeUndefined();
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
