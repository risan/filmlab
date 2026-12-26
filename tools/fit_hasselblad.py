"""Fit the look of a Hasselblad X2D II to colours that Thomas Hammoudi measured on his own photos.

Usage: python fit_hasselblad.py <folder with samples-pass1.npz and samples-pass2.npz> <output.json>

The files are in https://github.com/ThomasHMD/hncs-lightroom-profile (commit f3e9f7f, folder data, CC BY 4.0). Each row is
a small even area of a photo: the light on the sensor, and the colour that Hasselblad's program Phocus makes of it.

The look has the same steps as that of the ARRI Alexa: a matrix to the colours of the camera, one curve for all three, and a
matrix to the screen. Photos of the same scene are never on both sides of the test that is printed.
"""

import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

# Every fold has a process of its own. This has to be set before numpy is loaded.
os.environ |= {"OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"}

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.optimize import least_squares
from skimage.color import deltaE_ciede2000, xyz2lab

# From XYZ to this camera, in LibRaw. The app reads RAW photos with the same numbers.
XYZ_TO_SENSOR = np.array([[0.6468, -0.1899, -0.0545], [-0.4526, 1.2267, 0.2542], [-0.0388, 0.1276, 0.6096]])
RGB_TO_XYZ = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
D50_TO_D65 = np.array([[0.9555766, -0.0230393, 0.0631636], [-0.0282895, 1.0099416, 0.0210077], [0.0122982, -0.0204830, 1.3299098]])
VIDEO_GAMMA = 2.4
MIDDLE_GRAY = 0.184
# Stops of light below and above a full sensor, where the curve has its points.
STOPS = np.linspace(-11, 2, 22)
# Of each photo, any areas, and some more of each strong hue. Without these, deep blue would turn green: it is rare.
AREAS = 90
STRONG_AREAS = 25
HUES = range(0, 360, 30)
FOLDS = 5
# Stops above a gray card where the measurements get rare. From here the curve bends softly to white, a choice of Film Lab.
SOFT_END = 2.5


def hue_and_chroma(lab):
    return np.degrees(np.arctan2(lab[:, 2], lab[:, 1])) % 360, np.hypot(lab[:, 1], lab[:, 2])


