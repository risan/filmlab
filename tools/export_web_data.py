"""Turn film and paper profiles into the small binary files the web app loads.

Also writes reference colours computed by spektrafilm itself, which the app's tests compare against.

Usage: python export_web_data.py <negs/data> [--reference]   (run make_profiles.py first)

Needs the "experimental" branch of spektrafilm (28bf883) and a copy of Negs (2e24950), whose `data` folder holds
the profiles, grain, couplers and enlarger filters: https://github.com/noahhaasis/negs
"""

import hashlib
import json
import shutil
import sys
import tomllib
from pathlib import Path

import numpy as np
from scipy.ndimage import map_coordinates
from scipy.stats import norm
from spektrafilm import init_params, simulate
from spektrafilm.config import STANDARD_OBSERVER_CMFS
from spektrafilm.model.color_filters import custom_dichroic_filters
from spektrafilm.model.illuminants import standard_illuminant
from spektrafilm.data.profiles_loader import profile_from_dict
from spektrafilm.runtime.params_builder import digest_params
from spektrafilm.runtime.stages.filming import FilmingStage
from spektrafilm.utils import spectral_upsampling
from spektrafilm.utils.gamut_compression import InputGamutCompressSpec, OutputGamutCompressSpec
from spektrafilm.utils.spectral_upsampling import (
    _illuminant_to_xy, _quad2tri, compute_reflectance_tc_lut, get_lut_spectra,
)

ROOT = Path(__file__).parent.parent
OWN = ROOT / "tools" / "data"
PUBLIC = ROOT / "public" / "stocks"
# Gets its final name, a hash of the content, when all files are there.
NEXT = PUBLIC / "next"
SOURCE = ROOT / "src" / "engine" / "data"
FIXTURES = ROOT / "tests" / "fixtures"
NEGS = Path(sys.argv[1])
# Spectra that colours in nature could have. They decide how much light of each colour a layer gets. Compared with
# real spectra, one method is good for skin and leaves but makes blue skies too red by 0.3 stops, the other errs the
# opposite way. Their average is closest, also to a real scan of a colour chart. spektrafilm gets it under one name.
SPECTRA, OTHER_SPECTRA = "arctic2026beta04", "mallett2019"
spectral_upsampling.get_lut_spectra = lambda _: (get_lut_spectra(SPECTRA) + get_lut_spectra(OTHER_SPECTRA)) / 2
TC_SIZE = 64
OPAQUE = 30.0
MIDGRAY = 0.184

FILMS = [
    # Colour negative
    "kodak_portra_400", "kodak_portra_160", "kodak_portra_800", "kodak_portra_800_push1", "kodak_portra_800_push2",
    "kodak_portra_400nc", "kodak_portra_400vc", "kodak_gold_200", "kodak_ultramax_400", "kodak_ektar_100",
    "kodak_kodacolor_100", "fujifilm_c200", "fujifilm_xtra_400", "fujifilm_superia_200", "fujifilm_superia_1600",
    "fujifilm_reala_100", "fujifilm_pro_400h", "fujifilm_pro_160s", "fujifilm_pro_160c", "fujifilm_pro_800z",
    "cinestill_800t", "cinestill_400d", "lomography_color_100", "harman_phoenix_200",
    "fujifilm_reala_ace", "fujifilm_pro_160ns", "agfa_portrait_xps_160", "konica_professional_160",
    "lomography_lomochrome_metropolis", "lomography_lomochrome_turquoise",
    # Slide
    "fujifilm_velvia_50", "fujifilm_velvia_100", "fujifilm_velvia_100f", "fujifilm_provia_100f",
    "fujifilm_provia_400x", "fujifilm_astia_100f", "fujifilm_sensia_100", "kodak_ektachrome_100",
    "kodak_kodachrome_25", "kodak_kodachrome_64", "kodak_kodachrome_200", "agfa_agfachrome_100",
    "kodak_aerochrome_1443",
    # Instant
    "fujifilm_instax_mini",
    # Black and white
    "kodak_tri_x_400", "kodak_tmax_100", "kodak_tmax_400", "ilford_hp5_plus", "ilford_fp4_plus",
    "ilford_delta_3200", "ilford_delta_100", "ilford_xp2_super", "fujifilm_acros_100_ii", "foma_fomapan_100", "foma_fomapan_400", "kodak_doublex",
    # Cinema
    "kodak_vision3_50d", "kodak_vision3_250d", "kodak_vision3_200t", "kodak_vision3_500t", "kodak_verita_200d",
    "fujifilm_eterna_250d", "fujifilm_eterna_500", "fujifilm_eterna_vivid_500",
]
PAPERS = [
    "kodak_portra_endura", "kodak_endura_premier", "kodak_supra_endura", "kodak_ultra_endura",
    "kodak_ektacolor_edge", "fujifilm_crystal_archive_typeii", "kodak_2383", "kodak_2393",
    "ilford_mgrc_deluxe_grade2",
]
# Names that the profiles have in Negs, where they differ from ours.
IN_NEGS = {"kodak_tri_x_400": "kodak_trix400_d76_8min"}
# Names in Negs that say too much, or leave out the maker.
NAMES = {
    "kodak_aerochrome_1443": "Kodak Aerochrome III 1443",
    "lomography_lomochrome_metropolis": "Lomography LomoChrome Metropolis",
    "lomography_lomochrome_turquoise": "Lomography LomoChrome Turquoise",
}
# Minutes of development, for profiles that offer several without naming the usual one.
DEVELOPMENT = {"kodak_doublex": 6.5}


