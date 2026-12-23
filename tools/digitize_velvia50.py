"""Trace the Velvia 50 curves from Fujifilm data sheet AF3-0221E2.

The sheet embeds its graphs as 1-bit images of about 1800 px. Each curve is followed from a rough
hand-read path, then snapped to the centre of the printed line.

Usage: python digitize_velvia50.py <directory with im40.png im41.png im42.png> <output.json>
"""

import json
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

# Grid line positions in pixels and the values printed next to them.
DYE_X = ([286.5, 765.5, 1247.5, 1728.5], [400, 500, 600, 700])
DYE_Y = ([259.5, 740.0, 1219.0], [1.0, 0.5, 0.0])
HD_X = ([226, 408, 593.5, 774.5, 960.5, 1143.5, 1329, 1513, 1695.5], np.arange(-3, 1.01, 0.5))
HD_Y = ([39, 404, 587, 772, 955, 1142, 1327, 1511.5], [4, 3, 2.5, 2, 1.5, 1, 0.5, 0])
SENS_X = ([286, 769, 1255, 1732.5], [400, 500, 600, 700])
SENS_Y = ([47.5, 524.5, 1006.5, 1488], [2, 1, 0, -1])

DYES = {
    "yellow": [(381, 0.54), (390, 0.45), (400, 0.52), (420, 0.78), (435, 0.95), (448, 1.0), (460, 0.95), (475, 0.78), (490, 0.52), (500, 0.36), (520, 0.18), (540, 0.10), (560, 0.055), (580, 0.02), (598, 0.003)],
    "magenta": [(381, 0.28), (390, 0.13), (400, 0.105), (415, 0.13), (430, 0.18), (440, 0.195), (450, 0.19), (470, 0.25), (490, 0.43), (510, 0.71), (530, 0.95), (545, 1.0), (560, 0.94), (580, 0.67), (600, 0.35), (620, 0.16), (650, 0.055), (680, 0.02), (718, 0.012)],
    "cyan": [(381, 0.35), (390, 0.22), (410, 0.13), (440, 0.065), (470, 0.045), (500, 0.06), (530, 0.135), (560, 0.29), (590, 0.51), (610, 0.72), (630, 0.90), (650, 0.99), (660, 1.0), (675, 0.96), (690, 0.86), (705, 0.73), (718, 0.62)],
}
SENSITIVITY = {
    "blue": [(388, -0.27), (395, 0.2), (400, 0.45), (406, 0.55), (415, 0.565), (435, 0.50), (452, 0.575), (460, 0.47), (470, 0.22), (478, 0.0), (486, -0.38), (494, -0.78)],
    "green": [(487, -0.71), (500, -0.30), (515, -0.02), (530, 0.24), (540, 0.46), (548, 0.555), (557, 0.48), (564, 0.435), (575, 0.465), (579, 0.40), (584, 0.0), (589, -0.40), (591, -0.74)],
    "red": [(579, -0.79), (585, -0.45), (594, -0.21), (602, -0.155), (612, -0.09), (622, 0.02), (632, 0.24), (642, 0.48), (650, 0.545), (657, 0.47), (662, 0.18), (668, -0.03), (680, -0.28), (690, -0.61)],
}
HD = {
    "red": [(-2.82, 3.34), (-2.4, 3.33), (-2.0, 3.29), (-1.8, 3.2), (-1.65, 3.05), (-1.5, 2.77), (-1.35, 2.42), (-1.2, 2.05), (-1.0, 1.58), (-0.75, 1.13), (-0.5, 0.78), (-0.25, 0.49), (0.0, 0.29), (0.25, 0.185), (0.5, 0.15), (1.0, 0.145)],
    "green": [(-2.82, 3.80), (-2.4, 3.77), (-2.15, 3.70), (-2.0, 3.62), (-1.8, 3.38), (-1.65, 3.08), (-1.5, 2.70), (-1.35, 2.32), (-1.2, 1.94), (-1.0, 1.51), (-0.75, 1.08), (-0.5, 0.73), (-0.25, 0.45), (0.0, 0.27), (0.25, 0.185), (0.5, 0.165), (1.0, 0.17)],
    "blue": [(-2.82, 3.70), (-2.4, 3.67), (-2.15, 3.59), (-2.0, 3.50), (-1.8, 3.27), (-1.65, 3.02), (-1.5, 2.64), (-1.35, 2.25), (-1.2, 1.90), (-1.0, 1.50), (-0.75, 1.07), (-0.5, 0.73), (-0.25, 0.45), (0.0, 0.27), (0.25, 0.185), (0.5, 0.165), (1.0, 0.17)],
}