def load(folder):
    light, shown, usual, photo, scene = [], [], [], [], []
    to_rgb = XYZ_TO_SENSOR @ RGB_TO_XYZ
    to_rgb = np.linalg.inv(to_rgb / to_rgb.sum(1, keepdims=True))
    random = np.random.default_rng(1)
    photos = []

    for name in ("samples-pass1.npz", "samples-pass2.npz"):
        data = np.load(folder / name)
        columns = {key: data[key] for key in ("image", "cam_rgb", "phocus_xyz", "wb_as_shot", "baseline_exposure", "iso", "noms")}

        for i, title in enumerate(columns["noms"]):
            rows = np.flatnonzero(columns["image"] == i)

            # Phocus treats noisy photos in another way.
            if len(rows) < 300 or columns["iso"][i] >= 6400:
                continue

            white = columns["wb_as_shot"][i, :3] / columns["wb_as_shot"][i, 1]
            # The camera asks the program to brighten some photos by one or two stops.
            sensor = columns["cam_rgb"][rows] * white * 2 ** columns["baseline_exposure"][i]
            lab = xyz2lab(columns["phocus_xyz"][rows] @ D50_TO_D65.T)
            hue, chroma = hue_and_chroma(lab)
            picks = [random.choice(len(rows), AREAS, replace=False)]

            for start in HUES:
                for low, high in ((15, 35), (35, np.inf)):
                    strong = np.flatnonzero((hue // 30 == start // 30) & (chroma >= low) & (chroma < high))
                    picks.append(random.permutation(strong)[:STRONG_AREAS])

            pick = np.concatenate(picks)
            photos.append((int(title[1:]), (sensor @ to_rgb.T)[pick], lab[pick], np.arange(len(pick)) < AREAS))

    photos.sort(key=lambda photo: photo[0])
    current = 0

    for i, (number, rgb, lab, any_area) in enumerate(photos):
        # Photos with nearly the same number were taken one after the other.
        current += i > 0 and number - photos[i - 1][0] > 15
        light.append(rgb)
        shown.append(lab)
        usual.append(any_area)
        photo.append(np.full(len(lab), i))
        scene.append(np.full(len(lab), current))

    return tuple(np.concatenate(values) for values in (light, shown, usual, photo, scene))


def matrix(values):
    """Three numbers that add up to one in each row, so gray stays gray."""
    a, b, c, d, e, f = values

    return np.array([[1 - a - b, a, b], [c, 1 - c - d, d], [e, f, 1 - e - f]])


def signal(points, light):
    """The curve only rises. Its points are the logarithm of the signal."""
    levels = np.concatenate([points[:1], points[0] + np.cumsum(np.exp(points[1:]))])
    stops = np.log2(np.maximum(light, 2.0 ** STOPS[0]))
    # Below the first point it goes straight to black.
    dark = np.minimum(np.maximum(light, 0) / 2.0 ** STOPS[0], 1)

    return np.exp2(PchipInterpolator(STOPS, levels)(np.minimum(stops, STOPS[-1]))) * dark


def look(values, light):
    video = signal(values[12:], light @ matrix(values[:6]).T) ** VIDEO_GAMMA @ matrix(values[6:12]).T
    video = np.maximum(video, 0) ** (1 / VIDEO_GAMMA)
    linear = np.where(video > 0.04045, ((video + 0.055) / 1.055) ** 2.4, video / 12.92)

    return xyz2lab(linear @ RGB_TO_XYZ.T)


def exposures(values, light, shown, photo):
    """Stops for each photo that bring it closest: Phocus also changes the brightness by itself, by a little."""
    stops = np.linspace(-1.2, 1.2, 25)
    errors = np.stack([np.abs(look(values, light * 2**stop)[:, 0] - shown[:, 0]) for stop in stops])
    result = np.zeros(photo.max() + 1)

    for i in np.unique(photo):
        result[i] = stops[np.median(errors[:, photo == i], axis=1).argmin()]

    result[np.unique(photo)] -= np.median(result[np.unique(photo)])

    return result


def fit(light, shown, photo):
    slopes = np.where(STOPS[1:] < -1, 0.3, 0.1)
    values = np.concatenate([np.zeros(12), [-5.5], np.log(slopes)])
    # The eye forgives more in strong colours.
    weight = 1 / (1 + 0.045 * np.hypot(shown[:, 1], shown[:, 2]))
    weights = np.stack([np.ones(len(shown)), weight, weight], axis=1)
    stops = np.zeros(photo.max() + 1)

    for _ in range(3):
        exposed = light * 2 ** stops[photo][:, None]
        values = least_squares(
            lambda x: ((look(x, exposed) - shown) * weights).ravel(), values, loss="soft_l1", f_scale=2, max_nfev=20
        ).x
        stops = exposures(values, light, shown, photo)

    return values


def errors_without(fold, light, shown, photo, scene):
    """Differences on the scenes of one fold, for a look that is fitted to all other scenes."""
    test = scene % FOLDS == fold
    values = fit(light[~test], shown[~test], photo[~test])

    return deltaE_ciede2000(look(values, light[test]), shown[test])


def main():
    light, shown, usual, photo, scene = load(Path(sys.argv[1]))
    errors = np.zeros(len(light))

    with ProcessPoolExecutor(FOLDS + 1) as pool:
        tests = [pool.submit(errors_without, fold, light, shown, photo, scene) for fold in range(FOLDS)]
        values = pool.submit(fit, light, shown, photo).result()

        for fold, test in enumerate(tests):
            errors[scene % FOLDS == fold] = test.result()

    print(f"{photo.max() + 1} photos of {scene.max() + 1} scenes")
    print("differences on scenes that the fit has not seen (CIEDE2000): median, 90 % below")
    print(f"any area: {np.median(errors[usual]):.2f} {np.percentile(errors[usual], 90):.2f}")
    hue, chroma = hue_and_chroma(shown)

    for start in HUES:
        strong = (chroma > 25) & (hue // 30 == start // 30)
        scenes = len(np.unique(scene[strong]))
        print(f"strong colours, hue {start} to {start + 30}: {np.median(errors[strong]):.1f} {np.percentile(errors[strong], 90):.1f}, from {scenes} scenes")

    # Far below the first point, where the curve has reached black.
    stops = np.linspace(-20, STOPS[-1] + 5, 541)
    video = signal(values[12:], 2**stops)
    stops -= np.interp(1.055 * MIDDLE_GRAY ** (1 / 2.4) - 0.055, video, stops)
    start = np.searchsorted(stops, SOFT_END)
    left = 1 - video[start]
    slope = (video[start] - video[start - 1]) / (stops[start] - stops[start - 1])
    video[start:] = 1 - left * np.exp((stops[start] - stops[start:]) * slope / left)
    result = {
        "source": "Measured by Thomas Hammoudi, https://github.com/ThomasHMD/hncs-lightroom-profile, CC BY 4.0. Fitted by Film Lab.",
        "rgb_to_camera": matrix(values[:6]).round(6).tolist(),
        "camera_to_rgb": matrix(values[6:12]).round(6).tolist(),
        "stops_from_gray": stops.round(4).tolist(),
        "video": video.round(5).tolist(),
    }
    Path(sys.argv[2]).write_text(json.dumps(result) + "\n")


if __name__ == "__main__":
    main()