def from_print_grain_index(index):
    """Kodak's index for a 4x6 inch print, as RMS granularity.

    Between 4.4x and 8.8x magnification it rises by 22 on the same film. Twice the magnification doubles the visible
    granularity, so 22 points are a factor of 2. Portra 400 (index 37) has 4.5, close to other films of its speed.
    """
    return [4.5 * 2 ** ((index - 37) / 22)]


# Instant film passes its dyes on to a white layer, where they blur. Its grain is not published and not visible.
INSTANT_FILM = "fujifilm_instax_mini"
# Diffuse RMS granularity (x1000, 48 um aperture) from the data sheets, where Negs has none or an estimate.
GRANULARITY = {
    "kodak_ektar_100": from_print_grain_index(16), "kodak_portra_160": from_print_grain_index(28),
    "kodak_gold_200": from_print_grain_index(44), "kodak_ultramax_400": from_print_grain_index(46),
    "kodak_portra_800": from_print_grain_index(48),
    "kodak_tmax_400": [10.0], "foma_fomapan_100": [13.5], "foma_fomapan_400": [17.5],
    "kodak_verita_200d": [10.0, 14.2, 20.2],
    # Ilford gives none. Estimates from films of the same kind: T-MAX 100 has 8, FP4 Plus 10 and T-MAX 400 10.
    "ilford_delta_100": [9.0], "ilford_xp2_super": [10.0],
}
# Data sheets give the granularity at a density of 1.0. For these cinema films Kodak prints it over the whole curve
# instead, and the number is that of the strongest grain.
PEAK_GRAIN = ("kodak_vision3", "kodak_verita", "cinestill_800t")
# Grain size of the three parts of a colour negative layer. Chosen so that the grain of 500T halves from the shadows
# to the middle tones, as in Kodak's graph and in scans of Portra 400.
COLOR_NEGATIVE_GRAIN = {"particle_scale_sublayers": [1.0, 0.15, 0.05], "density_min": [0.05], "uniformity": [0.97]}
# How strongly dye couplers work, relative to spektrafilm. Data sheets do not say. At 0.6 the colours of Portra 400
# come closest to those measured on real prints and scans of a colour chart.
NEGATIVE_COUPLERS = 0.6
# Without fitted couplers Velvia 50 would be paler than Provia. In scans of the same scene it is 5 to 15 % stronger.
VELVIA_50_COUPLERS = np.array([[0, 0, 0.07], [0.29, 0, 0.31], [0.11, 0.45, 0]])
# Fitted to a*, b* of the six strong colours of a chart that Fujifilm measured on these slides (not named, taken to be
# the ColorChecker): FUJIFILM RESEARCH & DEVELOPMENT 49 (2004), figure 2, and to how strong they are on average, which
# sets the films apart. Provia 400X is an estimate: the same chart on Provia 400F (No. 46, figure 16), moved by the
# difference between 400X and the older films in No. 52, figure 3.
# spektrafilm's values made Astia as strong as Velvia, and skies purple.
FUJIFILM_SLIDE_COUPLERS = {
    "fujifilm_velvia_100": [[0.16, 0.05, 0.21], [0, 0.14, 0.01], [0.18, 0.13, 0.1]],
    "fujifilm_velvia_100f": [[0.16, 0.06, 0.21], [0, 0.13, 0.04], [0.18, 0.11, 0.08]],
    "fujifilm_provia_100f": [[0.15, 0.14, 0.24], [0, 0.18, 0.1], [0.17, 0.16, 0.11]],
    "fujifilm_provia_400x": [[0.15, 0.03, 0.24], [0.01, 0.15, 0], [0.15, 0.12, 0.1]],
    "fujifilm_astia_100f": [[0.16, 0.06, 0.19], [0, 0.16, 0], [0.16, 0.09, 0.07]],
    # Never measured, an estimate. One set for the four films of No. 49. For 400X, which was not in that fit, it comes
    # closer to the target than spektrafilm's values.
    "fujifilm_sensia_100": [[0.164, 0.059, 0.203], [0, 0.139, 0.015], [0.157, 0.105, 0.094]],
}
COUPLER_LIMIT = 0.84
# A digital cinema camera, from two papers by ARRI: "ALEXA Log C Curve - Usage in VFX" (2017) has the Log C formula,
# here for its base sensitivity of EI 800, and the matrix from XYZ to its wide gamut. The tone-map curve is a graph in
# "ALEXA Color Processing" (2011).
LOG_C = {"a": 5.555556, "b": 0.052272, "c": 0.247190, "d": 0.385537, "e": 5.367655, "f": 0.092809, "cut": 0.010591}
XYZ_TO_WIDE_GAMUT = np.array([
    [1.789066, -0.482534, -0.200076], [-0.639849, 1.396400, 0.194432], [-0.041532, 0.082335, 0.878868],
])
# From tone-mapped wide gamut to Rec. 709, by ARRI. It gives calmer colours than the exact one on purpose.
WIDE_GAMUT_TO_SCREEN = [
    [1.485007, -0.401216, -0.083791], [-0.033732, 1.282887, -0.249155], [0.010776, -0.122018, 1.111242],
]
# From linear Rec. 709, for the camera that fit_hasselblad.py measured with it.
RGB_TO_XYZ = np.array([
    [0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041],
])
REC2020_TO_XYZ = np.array([
    [0.6369580, 0.1446169, 0.1688810], [0.2627002, 0.6779981, 0.0593017], [0.0, 0.0280727, 1.0609851],
])
# The film simulations are trademarks of Fujifilm, so the looks have plain names.
XT4_NAMES = {
    "provia": "Standard", "velvia": "Vivid", "astia": "Soft", "classic-chrome": "Muted", "pro-neg-hi": "Strong Portrait",
    "pro-neg-std": "Portrait", "eterna": "Cinema", "classic-neg": "Snapshot", "eterna-bleach-bypass": "Bleach Bypass",
}
CAMERA_LIGHT = MIDGRAY * 10 ** np.linspace(-3, 4, 256)
INFRARED_FILM = "kodak_aerochrome_1443"
# Leaves reflect several times more infrared than red light; estimate.
LEAF_INFRARED = 8
XYZ_TO_RGB = np.array([[3.2406, -1.5372, -0.4986], [-0.9689, 1.8758, 0.0415], [0.0557, -0.2040, 1.0570]])
MAX_FIT_ERROR = 0.01
GRAIN_SAMPLES = 64
APERTURE_AREA = np.pi * 24**2