def load(path):
    bitmap = np.asarray(Image.open(path).convert("L")) > 127
    radius = 4
    yy, xx = np.mgrid[-radius : radius + 1, -radius : radius + 1]

    return ndimage.binary_opening(bitmap, (xx**2 + yy**2) <= 3.2**2)


def to_pixel(axis, value):
    pixels, values = np.asarray(axis[0], float), np.asarray(axis[1], float)
    order = np.argsort(values)

    return extrapolate(value, values[order], pixels[order])


def to_value(axis, pixel):
    pixels, values = np.asarray(axis[0], float), np.asarray(axis[1], float)
    order = np.argsort(pixels)

    return extrapolate(pixel, pixels[order], values[order])


def extrapolate(x, xp, fp):
    x = np.asarray(x, float)
    out = np.interp(x, xp, fp)
    out = np.where(x < xp[0], fp[0] + (x - xp[0]) * (fp[1] - fp[0]) / (xp[1] - xp[0]), out)

    return np.where(x > xp[-1], fp[-1] + (x - xp[-1]) * (fp[-1] - fp[-2]) / (xp[-1] - xp[-2]), out)


def trace(bitmap, axis_x, axis_y, points, reach):
    points = np.asarray(points, float)
    px, py = to_pixel(axis_x, points[:, 0]), to_pixel(axis_y, points[:, 1])
    length = np.concatenate([[0], np.cumsum(np.hypot(np.diff(px), np.diff(py)))])
    steps = np.arange(0, length[-1], 4.0)
    x, y = np.interp(steps, length, px), np.interp(steps, length, py)
    offsets = np.arange(-reach, reach + 0.5, 0.5)
    found = []

    # Two passes: the second one searches around the snapped path, so it can look closer.
    for scale in (1.0, 0.5):
        tx, ty = ndimage.gaussian_filter1d(np.gradient(x), 4), ndimage.gaussian_filter1d(np.gradient(y), 4)
        norm = np.hypot(tx, ty)
        nx, ny = -ty / norm, tx / norm
        shift = np.full(len(steps), np.nan)

        for i in range(len(steps)):
            search = offsets[np.abs(offsets) <= reach * scale]
            col = np.clip(np.round(x[i] + nx[i] * search).astype(int), 0, bitmap.shape[1] - 1)
            row = np.clip(np.round(y[i] + ny[i] * search).astype(int), 0, bitmap.shape[0] - 1)
            labels, count = ndimage.label(bitmap[row, col])

            if count:
                centres = [search[labels == k + 1].mean() for k in range(count)]
                shift[i] = min(centres, key=abs)

        good = ~np.isnan(shift)
        smooth = ndimage.median_filter(np.interp(steps, steps[good], shift[good]), 9)
        smooth = ndimage.gaussian_filter1d(smooth, 3)
        x, y = x + nx * smooth, y + ny * smooth
        found.append(good.mean())

    return to_value(axis_x, x), to_value(axis_y, y), found


def main():
    source, target = sys.argv[1], sys.argv[2]
    dye, hd, sens = (load(f"{source}/im{n}.png") for n in (40, 41, 42))
    out = {"source": "Fujifilm Velvia 50 (RVP50) product information bulletin, Ref. No. AF3-0221E2"}

    for key, image, ax, ay, curves, reach in (
        ("dye_density", dye, DYE_X, DYE_Y, DYES, 14),
        ("status_a_density", hd, HD_X, HD_Y, HD, 9),
        ("log_sensitivity", sens, SENS_X, SENS_Y, SENSITIVITY, 14),
    ):
        out[key] = {}

        for name, points in curves.items():
            cx, cy, hit = trace(image, ax, ay, points, reach)
            out[key][name] = {"x": np.round(cx, 3).tolist(), "y": np.round(cy, 4).tolist()}
            print(f"{key:18s} {name:8s} line found on {hit[0]:.0%} / {hit[1]:.0%} of the path")

    with open(target, "w") as file:
        json.dump(out, file)


if __name__ == "__main__":
    main()
