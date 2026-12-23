import type { Mat3 } from "./types";

/**
 * Which part of a photo is used, and how it is turned. It belongs to one photo and is not part of the look. The part
 * is measured on the photo as it stands after everything else: first quarter turns, then the mirror, then the angle.
 */
export interface Crop {
  /** Quarter turns, clockwise. */
  turns: number;
  /** Mirrored from left to right. */
  flip: boolean;
  /** Degrees, clockwise. The photo is enlarged just enough to leave no empty corners. */
  angle: number;
  /** The part that is kept, from 0 to 1. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export const WHOLE: Readonly<Crop> = {
  turns: 0,
  flip: false,
  angle: 0,
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

/** The turned photo without its crop, for choosing another one. */
export const uncropped = (crop: Crop): Crop => ({ ...crop, x: 0, y: 0, width: 1, height: 1 });

export const MAX_ANGLE = 45;
/** Smallest side of a crop, from 0 to 1. */
export const MIN_CROP = 0.05;

interface Size {
  width: number;
  height: number;
}

/** How much the photo is enlarged so that a turn by `angle` leaves no empty corners. */
function enlargement(angle: number, { width, height }: Size): number {
  const radians = (Math.abs(angle) * Math.PI) / 180;
  const longer = Math.max(width / height, height / width);

  return Math.cos(radians) + longer * Math.sin(radians);
}

/** Size of the photo after its quarter turns. */
export const turnedSize = ({ turns }: Crop, { width, height }: Size): Size =>
  turns % 2 ? { width: height, height: width } : { width, height };

export interface Framing extends Size {
  /** From a place in the picture to a place in the photo, both from 0 to 1. */
  toPhoto: Mat3;
  /** Long side of the picture as a share of the long side of the photo: a crop uses less of the film. */
  reach: number;
}

/** The picture that a crop makes, in pixels of the photo. */
export function framing(crop: Crop, photo: Size): Framing {
  const turned = turnedSize(crop, photo);
  const scale = enlargement(crop.angle, photo);
  const box = { width: turned.width / scale, height: turned.height / scale };
  const radians = (crop.angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];

  /** Follows one point through all steps, from the last one back to the first. */
  const place = (px: number, py: number): [number, number] => {
    const x = (crop.x + crop.width * px - 0.5) * box.width;
    const y = (crop.y + crop.height * py - 0.5) * box.height;
    let u = (x * cos + y * sin) / turned.width + 0.5;
    let v = (y * cos - x * sin) / turned.height + 0.5;

    if (crop.flip) {
      u = 1 - u;
    }

    for (let i = 0; i < crop.turns; i++) {
      [u, v] = [v, 1 - u];
    }

    return [u, v];
  };

  const [x0, y0] = place(0, 0);
  const [x1, y1] = place(1, 0);
  const [x2, y2] = place(0, 1);
  const width = Math.max(1, Math.round(crop.width * box.width));
  const height = Math.max(1, Math.round(crop.height * box.height));

  return {
    width,
    height,
    toPhoto: [x1 - x0, x2 - x0, x0, y1 - y0, y2 - y0, y0, 0, 0, 1],
    reach: Math.max(width, height) / Math.max(photo.width, photo.height),
  };
}

/** The smallest upright rectangle of the photo that holds a rectangle of the picture. All values from 0 to 1. */
export function photoArea(
  { toPhoto: m }: Framing,
  { x, y, width, height }: { x: number; y: number } & Size,
): { x: number; y: number } & Size {
  const corners = [
    [x, y],
    [x + width, y],
    [x, y + height],
    [x + width, y + height],
  ] as const;
  const across = corners.map(([px, py]) => m[0] * px + m[1] * py + m[2]);
  const down = corners.map(([px, py]) => m[3] * px + m[4] * py + m[5]);
  const [left, top] = [Math.max(0, Math.min(...across)), Math.max(0, Math.min(...down))];

  return {
    x: left,
    y: top,
    width: Math.min(1, Math.max(...across)) - left,
    height: Math.min(1, Math.max(...down)) - top,
  };
}

/** The longest side a photo needs for a picture with a long side of `longSide`, whatever shape the photo has. */
export function sourceLimit(crop: Crop, longSide: number): number {
  const isWhole = crop.width === 1 && crop.height === 1 && crop.angle === 0;

  // No camera makes photos that are longer than this. For one that is, a small export gets a little softer.
  return isWhole
    ? longSide
    : (longSide * enlargement(crop.angle, { width: 4, height: 1 })) /
        Math.min(crop.width, crop.height);
}

/** Turns the picture as it is seen by a quarter, clockwise. The crop keeps the same part of the photo. */
export function turned(crop: Crop): Crop {
  return {
    ...crop,
    // Seen in a mirror, a turn goes the other way.
    turns: (crop.turns + (crop.flip ? 3 : 1)) % 4,
    x: 1 - crop.y - crop.height,
    y: crop.x,
    width: crop.height,
    height: crop.width,
  };
}

export function mirrored(crop: Crop): Crop {
  return { ...crop, flip: !crop.flip, angle: -crop.angle || 0, x: 1 - crop.x - crop.width };
}

/** The largest crop with this shape around the middle of the one before. `ratio` is width by height, in pixels. */
export function withRatio(crop: Crop, ratio: number, photo: Size): Crop {
  const box = turnedSize(crop, photo);
  // The shape in shares of the box, where one step to the right can be longer than one down.
  const shape = (ratio * box.height) / box.width;
  const width = Math.min(1, shape);
  const height = width / shape;
  const middle = { x: crop.x + crop.width / 2, y: crop.y + crop.height / 2 };

  return {
    ...crop,
    width,
    height,
    x: Math.min(1 - width, Math.max(0, middle.x - width / 2)),
    y: Math.min(1 - height, Math.max(0, middle.y - height / 2)),
  };
}

/** Which sides of the crop move: -1 is left or top, 1 is right or bottom, 0 stays. */
export type Grip = [horizontal: -1 | 0 | 1, vertical: -1 | 0 | 1];

/**
 * Moves an edge or a corner of the crop to a place, or as close to it as the photo allows. With a `shape`, width by
 * height in shares of the photo, the crop keeps that shape.
 */
export function resized(
  crop: Crop,
  [horizontal, vertical]: Grip,
  to: { x: number; y: number },
  shape?: number,
): Crop {
  // The corner that stays where it is, and how much room there is from there.
  const fixedX = horizontal < 0 ? crop.x + crop.width : crop.x;
  const fixedY = vertical < 0 ? crop.y + crop.height : crop.y;
  const roomX = horizontal < 0 ? fixedX : 1 - fixedX;
  const roomY = vertical < 0 ? fixedY : 1 - fixedY;
  const limit = (value: number, room: number) => Math.min(room, Math.max(MIN_CROP, value));
  let width = horizontal ? limit((to.x - fixedX) * horizontal, roomX) : crop.width;
  let height = vertical ? limit((to.y - fixedY) * vertical, roomY) : crop.height;

  if (shape) {
    // Follows the side that was pulled further, then shrinks until both fit.
    width = horizontal && (!vertical || width / shape > height) ? width : height * shape;
    width = Math.min(roomX, roomY * shape, Math.max(width, MIN_CROP, MIN_CROP * shape));
    height = width / shape;
  }

  return {
    ...crop,
    x: horizontal < 0 ? fixedX - width : fixedX,
    y: vertical < 0 ? fixedY - height : fixedY,
    width,
    height,
  };
}

export function moved(crop: Crop, x: number, y: number): Crop {
  return {
    ...crop,
    x: Math.min(1 - crop.width, Math.max(0, x)),
    y: Math.min(1 - crop.height, Math.max(0, y)),
  };
}
