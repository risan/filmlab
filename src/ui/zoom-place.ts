import type { Place } from "../engine/engine";

/** The whole picture. */
export const FIT: Place = { zoom: 1, x: 0.5, y: 0.5 };

/** Never past the edge of the picture. */
function inside({ zoom, x, y }: Place): Place {
  if (zoom <= 1.02) {
    return FIT;
  }

  const half = 0.5 / zoom;
  const clamp = (value: number) => Math.min(1 - half, Math.max(half, value));

  return { zoom, x: clamp(x), y: clamp(y) };
}

/** Moves the picture along with a finger. The way is a share of the size on screen. */
export const moved = ({ zoom, x, y }: Place, right: number, down: number): Place =>
  inside({ zoom, x: x - right / zoom, y: y - down / zoom });

/** Changes the zoom around a point on screen, from 0 to 1, which stays where it is. */
export const zoomedAt = (place: Place, zoom: number, px = 0.5, py = 0.5): Place =>
  inside({
    zoom,
    x: place.x + (px - 0.5) * (1 / place.zoom - 1 / zoom),
    y: place.y + (py - 0.5) * (1 / place.zoom - 1 / zoom),
  });

/** Puts a drawing of one place where it belongs while another one is wanted. */
export function transformTo(drawn: Place, wanted: Place): string {
  const [x, y] = [drawn.x - wanted.x, drawn.y - wanted.y].map((way) => way * wanted.zoom * 100);

  return `translate(${x}%, ${y}%) scale(${wanted.zoom / drawn.zoom})`;
}
