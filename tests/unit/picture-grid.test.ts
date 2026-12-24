import { describe, expect, it } from "vitest";
import { pictureGrid } from "../../src/ui/picture-grid";

const LYING = { width: 3, height: 2 };
const STANDING = { width: 3, height: 4 };
const grid = (count: number, width: number, height: number, shape = LYING) =>
  pictureGrid(count, { width, height }, shape, 16, () => 48);

describe("pictures to compare", () => {
  it("get the columns that make them largest", () => {
    expect(grid(2, 1200, 700).columns).toBe(2);
    expect(grid(2, 380, 750).columns).toBe(1);
    expect(grid(3, 1200, 500, STANDING).columns).toBe(3);
    expect(grid(4, 1200, 800).columns).toBe(2);
    expect(grid(4, 1600, 500, STANDING).columns).toBe(4);
  });

  it("leave no more than one empty place", () => {
    expect(grid(4, 1372, 782, { width: 4, height: 3 }).columns).toBe(2);
  });

  it("keep their shape and fit with the controls below them", () => {
    for (const count of [1, 2, 3, 4]) {
      for (const [width, height] of [
        [1200, 700],
        [380, 750],
        [800, 250],
      ] as const) {
        for (const shape of [LYING, STANDING]) {
          const found = grid(count, width, height, shape);
          const rows = Math.ceil(count / found.columns);
          expect(found.columns * found.width + (found.columns - 1) * 16).toBeLessThanOrEqual(width);
          expect(rows * (found.height + 48) + (rows - 1) * 16).toBeLessThanOrEqual(height);
          expect(Math.abs(found.width * shape.height - found.height * shape.width)).toBeLessThan(5);
          expect(found.width).toBeGreaterThan(50);
        }
      }
    }
  });

  it("get columns wide enough for the names of the films, if there is another way", () => {
    const find = (height: number, narrowest: number) =>
      pictureGrid(2, { width: 240, height }, STANDING, 16, () => 104, narrowest);
    expect(find(440, 0).columns).toBe(2);
    expect(find(440, 160).columns).toBe(1);
    expect(find(440, 160).width).toBeGreaterThanOrEqual(80);
    // Here, pictures below each other would be too small.
    expect(find(300, 160)).toEqual(find(300, 0));
    expect(find(300, 160).columns).toBe(2);
  });

  it("are never smaller than nothing", () => {
    expect(grid(2, 0, 0)).toMatchObject({ width: 0, height: 0 });
  });
});