def presets(name):
    return tomllib.loads((NEGS / "presets" / f"{name}.toml").read_text())


GRAIN, COUPLER_PRESETS = presets("grain"), presets("couplers")
FILTERS = json.loads((NEGS / "filters" / "neutral_print_filters.json").read_text())


def load(stock):
    """A profile of our own from tools/data, or one from Negs."""
    own = OWN / f"{stock}.json"
    source = own if own.exists() else NEGS / "profiles" / f"{IN_NEGS.get(stock, stock)}.json"

    profile = json.loads(source.read_text())
    profile["info"]["name"] = NAMES.get(stock, profile["info"]["name"].removesuffix(" (experimental)"))

    return profile


def infrared_sensitivity(wavelengths):
    """What the layers see through the yellow filter that Kodak asks for: infrared, red and green light.

    Negs' profile uses green light in place of infrared, and blue in place of green. Most things reflect about as much
    infrared as red light, so the infrared layer gets that, and `infrared` adds what leaves reflect. The guessed
    spectra cannot be trusted at 700 nm and more: there, a blue sky would be bright.
    """
    red, green = (np.exp(-0.5 * ((wavelengths - peak) / 20) ** 2) for peak in (640, 545))
    layers = np.stack([red, red, green], axis=1)

    return np.log10(np.maximum(layers, 1e-9))


