"""Create the two stocks that spektrafilm does not ship, in spektrafilm's own profile format.

- Fujifilm Velvia 50: built from the curves traced by digitize_velvia50.py.
- CineStill 800T: Kodak Vision3 500T without its remjet layer, so without halation protection.

Usage: python make_profiles.py   (needs spektrafilm installed; writes into tools/data/)
"""

import copy
import json
from pathlib import Path

import numpy as np
import spektrafilm
from scipy.optimize import fsolve, least_squares
from scipy.stats import norm
from spektrafilm.config import STANDARD_OBSERVER_CMFS
from spektrafilm.model.illuminants import standard_illuminant
from spektrafilm.profiles.io import load_profile
from spektrafilm.utils.gamut_compression import InputGamutCompressSpec
from spektrafilm.utils.spectral_upsampling import compute_hanatos2025_tc_lut, rgb_to_raw_hanatos2025

DATA = Path(__file__).parent / "data"
SPEKTRAFILM_PROFILES = Path(spektrafilm.__file__).parent / "data" / "profiles"
WAVELENGTHS = np.arange(380, 781, 5.0)
CMFS = STANDARD_OBSERVER_CMFS[:]
MIDGRAY = 0.184
# ISO 5-3 Status A passbands, as Gaussians: peak and sigma in nm for red, green, blue.
STATUS_A = [(620, 10), (530, 13), (440, 11)]


def read_profile(stock):
    with open(SPEKTRAFILM_PROFILES / f"{stock}.json") as file:
        return json.load(file)


def write_profile(profile, stock):
    with open(DATA / f"{stock}.json", "w") as file:
        json.dump(profile, file)

    print("wrote", DATA / f"{stock}.json")


def sorted_curve(curve):
    x, y = np.asarray(curve["x"]), np.asarray(curve["y"])
    order = np.argsort(x)

    return x[order], y[order]


def viewed_xyz(density):
    light = standard_illuminant("D50")
    white = light @ CMFS / (light @ CMFS[:, 1])

    return (light * 10**-density) @ CMFS / (light @ CMFS[:, 1]) / white


def sublayer_cdfs(x, params):
    centers, amplitudes, sigmas = np.split(params, 3)

    return amplitudes * norm.cdf(-(x[:, None] - centers) / sigmas)


def fit_sublayers(x, y):
    top = y.max()
    guess = np.concatenate([[-1.3, -0.7, -0.1], [top * 0.5, top * 0.3, top * 0.2], [0.35, 0.35, 0.4]])
    low = np.concatenate([[-3.0] * 3, [0.05] * 3, [0.12] * 3])
    high = np.concatenate([[1.5] * 3, [top] * 3, [1.0] * 3])
    fit = least_squares(lambda p: sublayer_cdfs(x, p).sum(1) - y, guess, bounds=(low, high))

    return fit.x, np.abs(fit.fun).max()


