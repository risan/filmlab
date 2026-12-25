import type { Place } from "../engine/engine";

/** The whole picture. */
export const FIT: Place = { zoom: 1, x: 0.5, y: 0.5 };

/** A point on screen, from 0 to 1 across the picture. */
interface Point {
  x: number;
  y: number;
}

const MIDDLE: Point = { x: 0.5, y: 0.5 };

/** Never past the edge of the picture. */
function inside({ zoom, x, y }: Place): Place {
  if (zoom <= 1) {
    return FIT;
  }

  const half = 0.5 / zoom;
  const clamp = (value: number) => Math.min(1 - half, Math.max(half, value));

  return { zoom, x: clamp(x), y: clamp(y) };
}

/** Changes the zoom. What was at one point on screen is at the other one afterwards, as under two fingers that move. */
export function zoomedAt(place: Place, zoom: number, from = MIDDLE, to = from): Place {
  // Nobody can end at exactly the whole picture by hand.
  if (zoom < place.zoom && zoom < 1.02) {
    return FIT;
  }

  return inside({
    zoom,
    x: place.x + (from.x - 0.5) / place.zoom - (to.x - 0.5) / zoom,
    y: place.y + (from.y - 0.5) / place.zoom - (to.y - 0.5) / zoom,
  });
}

/** Moves the picture along with a finger. The way is a share of the size on screen. */
export const moved = (place: Place, right: number, down: number): Place =>
  zoomedAt(place, place.zoom, MIDDLE, { x: 0.5 + right, y: 0.5 + down });

/** Puts a drawing of one place where it belongs while another one is wanted. */
export function transformTo(drawn: Place, wanted: Place): string {
  const [x, y] = [drawn.x - wanted.x, drawn.y - wanted.y].map((way) => way * wanted.zoom * 100);

  return `translate(${x}%, ${y}%) scale(${wanted.zoom / drawn.zoom})`;
}