def infrared(size):
    """How much more infrared a colour of each chromaticity reflects than red light.

    A phone photo does not hold infrared. The excess green index, 2g - r - b, finds plants in normal aerial photos.
    """
    grid = np.linspace(0, 1, size)
    xy = _quad2tri(np.stack(np.meshgrid(grid, grid, indexing="ij"), axis=-1))
    xyz = np.concatenate([xy, 1 - xy.sum(-1, keepdims=True)], axis=-1)
    red, green, blue = np.moveaxis(np.maximum(xyz @ XYZ_TO_RGB.T, 0), -1, 0)
    excess = (2 * green - red - blue) / (red + green + blue)
    # Every point of the table around gray has to stay at 1, or grays would turn pink.
    leaf = np.clip((excess - 0.08) / 0.32, 0, 1)

    return 1 + (LEAF_INFRARED - 1) * leaf**2 * (3 - 2 * leaf)


def array(values):
    return np.asarray(values, float)


def is_mono(profile):
    return profile["info"].get("channel_model") == "bw"


def development(profile):
    """Column of the usual development time, for black and white films with several."""
    data = profile["data"]
    times = data.get("development_time") or []
    usual = DEVELOPMENT.get(profile["info"]["stock"]) or data.get("default_development_time")

    return times.index(usual) if usual in times else 0


def three_layers(profile):
    """Curves by layer. A black and white film becomes three equal layers, each with a third of the density."""
    data = profile["data"]
    curves, parts = array(data["density_curves"]), array(data["density_curves_layers"])
    dyes, sensitivity = array(data["channel_density"]), array(data["log_sensitivity"])

    if is_mono(profile):
        column = development(profile)
        curves, parts = curves[:, [column] * 3], parts[:, :, [column] * 3]
        dyes, sensitivity = np.repeat(dyes[:, :1], 3, 1) / 3, np.repeat(sensitivity[:, :1], 3, 1)

    return curves - np.nanmin(curves, axis=0), np.nan_to_num(parts), dyes, sensitivity


def base_density(profile, dyes):
    columns = array(profile["data"]["base_density"]).reshape(len(dyes), -1)
    base = columns[:, min(development(profile), columns.shape[1] - 1)].copy()
    base[np.isnan(dyes).any(1) | np.isnan(base)] = OPAQUE

    return base


def floats(values):
    return np.ascontiguousarray(values, dtype="<f4").tobytes()


def exposure_lut(profile, sensitivity):
    """Layer exposures for every chromaticity, on spektrafilm's square chromaticity grid."""
    is_infrared = profile["info"]["stock"] == INFRARED_FILM

    if is_infrared:
        sensitivity = infrared_sensitivity(array(profile["data"]["wavelengths"]))

    lut = compute_reflectance_tc_lut(
        SPECTRA,
        np.nan_to_num(10**sensitivity),
        profile["info"]["reference_illuminant"],
        gamut_compress=InputGamutCompressSpec(),
    )
    grid = np.linspace(0, lut.shape[0] - 1, TC_SIZE)
    coords = np.stack(np.meshgrid(grid, grid, indexing="ij"))
    small = np.stack([map_coordinates(lut[..., k], coords, order=3, mode="nearest") for k in range(3)], axis=-1)
    x, y = _illuminant_to_xy("D65")

    if is_infrared:
        small[..., 0] *= infrared(TC_SIZE)

    # The app multiplies this with X + Y + Z. A gray card must expose every layer to exactly 1.
    return np.maximum(small, 0) * y / MIDGRAY