def velvia_50():
    sheet = json.load(open(DATA / "velvia50_curves.json"))
    profile = read_profile("fujifilm_velvia_100")
    log_exposure = np.asarray(profile["data"]["log_exposure"], float)

    # Spectral density of each dye, in the order cyan, magenta, yellow (red, green, blue layers).
    dyes = np.zeros((81, 3))

    for column, name in enumerate(("cyan", "magenta", "yellow")):
        x, y = sorted_curve(sheet["dye_density"][name])
        dyes[:, column] = np.interp(WAVELENGTHS, x, np.maximum(y, 0))

    # The sheet stops at 720 nm; cyan keeps falling there, where the eye barely sees.
    beyond = WAVELENGTHS > 718
    dyes[beyond, 0] *= np.exp(-(WAVELENGTHS[beyond] - 718) / 60)

    bands = np.stack([np.exp(-0.5 * ((WAVELENGTHS - peak) / sigma) ** 2) for peak, sigma in STATUS_A], axis=1)
    bands /= bands.sum(0)
    dyes /= np.array([-np.log10(10 ** -dyes[:, k] @ bands[:, k]) for k in range(3)])

    curves = [sorted_curve(sheet["status_a_density"][name]) for name in ("red", "green", "blue")]
    base = min(y.min() for _, y in curves)

    # The sheet gives the density of all three dyes together through each filter. Find the dye amounts.
    log_h = np.linspace(-2.8, 1.0, 153)
    measured = np.stack([np.interp(log_h, x, y) for x, y in curves], axis=1)
    amounts = np.zeros_like(measured)
    start = np.zeros(3)

    for i in range(len(log_h) - 1, -1, -1):
        start = fsolve(lambda a: -np.log10(10 ** -(dyes @ a + base) @ bands) - measured[i], start)
        amounts[i] = start

    amounts = np.maximum(amounts, 0)

    # Anchor every layer so that an 18.4% gray card comes out neutral at log exposure 0.
    neutral = fsolve(lambda a: viewed_xyz(dyes @ a + base) - MIDGRAY, [0.5, 0.5, 0.5])
    density, layers, model = np.zeros((256, 3)), np.zeros((256, 3, 3)), {"centers": [], "amplitudes": [], "sigmas": []}

    for k in range(3):
        falling = np.minimum.accumulate(amounts[:, k])
        speed = np.interp(-neutral[k], -falling, log_h)
        params, worst = fit_sublayers(log_h - speed, falling)
        offset = fsolve(lambda t: sublayer_cdfs(np.asarray(t), params).sum(1) - neutral[k], [0.0])[0]
        params[:3] -= offset
        layers[:, :, k] = sublayer_cdfs(log_exposure, params)
        density[:, k] = layers[:, :, k].sum(1)
        print(f"velvia 50 layer {k}: neutral density {neutral[k]:.3f}, speed point {speed:+.3f}, worst fit error {worst:.3f} D")

        for key, part in zip(("centers", "amplitudes", "sigmas"), np.split(params, 3)):
            model[key].append(part.tolist())

    log_sensitivity = np.zeros((81, 3))

    for column, name in enumerate(("red", "green", "blue")):
        x, y = sorted_curve(sheet["log_sensitivity"][name])
        slope_low, slope_high = (y[8] - y[0]) / (x[8] - x[0]), (y[-1] - y[-9]) / (x[-1] - x[-9])
        curve = np.interp(WAVELENGTHS, x, y)
        curve = np.where(WAVELENGTHS < x[0], y[0] + (WAVELENGTHS - x[0]) * max(slope_low, 0.03), curve)
        log_sensitivity[:, column] = np.where(WAVELENGTHS > x[-1], y[-1] + (WAVELENGTHS - x[-1]) * min(slope_high, -0.03), curve)

    data = profile["data"]
    data["channel_density"] = dyes.tolist()
    data["base_density"] = np.full(81, base).tolist()
    data["midscale_neutral_density"] = (dyes @ neutral + base).tolist()
    data["density_curves"] = density.tolist()
    data["density_curves_layers"] = layers.tolist()
    data["density_curves_model"] = {"model_type": "cdfs", **model}
    data["log_sensitivity"] = log_sensitivity.tolist()
    profile["info"] |= {"stock": "fujifilm_velvia_50", "name": "Fujifilm Velvia 50", "log_sensitivity_density_over_min": 1.0}
    profile["metadata"]["datasource"] = sheet["source"] + "; spectral window parameters from spektrafilm's Velvia 100 profile."
    write_profile(profile, "fujifilm_velvia_50")

    # The sheet gives relative sensitivity only. Scale each layer so that gray exposes it to exactly 1.
    loaded = load_profile_from(profile)
    raw = expose_gray(loaded)
    data["log_sensitivity"] = (log_sensitivity - np.log10(raw)).tolist()
    write_profile(profile, "fujifilm_velvia_50")
    print("gray exposure after scaling", expose_gray(load_profile_from(profile)))


def load_profile_from(profile):
    path = SPEKTRAFILM_PROFILES / f"{profile['info']['stock']}.json"

    with open(path, "w") as file:
        json.dump(profile, file)

    return load_profile(profile["info"]["stock"])


def expose_gray(profile):
    adaptation = profile.hanatos2025_adaptation()
    adaptation.apply_window, adaptation.apply_surface = True, False
    sensitivity = np.nan_to_num(10**profile.data.log_sensitivity)
    lut = compute_hanatos2025_tc_lut(sensitivity, adaptation, InputGamutCompressSpec())
    gray = np.full((1, 1, 3), MIDGRAY)

    return rgb_to_raw_hanatos2025(gray, sensitivity, "sRGB", False, profile.info.reference_illuminant, lut).ravel()


def cinestill_800t():
    profile = copy.deepcopy(read_profile("kodak_vision3_500t"))
    profile["info"] |= {
        "stock": "cinestill_800t",
        "name": "CineStill 800T",
        "antihalation": "no",
        "target_print": "kodak_portra_endura",
    }
    profile["metadata"]["datasource"] += "\nDerived from the Kodak Vision3 500T profile: same emulsion, remjet layer removed."
    write_profile(profile, "cinestill_800t")
    load_profile_from(profile)


if __name__ == "__main__":
    velvia_50()
    cinestill_800t()
