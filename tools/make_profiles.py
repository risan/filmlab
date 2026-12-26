"""Create the films that are not in spektrafilm or Negs, in spektrafilm's own profile format.

- Fujifilm Velvia 50: built from the curves traced by digitize_velvia50.py.
- CineStill 800T: Kodak Vision3 500T without its remjet layer, so without halation protection. CineStill sells
  it for C-41 chemistry, which develops it to a higher contrast.
- Kodak T-MAX 400, Fomapan 100 and 400: built from the curves traced by digitize_black_white.py.
- Ilford Delta 100 and XP2 Super: built from the curves traced by digitize_ilford.py.
- Fujifilm Instax Mini: built from the curves traced by digitize_instax.py.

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

DATA = Path(__file__).parent / "data"
SPEKTRAFILM_PROFILES = Path(spektrafilm.__file__).parent / "data" / "profiles"
WAVELENGTHS = np.arange(380, 781, 5.0)
CMFS = STANDARD_OBSERVER_CMFS[:]
MIDGRAY = 0.184
# From the exposure that sets a black and white film's speed (density 0.1 above the base) to that of a gray card.
SPEED_TO_GRAY = 1.1
# Contrast of 500T in C-41 chemistry relative to its own; estimate.
CINESTILL_CONTRAST = 1.1
# What the dyes of Fujifilm's photo paper (Crystal Archive Type II) absorb where they absorb least, for a peak of 1.
LOWEST_DYE_DENSITY = 0.04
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


def sublayer_cdfs(x, params, rising=False):
    centers, amplitudes, sigmas = np.split(params, 3)
    distance = (x[:, None] - centers) / sigmas

    return amplitudes * norm.cdf(distance if rising else -distance)


def fit_sublayers(x, y, rising=False):
    top = y.max()
    guess = np.concatenate([[-1.3, -0.7, -0.1], [top * 0.5, top * 0.3, top * 0.2], [0.35, 0.35, 0.4]])
    low = np.concatenate([[-3.0] * 3, [0.05] * 3, [0.12] * 3])
    high = np.concatenate([[1.5] * 3, [top] * 3, [1.0] * 3])
    fit = least_squares(lambda p: sublayer_cdfs(x, p, rising).sum(1) - y, guess, bounds=(low, high))

    return fit.x, np.abs(fit.fun).max()


def beyond_graph(wavelengths, x, y, ends):
    """Reads a sensitivity curve. Outside the graph it keeps falling at least as steeply as `ends`."""
    slope_low, slope_high = (y[8] - y[0]) / (x[8] - x[0]), (y[-1] - y[-9]) / (x[-1] - x[-9])
    curve = np.interp(wavelengths, x, y)
    curve = np.where(wavelengths < x[0], y[0] + (wavelengths - x[0]) * max(slope_low, ends), curve)

    return np.where(wavelengths > x[-1], y[-1] + (wavelengths - x[-1]) * min(slope_high, -ends), curve)


def balanced(log_sensitivity):
    """The sheets give relative sensitivity only. Scale each layer so that gray exposes it to exactly 1."""
    light = standard_illuminant("D55")[:]
    gray = MIDGRAY * light / (light @ CMFS[:, 1])

    return log_sensitivity - np.log10(gray @ 10**log_sensitivity)


def positive(stock, name, sheet, dyes, log_h, source):
    """A slide or an instant print from the curves of its data sheet. `dyes` are in the order cyan, magenta, yellow, and
    `log_h` are the exposures that its curves cover."""
    profile = read_profile("fujifilm_velvia_100")
    log_exposure = np.asarray(profile["data"]["log_exposure"], float)

    bands = np.stack([np.exp(-0.5 * ((WAVELENGTHS - peak) / sigma) ** 2) for peak, sigma in STATUS_A], axis=1)
    bands /= bands.sum(0)
    dyes /= np.array([-np.log10(10 ** -dyes[:, k] @ bands[:, k]) for k in range(3)])

    curves = [sorted_curve(sheet["status_a_density"][layer]) for layer in ("red", "green", "blue")]
    base = min(y.min() for _, y in curves)

    # The sheet gives the density of all three dyes together through each filter. Find the dye amounts.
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
        print(f"{name} layer {k}: neutral density {neutral[k]:.3f}, speed point {speed:+.3f}, worst fit error {worst:.3f} D")

        for key, part in zip(("centers", "amplitudes", "sigmas"), np.split(params, 3)):
            model[key].append(part.tolist())

    log_sensitivity = np.zeros((81, 3))

    for column, layer in enumerate(("red", "green", "blue")):
        log_sensitivity[:, column] = beyond_graph(WAVELENGTHS, *sorted_curve(sheet["log_sensitivity"][layer]), ends=0.03)

    data = profile["data"]
    data["channel_density"] = dyes.tolist()
    data["base_density"] = np.full(81, base).tolist()
    data["midscale_neutral_density"] = (dyes @ neutral + base).tolist()
    data["density_curves"] = density.tolist()
    data["density_curves_layers"] = layers.tolist()
    data["density_curves_model"] = {"model_type": "norm_cdfs", **model}
    data["log_sensitivity"] = balanced(log_sensitivity).tolist()
    profile["info"] |= {"stock": stock, "name": name, "log_sensitivity_density_over_min": 1.0}
    profile["metadata"]["datasource"] = source

    return profile


def velvia_50():
    sheet = json.load(open(DATA / "velvia50_curves.json"))
    dyes = np.zeros((81, 3))

    for column, name in enumerate(("cyan", "magenta", "yellow")):
        x, y = sorted_curve(sheet["dye_density"][name])
        dyes[:, column] = np.interp(WAVELENGTHS, x, np.maximum(y, 0))

    # The sheet stops at 720 nm; cyan keeps falling there, where the eye barely sees.
    beyond = WAVELENGTHS > 718
    dyes[beyond, 0] *= np.exp(-(WAVELENGTHS[beyond] - 718) / 60)
    source = sheet["source"] + "; spectral window parameters from spektrafilm's Velvia 100 profile."
    profile = positive(
        "fujifilm_velvia_50", "Fujifilm Velvia 50", sheet, dyes, np.linspace(-2.8, 1.0, 153), source
    )
    write_profile(profile, "fujifilm_velvia_50")


def instax():
    sheet = json.load(open(DATA / "instax_mini_curves.json"))
    dyes = np.zeros((81, 3))

    for column, name in enumerate(("cyan", "magenta", "yellow")):
        x, y = sorted_curve(sheet["dye_density"][name])
        # All three curves end at the same density, 0.17: the paper, and the little that every dye absorbs everywhere.
        y -= y.min() - LOWEST_DYE_DENSITY
        dyes[:, column] = np.interp(WAVELENGTHS, x, y)
        # Outside the graph, a dye keeps the little that it absorbs at shorter waves. At longer ones it fades out.
        beyond = WAVELENGTHS > x[-1]
        dyes[beyond, column] = y[-1] * np.exp(-(WAVELENGTHS[beyond] - x[-1]) / 60)

    profile = positive(
        "fujifilm_instax_mini", "Fujifilm Instax Mini", sheet, dyes, np.linspace(-3.6, -0.8, 113), sheet["source"]
    )
    profile["info"] |= {"use": "instant", "antihalation": "strong"}
    write_profile(profile, "fujifilm_instax_mini")


def cinestill_800t():
    profile = copy.deepcopy(read_profile("kodak_vision3_500t"))
    profile["info"] |= {
        "stock": "cinestill_800t",
        "name": "CineStill 800T",
        "use": "still",
        "antihalation": "no",
        "target_print": "kodak_portra_endura",
    }
    data = profile["data"]
    exposure = np.asarray(data["log_exposure"], float)

    for name in ("density_curves", "density_curves_layers"):
        curves = np.asarray(data[name], float)
        columns = curves.reshape(len(exposure), -1)
        steeper = [np.interp(exposure * CINESTILL_CONTRAST, exposure, column) for column in columns.T]
        data[name] = np.stack(steeper, axis=1).reshape(curves.shape).tolist()

    for name in ("centers", "sigmas"):
        model = data["density_curves_model"]
        model[name] = (np.asarray(model[name]) / CINESTILL_CONTRAST).tolist()

    profile["metadata"]["datasource"] += "\nDerived from the Kodak Vision3 500T profile: same emulsion, remjet layer removed."
    write_profile(profile, "cinestill_800t")


BLACK_WHITE = {
    "kodak_tmax_400": ("Kodak T-MAX 400", "Kodak publication F-4043, February 2016: D-76, 8 minutes."),
    "foma_fomapan_100": ("Fomapan 100 Classic", "Foma data sheet: Microphen, 5 minutes."),
    "foma_fomapan_400": ("Fomapan 400 Action", "Foma data sheet: Microphen, 7 minutes."),
    "ilford_delta_100": ("Ilford Delta 100", "Ilford data sheet, September 2002: ID-11 stock, 8.5 minutes."),
    "ilford_xp2_super": ("Ilford XP2 Super", "Ilford data sheet: C-41 chemistry."),
}


def black_white(stock):
    sheet = json.loads((DATA / "black_white_curves.json").read_text())[stock]
    name, source = BLACK_WHITE[stock]
    log_h, density = sorted_curve(sheet["density"])
    log_exposure = np.linspace(-3, 4, 256)
    base = density.min()
    speed = np.interp(0.1, density - base, log_h)
    params, worst = fit_sublayers(log_h - speed - SPEED_TO_GRAY, density - base, rising=True)
    layers = sublayer_cdfs(log_exposure, params, rising=True)
    log_sensitivity = beyond_graph(WAVELENGTHS, *sorted_curve(sheet["log_sensitivity"]), ends=0.05)
    print(f"{name}: speed point {speed:+.3f}, worst fit error {worst:.3f} D")
    write_profile(
        {
            "info": {
                "stock": stock, "name": name, "type": "negative", "use": "still", "channel_model": "bw",
                "antihalation": "strong", "reference_illuminant": "D55", "viewing_illuminant": "D50",
                "target_print": "ilford_mgrc_deluxe_grade2",
            },
            "data": {
                "wavelengths": WAVELENGTHS.tolist(),
                "log_sensitivity": balanced(log_sensitivity)[:, None].tolist(),
                "channel_density": np.ones((81, 1)).tolist(),
                "base_density": np.full(81, base).tolist(),
                "log_exposure": log_exposure.tolist(),
                "density_curves": layers.sum(1)[:, None].tolist(),
                "density_curves_layers": layers[:, :, None].tolist(),
            },
            "metadata": {"datasource": source},
        },
        stock,
    )


if __name__ == "__main__":
    velvia_50()
    instax()
    cinestill_800t()

    for film in BLACK_WHITE:
        black_white(film)
