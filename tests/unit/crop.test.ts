import { describe, expect, it } from "vitest";
import {
  framing,
  MIN_CROP,
  mirrored,
  moved,
  photoArea,
  resized,
  sourceLimit,
  turned,
  turnedSize,
  WHOLE,
  withRatio,
  withSize,
  type Crop,
} from "../../src/engine/crop";

const PHOTO = { width: 4000, height: 3000 };
const crop = (change: Partial<Crop>): Crop => ({ ...WHOLE, ...change });
/** Where a place in the picture comes from in the photo. */
const from = (value: Crop, x: number, y: number) => {
  const [a, b, c, d, e, f] = framing(value, PHOTO).toPhoto;

  return [a * x + b * y + c, d * x + e * y + f] as const;
};
const expectPlace = (actual: readonly number[], x: number, y: number) => {
  expect(actual[0]).toBeCloseTo(x, 6);
  expect(actual[1]).toBeCloseTo(y, 6);
};
const part = crop({ x: 0.1, y: 0.2, width: 0.5, height: 0.3 });

describe("the picture that a crop makes", () => {
  it("is the photo itself without a crop", () => {
    expect(framing(WHOLE, PHOTO)).toMatchObject({ ...PHOTO, reach: 1 });
    expectPlace(from(WHOLE, 0.25, 0.75), 0.25, 0.75);
  });

  it("is a part of it, turned clockwise or mirrored", () => {
    expect(framing(part, PHOTO)).toMatchObject({ width: 2000, height: 900, reach: 0.5 });
    expectPlace(from(part, 0, 0), 0.1, 0.2);
    expectPlace(from(part, 1, 1), 0.6, 0.5);
    // After one turn to the right, the top left corner is what was at the bottom left.
    expect(framing(crop({ turns: 1 }), PHOTO)).toMatchObject({ width: 3000, height: 4000 });
    expectPlace(from(crop({ turns: 1 }), 0, 0), 0, 1);
    expectPlace(from(crop({ turns: 1 }), 1, 0), 0, 0);
    expectPlace(from(crop({ flip: true }), 0, 0), 1, 0);
  });

  it("never has empty corners when it is straightened", () => {
    for (const angle of [-45, -10, 0.1, 3, 30, 45]) {
      for (const turns of [0, 1]) {
        const value = crop({ angle, turns });
        const places = [0, 1].flatMap((x) => [0, 1].flatMap((y) => from(value, x, y)));
        expect(Math.min(...places), `${angle}`).toBeGreaterThanOrEqual(-1e-6);
        expect(Math.max(...places), `${angle}`).toBeLessThanOrEqual(1 + 1e-6);
        const { width, height } = framing(value, PHOTO);
        const shape = turnedSize(value, PHOTO);
        expect(width / height).toBeCloseTo(shape.width / shape.height, 2);
      }
    }

    // Clockwise: the top of the picture then comes from further left in the photo.
    const tilted = crop({ angle: 10 });
    expect(from(tilted, 0.5, 0)[0]).toBeLessThan(from(tilted, 0.5, 1)[0]);
  });

  it("finds the part of the photo that a tile needs", () => {
    const area = photoArea(framing(crop({ turns: 1 }), PHOTO), {
      x: 0,
      y: 0,
      width: 0.5,
      height: 0.25,
    });
    expect(area.x).toBeCloseTo(0);
    expect(area.y).toBeCloseTo(0.5);
    expect(area.width).toBeCloseTo(0.25);
    expect(area.height).toBeCloseTo(0.5);
  });

  it("asks for enough pixels of the photo, for any shape and angle", () => {
    expect(sourceLimit(WHOLE, 1080, PHOTO)).toBe(1080);
    // Only the height is cut, and the width decides.
    expect(sourceLimit(crop({ height: 0.1 }), 1080, PHOTO)).toBe(1080);

    for (const value of [part, crop({ angle: 20 }), crop({ ...part, angle: -45, turns: 3 })]) {
      for (const photo of [PHOTO, { width: 3000, height: 4000 }, { width: 9000, height: 3000 }]) {
        const { width, height } = framing(value, photo);
        const share = Math.max(width, height) / Math.max(photo.width, photo.height);
        expect(sourceLimit(value, 1080, photo) * share).toBeCloseTo(1080, 6);
      }
    }
  });
});

