"""Read the curves of Ilford Delta 100 and XP2 Super from Ilford's data sheets.

- 100 Delta Professional, September 2002: ID-11 stock, 8.5 minutes. The curve is a picture of 1192 x 792 pixels, and
  the later sheets have a smaller one.
- XP2 Super: standard C-41 chemistry.

Usage: python digitize_ilford.py <Delta_100-200209.pdf> <Ilford_XP2.pdf>   (needs pymupdf)
"""

import json
import sys

import numpy as np
import pymupdf
from digitize_black_white import OUTPUT, axis, curve, heights, lamp, lines, value_at
from scipy.ndimage import binary_opening

WAVELENGTHS = np.arange(360, 652, 4.0)
CURVE_IMAGE = 24
# Below are the numbers of the scale.
BOTTOM = 690
# The lines of the grid are 4 pixels wide and the curve 9.
THICKER_THAN_GRID = np.ones((6, 6))


def sensitivity(drawing, first, last, one, half):
    """From the positions of 400 and 650 nm, and of the values 1.0 and 0.5."""
    marks = heights(lines([drawing]), axis((400, first), (650, last))(WAVELENGTHS))
    seen = value_at((1, one), (0.5, half))(marks) - lamp(WAVELENGTHS)

    return curve(WAVELENGTHS, seen - seen.max())


def delta_100(path):
    pdf = pymupdf.open(path)
    picture = pymupdf.Pixmap(pdf, CURVE_IMAGE)
    dark = np.frombuffer(picture.samples, np.uint8).reshape(picture.height, picture.stride) < 128
    dark = binary_opening(dark[:BOTTOM], THICKER_THAN_GRID)
    exposure = np.arange(0.1, 3.96, 0.05)
    columns = axis((1, 270.5), (4, 957.5))(exposure).round().astype(int)
    middle = [np.flatnonzero(dark[:, x]).mean() for x in columns]

    return {
        "density": curve(exposure, value_at((0, 698.5), (2, 247.5))(middle)),
        "log_sensitivity": sensitivity(pdf[0].get_drawings()[30], 348.5, 480.1, 279.8, 308.2),
    }


def xp2_super(path):
    drawings = pymupdf.open(path)[1].get_drawings()
    exposure = np.arange(0.2, 4.41, 0.05)
    to_page = axis((0, 327.5), (4.5, 511.4))

    return {
        "density": curve(
            exposure, value_at((0, 574.5), (3, 452.9))(heights(lines([drawings[11]]), to_page(exposure)))
        ),
        # The graph has no scale. It is drawn like that of Delta 100, so it gets the same one.
        "log_sensitivity": sensitivity(drawings[1], 113.8, 245.4, 142.0, 170.4),
    }


def main():
    delta, xp2 = sys.argv[1:3]
    curves = {"ilford_delta_100": delta_100(delta), "ilford_xp2_super": xp2_super(xp2)}
    OUTPUT.write_text(json.dumps(json.loads(OUTPUT.read_text()) | curves))
    print("wrote", OUTPUT)


if __name__ == "__main__":
    main()
