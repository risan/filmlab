import { describe, expect, it } from "vitest";
import { FIT, moved, transformTo, zoomedAt } from "../../src/ui/zoom-place";

type Place = typeof FIT;
/** Where a point of the picture is on screen. */
const onScreen = ({ zoom, x, y }: Place, [px, py]: number[]) => [
  (px! - x) * zoom + 0.5,
  (py! - y) * zoom + 0.5,
];

describe("an enlarged place of a picture", () => {
  it("keeps the point under the pointer where it is", () => {
    const place = zoomedAt(FIT, 3, 0.3, 0.6);
    expect(onScreen(place, [0.3, 0.6])[0]).toBeCloseTo(0.3);
    expect(onScreen(place, [0.3, 0.6])[1]).toBeCloseTo(0.6);
    const closer = zoomedAt(place, 6, 0.5, 0.5);
    expect([closer.x, closer.y]).toEqual([place.x, place.y]);
  });

  it("follows a finger, but never shows what is past the edge", () => {
    const place = moved(zoomedAt(FIT, 4), 0.2, -0.1);
    expect(place.x).toBeCloseTo(0.45);
    expect(place.y).toBeCloseTo(0.525);
    expect(moved(place, 9, -9)).toEqual({ zoom: 4, x: 0.125, y: 0.875 });
    expect(moved(FIT, 0.3, 0.3)).toEqual(FIT);
  });

  it("is the whole picture again after zooming out", () => {
    expect(zoomedAt({ zoom: 5, x: 0.1, y: 0.9 }, 0.5)).toEqual(FIT);
  });

  it("shows an older drawing where it belongs", () => {
    const [drawn, wanted] = [
      { zoom: 2, x: 0.4, y: 0.5 },
      { zoom: 3, x: 0.5, y: 0.45 },
    ];
    const [, x, y, scale] = /translate\((.+)%, (.+)%\) scale\((.+)\)/
      .exec(transformTo(drawn, wanted))!
      .map(Number);
    const point = [0.42, 0.47];
    const before = onScreen(drawn, point);
    const after = onScreen(wanted, point);
    expect((before[0]! - 0.5) * scale! + 0.5 + x! / 100).toBeCloseTo(after[0]!);
    expect((before[1]! - 0.5) * scale! + 0.5 + y! / 100).toBeCloseTo(after[1]!);
  });
});
