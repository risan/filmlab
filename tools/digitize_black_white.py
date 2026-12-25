"""Read the curves of three black and white films from their makers' data sheets.

The sheets draw their graphs as lines, so the curves are read from the PDF itself and not from a picture.

- Kodak T-MAX 400, publication F-4043 (February 2016): D-76, 8 minutes.
- Fomapan 100 Classic and Fomapan 400 Action: Microphen, 5 and 7 minutes. That is the curve closest to the
  contrast at which Foma measured the grain.

Usage: python digitize_black_white.py <F-4043.pdf> <fomapan-100.pdf> <fomapan-400.pdf>   (needs pymupdf)
"""

import json
import sys
from pathlib import Path

import numpy as np
import pymupdf

OUTPUT = Path(__file__).parent / "data" / "black_white_curves.json"
PLANCK = 1.4388e7


def lines(drawings):
    """All parts of a drawing as straight pieces."""
    pieces = []

    for item in (item for drawing in drawings for item in drawing["items"]):
        if item[0] == "l":
            pieces.append((tuple(item[1]), tuple(item[2])))
        elif item[0] == "c":
            a, b, c, d = np.array([tuple(point) for point in item[1:5]])
            t = np.linspace(0, 1, 9)[:, None]
            points = (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t**2 * c + t**3 * d
            pieces += zip(points[:-1], points[1:])

    return np.array(pieces)


def heights(pieces, positions):
    """The middle of the line at each position. Some lines are drawn as outlines and have two edges."""
    start, end = pieces[:, 0], pieces[:, 1]
    out = []

    for x in positions:
        hit = (np.minimum(start[:, 0], end[:, 0]) <= x) & (np.maximum(start[:, 0], end[:, 0]) > x)
        a, b = start[hit], end[hit]
        y = a[:, 1] + (b[:, 1] - a[:, 1]) * (x - a[:, 0]) / (b[:, 0] - a[:, 0])
        out.append((y.min() + y.max()) / 2)

    return np.array(out)


def axis(first, second):
    """Turns a value into a position on the page, from two (value, position) pairs."""
    step = (second[1] - first[1]) / (second[0] - first[0])

    return lambda value: first[1] + (np.asarray(value) - first[0]) * step


def value_at(first, second):
    return axis(first[::-1], second[::-1])


def curve(x, y):
    return {"x": np.round(x, 3).tolist(), "y": np.round(y, 4).tolist()}


def tmax_400(path):
    pdf = pymupdf.open(path)
    sensitivity, density = pdf[6].get_drawings()[106], pdf[7].get_drawings()[12]
    wavelengths, exposure = np.arange(360, 648, 4.0), np.arange(-3.45, 0.31, 0.05)
    to_page = axis((250, 361.6), (750, 562.1))
    seen = value_at((0, 621.7), (4, 469.9))(heights(lines([sensitivity]), to_page(wavelengths)))
    to_page = axis((-4, 83.9), (1, 268.3))
    dark = value_at((0, 241.0), (4, 56.5))(heights(lines([density]), to_page(exposure)))

    return {"density": curve(exposure, dark), "log_sensitivity": curve(wavelengths, seen)}


def lamp(wavelengths):
    """Log energy of the 2850 K lamp behind Foma's sensitivity graphs."""
    return -5 * np.log10(wavelengths) - np.log10(np.exp(PLANCK / (wavelengths * 2850)) - 1)


def fomapan(path, density, zero, sensitivity, box, last):
    drawings = pymupdf.open(path)[0].get_drawings()
    exposure, wavelengths = np.arange(-3.2, -0.42, 0.05), np.arange(400, last, 4.0)
    to_page = axis((-3, zero[0]), (-1, zero[1]))
    dark = value_at((0, zero[2]), (2, zero[3]))(heights(lines([drawings[density]]), to_page(exposure)))
    left, step, bottom, height = box
    marks = heights(lines([drawings[i] for i in sensitivity]), axis((400, left), (450, left + step))(wavelengths))
    # The graph has no scale. Such graphs usually show a range of three decades; estimate.
    seen = (bottom - marks) / height * 3 - lamp(wavelengths)

    return {"density": curve(exposure, dark), "log_sensitivity": curve(wavelengths, seen - seen.max())}


def main():
    kodak, foma_100, foma_400 = sys.argv[1:4]
    curves = {
        "kodak_tmax_400": tmax_400(kodak),
        "foma_fomapan_100": fomapan(
            foma_100, 171, (344.6, 452.1, 545.6, 438.8), range(131, 141), (332.4, 24.97, 330.5, 54.3), 664
        ),
        "foma_fomapan_400": fomapan(
            foma_400, 135, (344.4, 451.9, 542.0, 435.5), [119], (330.9, 23.97, 329.7, 48.0), 696
        ),
    }
    # digitize_ilford.py keeps its films in the same file.
    OUTPUT.write_text(json.dumps(json.loads(OUTPUT.read_text()) | curves))
    print("wrote", OUTPUT)


if __name__ == "__main__":
    main()