describe("changing a crop", () => {
  it("turns and mirrors what is seen, with the same part of the photo", () => {
    for (const value of [part, crop({ ...part, flip: true }), crop({ ...part, turns: 1 })]) {
      const right = turned(value);
      // What was at the top left is at the top right now.
      expectPlace(from(right, 1, 0), ...from(value, 0, 0));
      expectPlace(from(right, 0, 0), ...from(value, 0, 1));
      expectPlace(from(mirrored(value), 0, 0), ...from(value, 1, 0));
      const back = turned(turned(turned(right)));
      expect(back.turns).toBe(value.turns);
      expect(back.x).toBeCloseTo(value.x);
    }

    const tilted = crop({ ...part, angle: 7 });
    expectPlace(from(turned(tilted), 1, 0), ...from(tilted, 0, 0));
    expectPlace(from(mirrored(tilted), 0, 0), ...from(tilted, 1, 0));
  });

  it("takes a shape and stays inside", () => {
    for (const ratio of [1, 16 / 9, 9 / 16]) {
      for (const value of [WHOLE, part, crop({ ...part, turns: 1 })]) {
        const next = withRatio(value, ratio, PHOTO);
        const { width, height } = framing(next, PHOTO);
        expect(width / height).toBeCloseTo(ratio, 2);
        expect(next.x).toBeGreaterThanOrEqual(0);
        expect(next.x + next.width).toBeLessThanOrEqual(1 + 1e-9);
        expect(next.y + next.height).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });

  it("follows a grip, but not out of the photo or through the other side", () => {
    const larger = resized(part, [1, 1], { x: 0.8, y: 0.9 });
    expect(larger).toMatchObject({ x: 0.1, y: 0.2 });
    expect(larger.width).toBeCloseTo(0.7);
    expect(larger.height).toBeCloseTo(0.7);
    const left = resized(part, [-1, 0], { x: 0.3, y: 0 });
    expect(left.x).toBeCloseTo(0.3);
    expect(left.x + left.width).toBeCloseTo(0.6);
    expect(left).toMatchObject({ y: part.y, height: part.height });
    expect(resized(part, [1, 1], { x: 3, y: 3 })).toMatchObject({ width: 0.9, height: 0.8 });
    expect(resized(part, [1, 1], { x: -3, y: -3 })).toMatchObject({
      width: MIN_CROP,
      height: MIN_CROP,
    });
    expect(moved(part, 5, -5)).toMatchObject({ x: 0.5, y: 0, width: 0.5, height: 0.3 });
  });

  it("changes size with a single key at every corner, also with a chosen shape", () => {
    const start = crop({ x: 0.3, y: 0.3, width: 0.3, height: 0.4 });
    const shape = PHOTO.height / PHOTO.width;

    for (const x of [-1, 1] as const) {
      for (const y of [-1, 1] as const) {
        const corner = {
          x: start.x + (x > 0 ? start.width : 0),
          y: start.y + (y > 0 ? start.height : 0),
        };
        const width = (dx: number, dy: number) =>
          resized(start, [x, y], { x: corner.x + dx * x, y: corner.y + dy * y }, shape).width;
        expect(width(0.01, 0)).toBeGreaterThan(start.width);
        expect(width(0, 0.01)).toBeGreaterThan(start.width);
        expect(width(-0.01, 0)).toBeLessThan(start.width);
        expect(width(0, -0.01)).toBeLessThan(start.width);
      }
    }
  });

  it("keeps a chosen shape at every grip", () => {
    const start = withRatio(part, 1, PHOTO);
    const shape = PHOTO.height / PHOTO.width;

    for (const grip of [
      [1, 1],
      [-1, -1],
      [1, 0],
      [0, -1],
      [-1, 1],
    ] as const) {
      for (const [x, y] of [
        [0.9, 0.9],
        [0.4, 0.3],
        [-2, 3],
        [3, -2],
      ] as const) {
        const next = resized(start, [...grip], { x, y }, shape);
        expect(next.width / next.height).toBeCloseTo(shape, 6);
        expect(next.x).toBeGreaterThanOrEqual(-1e-9);
        expect(next.y).toBeGreaterThanOrEqual(-1e-9);
        expect(next.x + next.width).toBeLessThanOrEqual(1 + 1e-9);
        expect(next.y + next.height).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });
});

describe("a crop that stays upright while the photo turns", () => {
  const turn = (crop: Crop, times: number): Crop => {
    let next = crop;

    for (let i = 0; i < times; i++) {
      next = turned(next);
    }

    return withSize(next, crop, PHOTO);
  };
  const size = (crop: Crop) => {
    const { width, height } = framing(crop, PHOTO);

    return [width, height];
  };
  // 9 by 16 in pixels, as shares of the photo.
  const shape = ((9 / 16) * PHOTO.height) / PHOTO.width;
  const story = resized(withRatio(WHOLE, 9 / 16, PHOTO), [1, 1], { x: 0.5, y: 0.5 }, shape);
  // A bit away from the middle.
  const small = moved(story, 0.45, 0.3);

  it("keeps its size and its place in the photo", () => {
    const right = turn(small, 1);
    expect(size(right)).toEqual(size(small));
    const middle = (crop: Crop) => {
      const { toPhoto: m } = framing(crop, PHOTO);

      return [m[0] / 2 + m[1] / 2 + m[2], m[3] / 2 + m[4] / 2 + m[5]];
    };
    middle(right).forEach((value, i) => expect(value).toBeCloseTo(middle(small)[i]!, 6));

    for (const [key, value] of Object.entries(turn(right, 3))) {
      expect(value, key).toBeCloseTo(small[key as keyof Crop] as number, 6);
    }
  });

  it("only gets smaller when it does not fit, and never leaves the photo", () => {
    const header = withRatio(WHOLE, 3, PHOTO);

    for (const start of [header, moved(story, 0, 0), moved(story, 1, 1)]) {
      let crop = start;

      for (let i = 0; i < 4; i++) {
        crop = turn(crop, 1);
        expect(crop.x).toBeGreaterThanOrEqual(0);
        expect(crop.y).toBeGreaterThanOrEqual(0);
        expect(crop.x + crop.width).toBeLessThanOrEqual(1 + 1e-9);
        expect(crop.y + crop.height).toBeLessThanOrEqual(1 + 1e-9);
        const [width, height] = size(crop) as [number, number];
        const [first, second] = size(start) as [number, number];
        expect(width / height / (first / second)).toBeCloseTo(1, 1);
      }
    }

    // As wide as the photo now is, and no smaller than that. The other one fits and only moves to the edge.
    expect(size(turn(header, 1))).toEqual([3000, 1000]);
    const edge = turn(moved(story, 0, 0), 1);
    expect(size(edge)).toEqual(size(story));
    expect(edge.y).toBe(0);
  });

  it("does not grow when a grip is pushed inwards below the smallest size", () => {
    const tall = { width: 3000, height: 4000 };
    const least = {
      ...WHOLE,
      x: 0.4,
      y: 0.4,
      width: MIN_CROP,
      height: (MIN_CROP * 3000 * 16) / 9 / 4000,
    };
    const now = withSize(turned(least), least, tall);
    expect(now.width).toBeLessThan(MIN_CROP);
    const ratio = now.width / now.height;

    for (const wanted of [ratio, undefined]) {
      const pushed = resized(now, [1, 0], { x: now.x + now.width - 0.01, y: 0 }, wanted);
      expect(pushed.width).toBeCloseTo(now.width, 6);
      const pulled = resized(now, [1, 0], { x: now.x + 0.2, y: 0 }, wanted);
      expect(pulled.width).toBeCloseTo(0.2, 6);
    }
  });
});