def grain_deviation(stock, profile, density, parts):
    """Standard deviation of density times the root of the area (D um), sampled over layer density.

    A Poisson number of grains, each developed with some probability, gives a closed form for the noise that
    spektrafilm draws at random. It is scaled to the published granularity.
    """
    if stock == INSTANT_FILM:
        return np.zeros((GRAIN_SAMPLES, 3))

    kind, film_type = "bw" if is_mono(profile) else "color", profile["info"]["type"]
    preset = GRAIN["defaults"][kind][film_type] | GRAIN.get(IN_NEGS.get(stock, stock), {})

    if (kind, film_type) == ("color", "negative"):
        preset |= COLOR_NEGATIVE_GRAIN

    rms = GRANULARITY.get(stock, preset["rms_granularity"])
    rms, uniformity, lowest = (np.resize(v, 3) for v in (rms, preset["uniformity"], preset["density_min"]))
    sizes = array(preset["particle_scale_sublayers"])
    # Negs splits some films into four parts, and the last two have the same grain size.
    sizes = np.pad(sizes, (0, parts.shape[1] - len(sizes)), mode="edge")
    top = parts.max(axis=0)
    share = top / top.sum(axis=0)
    layers, peaks = parts + share * lowest, top + share * lowest
    variance = np.sum(sizes[:, None] / share * layers * (peaks - uniformity * layers), axis=1)
    out = np.zeros((GRAIN_SAMPLES, 3))

    for k in range(3):
        order = np.argsort(density[:, k], kind="stable")
        levels = np.linspace(0, density[:, k].max(), GRAIN_SAMPLES)
        curve = np.interp(levels, density[order, k], variance[order, k])
        published = curve.max() if stock.startswith(PEAK_GRAIN) else np.interp(1.0, levels, curve)
        out[:, k] = rms[k] / 1000 * np.sqrt(APERTURE_AREA * curve / published)

    return out


def emulsion(stock):
    """CineStill 800T is made from Vision3 500T, which has data that CineStill does not publish."""
    return "kodak_vision3_500t" if stock == "cinestill_800t" else stock


def coupler_preset(stock):
    if stock == "fujifilm_velvia_50":
        return VELVIA_50_COUPLERS

    if stock in FUJIFILM_SLIDE_COUPLERS:
        return np.array(FUJIFILM_SLIDE_COUPLERS[stock])

    info = load(emulsion(stock))["info"]
    defaults = COUPLER_PRESETS["defaults"]["color"][info["type"]]
    light = "daylight" if info["reference_illuminant"].startswith("D") else "tungsten"
    gammas = defaults["cine"][light] if info["use"] == "cine" else defaults
    gammas = gammas | COUPLER_PRESETS.get(emulsion(stock), {})
    (rr, gg, bb), (rg, rb) = gammas["gamma_samelayer_rgb"], gammas["gamma_interlayer_r_to_gb"]
    (gr, gb), (br, bg) = gammas["gamma_interlayer_g_to_rb"], gammas["gamma_interlayer_b_to_rg"]
    amount = NEGATIVE_COUPLERS if info["type"] == "negative" else 1

    return amount * np.array([[rr, rg, rb], [gr, gg, gb], [br, bg, bb]])


def coupler_matrix(stock, profile):
    """How strongly developed layers hold back each other: rows give, columns receive.

    Held back as fast as light builds it up, a layer would turn over in dark tones. Steep films get weaker
    couplers for that reason. The app has the same limit for its sliders (COUPLER_LIMIT). Instant film has no known
    couplers of this kind: its data sheet only says that its layers do not mix colours.
    """
    if is_mono(profile) or stock == INSTANT_FILM:
        return np.zeros((3, 3))

    matrix = coupler_preset(stock)
    slopes = np.abs(np.gradient(three_layers(profile)[0], profile["data"]["log_exposure"], axis=0))

    return matrix * min(1, COUPLER_LIMIT / (slopes @ matrix).max())


def neutral_filters(stock, paper):
    """Enlarger filters that print gray as gray."""
    return np.round(FILTERS[paper]["TH-KG3"][emulsion(stock)], 3).tolist()


