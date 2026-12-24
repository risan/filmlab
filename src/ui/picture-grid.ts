export interface Size {
  width: number;
  height: number;
}

export interface PictureGrid extends Size {
  columns: number;
}

/** Nothing can be compared on a picture that is less wide. */
const LEAST_PICTURE = 80;

/**
 * Places pictures of one shape so that they get as large as possible in an area. `below` says how much height the
 * controls below a picture need, when it has that width for itself. Columns are at least `narrowest` wide, if there is
 * any other way.
 */
export function pictureGrid(
  count: number,
  area: Size,
  shape: Size,
  gap: number,
  below: (width: number) => number,
  narrowest = 0,
): PictureGrid {
  let best: PictureGrid = { columns: 1, width: 0, height: 0 };

  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);

    // One picture alone in the last row, next to two empty places, looks like a mistake.
    if (rows * columns - count > 1) {
      continue;
    }

    const roomX = (area.width - gap * (columns - 1)) / columns;

    if (roomX < narrowest && best.width >= LEAST_PICTURE) {
      continue;
    }

    const roomY = (area.height - gap * (rows - 1)) / rows - below(roomX);
    const scale = Math.max(0, Math.min(roomX / shape.width, roomY / shape.height));

    if (columns === 1 || shape.width * scale > best.width) {
      // A narrow crop can be thinner than a pixel, but it must not disappear.
      const least = scale > 0 ? 1 : 0;
      best = {
        columns,
        width: Math.max(least, Math.floor(shape.width * scale)),
        height: Math.max(least, Math.floor(shape.height * scale)),
      };
    }
  }

  return best;
}