def export_film(stock):
    profile = load(stock)
    info, mono = profile["info"], is_mono(profile)
    density, parts, dyes, sensitivity = three_layers(profile)
    blob = b"".join([
        np.ascontiguousarray(exposure_lut(profile, sensitivity), dtype="<f2").tobytes(),
        floats(density),
        floats(grain_deviation(stock, profile, density, parts)),
        floats(np.nan_to_num(dyes)),
        floats(base_density(profile, dyes)),
        floats(np.nan_to_num(sensitivity - np.nanmax(sensitivity), nan=-9.0, neginf=-9.0)),
    ])
    (NEXT / f"{stock}.bin").write_bytes(blob)
    printable = info["type"] == "negative" and not mono

    return {
        "id": stock,
        "name": info["name"],
        "type": info["type"],
        "mono": mono,
        "use": info["use"],
        "antihalation": info["antihalation"],
        "couplers": coupler_matrix(stock, profile).round(4).ravel().tolist(),
        "filters": {paper: neutral_filters(stock, paper) for paper in PAPERS[:-1]} if printable else {},
    }


def export_camera(stock, name, use, matrix, signal, screen, table=None):
    """A digital camera in the shape of a film: the signal on a video screen takes the place of density.

    `matrix` goes from XYZ to the colours of the camera, and `signal` is its curve over CAMERA_LIGHT, where a gray card is
    MIDGRAY. `screen` goes from the light of that signal to Rec. 709. `table` then turns this into the colours that the
    camera shows, for a camera that needs more than a matrix.
    """
    grid = np.linspace(0, 1, TC_SIZE)
    xy = _quad2tri(np.stack(np.meshgrid(grid, grid, indexing="ij"), axis=-1))
    xyz = np.concatenate([xy, 1 - xy.sum(-1, keepdims=True)], axis=-1)
    # The app multiplies this with X + Y + Z. A gray card must expose every colour to exactly 1.
    light = np.maximum(xyz @ np.asarray(matrix).T, 0) / MIDGRAY
    # It has no grain, no dyes, no base and no published sensitivity.
    (NEXT / f"{stock}.bin").write_bytes(b"".join([
        np.ascontiguousarray(light, dtype="<f2").tobytes(),
        floats(np.repeat(signal[:, None], 3, axis=1)),
        floats(np.zeros((GRAIN_SAMPLES, 3))),
        floats(np.zeros((81, 7))),
        b"" if table is None else table.astype("<u2").tobytes(),
    ]))

    return {
        "id": stock, "name": name, "type": "digital", "mono": False, "use": use, "antihalation": "strong",
        "couplers": [0.0] * 9, "filters": {}, "screen": np.ravel(screen).tolist(),
        **({} if table is None else {"table": True}),
    }


def arri_alexa():
    log_c = np.where(
        CAMERA_LIGHT > LOG_C["cut"],
        LOG_C["c"] * np.log10(LOG_C["a"] * CAMERA_LIGHT + LOG_C["b"]) + LOG_C["d"],
        LOG_C["e"] * CAMERA_LIGHT + LOG_C["f"],
    )
    tones = json.loads((OWN / "arri_tone_curve.json").read_text())
    signal = np.interp(log_c, tones["log_c"], tones["video"])

    return export_camera("arri_alexa", "ARRI Alexa", "cine", XYZ_TO_WIDE_GAMUT, signal, WIDE_GAMUT_TO_SCREEN)


def hasselblad_x2d():
    look = json.loads((OWN / "hasselblad_x2d.json").read_text())
    signal = np.interp(np.log2(CAMERA_LIGHT / MIDGRAY), look["stops_from_gray"], look["video"])
    matrix = np.array(look["rgb_to_camera"]) @ np.linalg.inv(RGB_TO_XYZ)

    return export_camera("hasselblad_x2d", "Hasselblad X2D II", "still", matrix, signal, look["camera_to_rgb"])


def fujifilm_xt4():
    """Tables that JackalCOB measured for LightCraft, see public/film-data-license.txt.

    They start from the colour that the camera's sensor saw, in CIELAB. Here that is the colour of the scene, so a wide
    colour space takes the place of the camera's. The app knows the grid of the tables.
    """
    source = json.loads((OWN / "fujifilm_xt4.json").read_text())
    rec2020 = np.linalg.inv(REC2020_TO_XYZ)
    screen = np.linalg.inv(RGB_TO_XYZ) @ REC2020_TO_XYZ
    films = []

    for look in source["looks"]:
        name = XT4_NAMES[look["id"]]
        table = np.frombuffer(bytes.fromhex(look["nodes"]), ">u2")
        # The tables count from the most light that the sensor can hold. Find the light that they show as middle gray.
        grays = table.reshape(17, 29, 29, 3)[:, 14, 14, 1] * source["node_step"] + source["node_offset"]
        lightness = np.interp(MIDGRAY ** (256 / 563), grays, np.linspace(0, 100, 17))
        middle = ((lightness + 16) / 116) ** 3
        signal = np.minimum(CAMERA_LIGHT / MIDGRAY * middle, 1) ** (1 / 2.4)
        films.append(export_camera(
            f"fujifilm_xt4_{name.lower().replace(' ', '_')}", f"Fujifilm X-T4 {name}", "still", rec2020, signal, screen,
            table,
        ))

    return films


def export_core():
    parts, papers = [floats(STANDARD_OBSERVER_CMFS[:])], []

    for light in ("D50", "K75P", "TH-KG3"):
        parts.append(floats(standard_illuminant(light)))

    parts.append(floats(custom_dichroic_filters.filters))

    for stock in PAPERS:
        profile = load(stock)
        info, model = profile["info"], profile["data"]["density_curves_model"]
        _, _, dyes, sensitivity = three_layers(profile)
        parts += [
            floats(np.nan_to_num(10**sensitivity)),
            floats(np.nan_to_num(dyes)),
            floats(base_density(profile, dyes)),
            *(floats(np.resize(model[name], (3, 3))) for name in ("centers", "amplitudes", "sigmas")),
        ]
        papers.append({
            "id": stock, "name": info["name"], "mono": is_mono(profile), "light": info["viewing_illuminant"],
        })

    (NEXT / "core.bin").write_bytes(b"".join(parts))

    return papers


def reference_colors():
    """Scene colours: grays over nine stops, plus saturated and skin-like patches at three exposures."""
    grays = [[MIDGRAY * 2.0**ev] * 3 for ev in np.linspace(-5, 4, 19)]
    patches = [
        [0.40, 0.21, 0.14], [0.56, 0.31, 0.22], [0.12, 0.06, 0.04], [0.11, 0.19, 0.34], [0.10, 0.15, 0.05],
        [0.23, 0.22, 0.44], [0.13, 0.51, 0.41], [0.70, 0.20, 0.03], [0.05, 0.10, 0.39], [0.54, 0.08, 0.12],
        [0.11, 0.04, 0.14], [0.35, 0.50, 0.05], [0.77, 0.37, 0.02], [0.02, 0.05, 0.29], [0.06, 0.30, 0.06],
        [0.44, 0.03, 0.04], [0.85, 0.57, 0.01], [0.50, 0.09, 0.30], [0.00, 0.24, 0.38],
    ]
    colors = grays + [[c * 2.0**ev for c in patch] for ev in (-1.5, 0, 1.0) for patch in patches]

    return np.array(colors)[None]


def fit_error(profile):
    """Largest difference between the curves in the table, which the app uses, and the fitted ones."""
    data, model = profile["data"], profile["data"]["density_curves_model"]
    centers, amplitudes, sigmas = (array(model[name]) for name in ("centers", "amplitudes", "sigmas"))
    distance = (array(data["log_exposure"])[:, None, None] - centers) / sigmas
    sign = 1 if profile["info"]["type"] == "negative" else -1
    fitted = (amplitudes * norm.cdf(sign * distance)).sum(axis=2)

    return np.abs(fitted - three_layers(profile)[0]).max()


def export_reference():
    colors = reference_colors()
    out = {"input": np.round(colors[0], 6).tolist(), "cases": []}
    # spektrafilm leaves it to its automatic exposure that a gray card exposes the layers to 1. That depends on the
    # whole picture, so it is off here, and this fixed scale does the same.
    scale = _illuminant_to_xy("D65")[1] / MIDGRAY
    FilmingStage._midgray_autoexposure_scale = lambda *_: scale

    def run(film, paper, **change):
        params = init_params()
        profile = load(film)
        params.film = profile_from_dict(profile)
        params.settings.rgb_to_raw_method = SPECTRA
        params.io.input_color_space, params.io.input_cctf_decoding = "sRGB", False
        params.io.output_gamut_compress = OutputGamutCompressSpec(
            algorithm="oklch", knee=(0.0, 1.0, 6.0), lightness_compression=None
        )
        params.camera.auto_exposure = False
        params.camera.exposure_compensation_ev = change.get("film_ev", 0.0)
        params.debug.deactivate_spatial_effects = params.debug.deactivate_stochastic_effects = True

        if paper:
            params.print = profile_from_dict(load(paper))
            params.settings.neutral_print_filters_from_database = False
            cyan, magenta, yellow = neutral_filters(film, paper)
            params.enlarger.c_filter_neutral = cyan
            params.enlarger.m_filter_neutral = magenta + change.get("magenta", 0.0)
            params.enlarger.y_filter_neutral = yellow + change.get("yellow", 0.0)
        else:
            params.workflow.route = "input > film > scan"

        params = digest_params(params)
        couplers = params.film_render.dir_couplers
        m = coupler_matrix(film, profile)
        couplers.amount = change.get("couplers", 1.0)
        couplers.gamma_samelayer_rgb = tuple(np.diag(m))
        couplers.gamma_interlayer_r_to_gb = (m[0, 1], m[0, 2])
        couplers.gamma_interlayer_g_to_rb = (m[1, 0], m[1, 2])
        couplers.gamma_interlayer_b_to_rg = (m[2, 0], m[2, 1])
        # Leaves out that couplers run out in dense areas. It changes little, and the app does without it.
        couplers.langmuir_donor_k_rgb = couplers.langmuir_receiver_k_rgb = (np.inf, np.inf, np.inf)
        result = simulate(colors * scale, params, digest_params_first=False)[0]
        out["cases"].append({"film": film, "paper": paper, "change": change, "srgb": np.round(result, 5).tolist()})

    for film in FILMS:
        profile = load(film)
        info = profile["info"]

        # spektrafilm knows nothing about infrared.
        if is_mono(profile) or film == INFRARED_FILM:
            continue

        # spektrafilm only uses fitted curves. Where they are not good enough, there is nothing to compare with.
        if (error := fit_error(profile)) > MAX_FIT_ERROR:
            print(f"{info['name']}: no reference, the fitted curves are off by {error:.3f} D")
            continue

        run(film, info["target_print"] if info["type"] == "negative" else None)

    run("kodak_portra_400", "kodak_portra_endura", film_ev=2.0)
    run("kodak_portra_400", "kodak_2383", magenta=8.0, yellow=-6.0)
    run("kodak_portra_400", "kodak_portra_endura", couplers=0.3)
    FIXTURES.mkdir(parents=True, exist_ok=True)

    with open(FIXTURES / "reference.json", "w") as file:
        json.dump(out, file)

    print("wrote", len(out["cases"]), "reference cases")


def write_manifest(version, papers, films):
    """One line per film and paper."""
    facts = json.dumps({"version": version, "tcSize": TC_SIZE, "grainSamples": GRAIN_SAMPLES})[1:-1]
    lists = [
        f'"{name}": [\n' + ",\n".join(f"  {json.dumps(item)}" for item in items) + "\n]"
        for name, items in (("papers", papers), ("films", films))
    ]
    (SOURCE / "manifest.json").write_text("{" + ",\n".join([facts, *lists]) + "}\n")


def main():
    SOURCE.mkdir(parents=True, exist_ok=True)

    if "--reference" in sys.argv:
        export_reference()
        return

    NEXT.mkdir(parents=True, exist_ok=True)
    papers, films = export_core(), [*(export_film(stock) for stock in FILMS), arri_alexa(), hasselblad_x2d(), *fujifilm_xt4()]
    data = b"".join(path.read_bytes() for path in sorted(NEXT.glob("*.bin")))
    version = hashlib.sha256(data).hexdigest()[:12]

    for old in PUBLIC.glob("[0-9a-f]" * 12):
        shutil.rmtree(old)

    NEXT.rename(PUBLIC / version)
    write_manifest(version, papers, films)
    print("exported", len(films), "films,", len(PAPERS), "papers,", len(data) // 1024, "KB")


if __name__ == "__main__":
    main()
