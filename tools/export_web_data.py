"""Turn spektrafilm profiles into the small binary files the web app loads.

Also writes reference colours computed by spektrafilm itself, which the app's tests compare against.

Usage: python export_web_data.py [--reference]   (run make_profiles.py first)
"""

import hashlib
import json
import shutil
import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import map_coordinates
from spektrafilm import init_params, simulate
from spektrafilm.config import STANDARD_OBSERVER_CMFS
from spektrafilm.model.color_filters import custom_dichroic_filters
from spektrafilm.model.illuminants import standard_illuminant
from spektrafilm.profiles.io import load_profile, profile_from_dict
from spektrafilm.runtime.params_builder import digest_params
from spektrafilm.utils.gamut_compression import InputGamutCompressSpec, OutputGamutCompressSpec
from spektrafilm.utils.io import read_neutral_print_filters
from spektrafilm.utils.spectral_upsampling import _illuminant_to_xy, compute_hanatos2025_tc_lut

ROOT = Path(__file__).parent.parent
PUBLIC = ROOT / "public" / "stocks"
# Gets its final name, a hash of the content, when all files are there.
NEXT = PUBLIC / "next"
SOURCE = ROOT / "src" / "engine" / "data"
FIXTURES = ROOT / "tests" / "fixtures"
TC_SIZE = 128
OPAQUE = 30.0

FILMS = [
    "kodak_portra_400", "kodak_gold_200", "fujifilm_c200", "fujifilm_velvia_50", "fujifilm_provia_100f",
    "kodak_ektar_100", "cinestill_800t", "fujifilm_xtra_400", "fujifilm_pro_400h",
    "kodak_portra_160", "kodak_portra_800", "kodak_portra_800_push1", "kodak_portra_800_push2",
    "kodak_ultramax_400", "kodak_ektachrome_100", "kodak_kodachrome_64", "fujifilm_velvia_100",
    "kodak_vision3_50d", "kodak_vision3_250d", "kodak_vision3_200t", "kodak_vision3_500t", "kodak_verita_200d",
]
PAPERS = [
    "kodak_portra_endura", "kodak_endura_premier", "kodak_supra_endura", "kodak_ultra_endura",
    "kodak_ektacolor_edge", "fujifilm_crystal_archive_typeii", "kodak_2383", "kodak_2393",
]
# spektrafilm's grain model constants, per red, green and blue layer and per sublayer.
GRAIN_CHANNEL = np.array([1.6, 1.6, 3.2])
GRAIN_SUBLAYER = np.array([2.0, 1.0, 0.5])
GRAIN_UNIFORMITY = np.array([0.97, 0.99, 0.97])
GRAIN_DENSITY_MIN = 0.03
GRAIN_SAMPLES = 64
# Diffuse RMS granularity (x1000, 48 um aperture, density 1.0 above minimum).
# Fujifilm and Kodak slide films: printed in the data sheets.
# Kodak negative films: the sheets print the Print Grain Index instead. Between 4.4x and 8.8x
# magnification that index rises by 22 on the same film, and doubling the magnification doubles the
# visible granularity, so 22 points are a factor of 2. Portra 400 (index 37) is set equal to
# Fujifilm's ISO 400 negative films (RMS 4).
# Cine films, pushed Portra 800 and CineStill 800T: no comparable number is published; estimates.
def from_print_grain_index(index):
    return 4.0 * 2 ** ((index - 37) / 22)


GRANULARITY = {
    "kodak_portra_400": 4.0,
    "kodak_gold_200": from_print_grain_index(44),
    "fujifilm_c200": 4.0,
    "fujifilm_velvia_50": 9.0,
    "fujifilm_provia_100f": 8.0,
    "kodak_ektar_100": from_print_grain_index(16),
    "cinestill_800t": 5.7,
    "fujifilm_xtra_400": 4.0,
    "fujifilm_pro_400h": 4.0,
    "kodak_portra_160": from_print_grain_index(28),
    "kodak_portra_800": from_print_grain_index(48),
    "kodak_portra_800_push1": from_print_grain_index(48) * 1.15,
    "kodak_portra_800_push2": from_print_grain_index(48) * 1.3,
    "kodak_ultramax_400": from_print_grain_index(46),
    "kodak_ektachrome_100": 8.0,
    "kodak_kodachrome_64": 10.0,
    "fujifilm_velvia_100": 8.0,
    "kodak_vision3_50d": 2.6,
    "kodak_vision3_250d": 3.8,
    "kodak_vision3_200t": 3.6,
    "kodak_vision3_500t": 5.0,
    "kodak_verita_200d": 3.8,
}
APERTURE_AREA = np.pi * 24**2


def load_film(stock):
    """A profile of our own from tools/data, or one that comes with spektrafilm."""
    own = ROOT / "tools" / "data" / f"{stock}.json"

    return profile_from_dict(json.loads(own.read_text())) if own.exists() else load_profile(stock)


def floats(array):
    return np.ascontiguousarray(array, dtype="<f4").tobytes()


def exposure_lut(profile):
    """Layer exposures for every chromaticity, on spektrafilm's square chromaticity grid."""
    adaptation = profile.hanatos2025_adaptation()
    adaptation.apply_window, adaptation.apply_surface = True, False
    sensitivity = np.nan_to_num(10**profile.data.log_sensitivity)
    lut = compute_hanatos2025_tc_lut(sensitivity, adaptation, InputGamutCompressSpec())
    grid = np.linspace(0, lut.shape[0] - 1, TC_SIZE)
    coords = np.stack(np.meshgrid(grid, grid, indexing="ij"))
    small = np.stack([map_coordinates(lut[..., k], coords, order=3, mode="nearest") for k in range(3)], axis=-1)

    return np.maximum(small, 0)


def grain_variance(profile, density):
    """Density variance times area (D^2 um^2) for a particle area of 1 um^2, sampled over layer density.

    A Poisson number of grains, each developed with probability p, gives a closed form for the noise that
    spektrafilm draws at random.
    """
    layers = np.asarray(profile.data.density_curves_layers)
    top = np.nanmax(layers, axis=0)
    variance = np.zeros((GRAIN_SAMPLES, 3))

    for k in range(3):
        order = np.argsort(density[:, k], kind="stable")
        levels = np.linspace(0, density[:, k].max(), GRAIN_SAMPLES)

        for s in range(3):
            share = top[s, k] / top[:, k].sum()
            low = share * GRAIN_DENSITY_MIN
            layer = np.interp(levels, density[order, k], layers[order, s, k]) + low
            peak = top[s, k] + low
            developed = np.clip(layer / peak, 1e-6, 1 - 1e-6)
            per_area = share / (GRAIN_CHANNEL[k] * GRAIN_SUBLAYER[s])
            variance[:, k] += peak / per_area * layer * (1 - developed * GRAIN_UNIFORMITY[k])

    return variance


def particle_area(stock, density, variance):
    """Particle area in um^2 that gives the published granularity in the green layer."""
    levels = np.linspace(0, density[:, 1].max(), GRAIN_SAMPLES)

    return (GRANULARITY[stock] / 1000) ** 2 * APERTURE_AREA / np.interp(1.0, levels, variance[:, 1])


def export_film(stock):
    profile = load_film(stock)
    data = profile.data
    density = np.asarray(data.density_curves) - np.nanmin(data.density_curves, axis=0)
    channel = np.asarray(data.channel_density, float)
    base = np.asarray(data.base_density, float).copy()
    base[np.isnan(channel).any(1) | np.isnan(base)] = OPAQUE

    variance = grain_variance(profile, density)
    blob = b"".join([
        np.ascontiguousarray(exposure_lut(profile), dtype="<f2").tobytes(),
        floats(density),
        floats(variance),
        floats(np.nan_to_num(channel)),
        floats(base),
        floats(np.nan_to_num(data.log_sensitivity, nan=-9.0, neginf=-9.0)),
    ])
    (NEXT / f"{stock}.bin").write_bytes(blob)
    info = profile.info
    filters = read_neutral_print_filters()
    lookup = "kodak_vision3_500t" if stock == "cinestill_800t" else stock

    return {
        "id": stock,
        "name": info.name,
        "type": info.type,
        "use": info.use,
        "antihalation": info.antihalation,
        "paper": info.target_print,
        "granularity": round(GRANULARITY[stock], 2),
        "grainArea": round(float(particle_area(stock, density, variance)), 5),
        "referenceXy": _illuminant_to_xy(info.reference_illuminant).round(6).tolist(),
        "filters": {} if info.type == "positive" else {
            paper: np.round(filters[paper]["TH-KG3"][lookup], 4).tolist() for paper in PAPERS
        },
    }


def export_core():
    parts, papers = [floats(STANDARD_OBSERVER_CMFS[:])], []

    for light in ("D50", "K75P", "TH-KG3"):
        parts.append(floats(standard_illuminant(light)))

    parts.append(floats(custom_dichroic_filters.filters))

    for stock in PAPERS:
        profile = load_profile(stock)
        data, model = profile.data, profile.data.density_curves_model
        channel = np.asarray(data.channel_density, float)
        base = np.asarray(data.base_density, float).copy()
        base[np.isnan(channel).any(1) | np.isnan(base)] = OPAQUE
        parts += [
            floats(np.nan_to_num(10**data.log_sensitivity)),
            floats(np.nan_to_num(channel)),
            floats(base),
            floats(model.centers), floats(model.amplitudes), floats(model.sigmas),
        ]
        papers.append({"id": stock, "name": profile.info.name, "light": profile.info.viewing_illuminant})

    (NEXT / "core.bin").write_bytes(b"".join(parts))

    return papers


def reference_colors():
    """Scene colours: grays over nine stops, plus saturated and skin-like patches at three exposures."""
    grays = [[0.184 * 2.0**ev] * 3 for ev in np.linspace(-5, 4, 19)]
    patches = [
        [0.40, 0.21, 0.14], [0.56, 0.31, 0.22], [0.12, 0.06, 0.04], [0.11, 0.19, 0.34], [0.10, 0.15, 0.05],
        [0.23, 0.22, 0.44], [0.13, 0.51, 0.41], [0.70, 0.20, 0.03], [0.05, 0.10, 0.39], [0.54, 0.08, 0.12],
        [0.11, 0.04, 0.14], [0.35, 0.50, 0.05], [0.77, 0.37, 0.02], [0.02, 0.05, 0.29], [0.06, 0.30, 0.06],
        [0.44, 0.03, 0.04], [0.85, 0.57, 0.01], [0.50, 0.09, 0.30], [0.00, 0.24, 0.38],
    ]
    colors = grays + [[c * 2.0**ev for c in patch] for ev in (-1.5, 0, 1.0) for patch in patches]

    return np.array(colors)[None]


def export_reference():
    colors = reference_colors()
    out = {"input": np.round(colors[0], 6).tolist(), "cases": []}

    def run(film, paper, **change):
        params = init_params(print_profile=paper or "kodak_portra_endura")
        params.film = load_film(film)
        params.io.input_color_space, params.io.input_cctf_decoding = "sRGB", False
        params.io.scan_film = paper is None
        params.io.output_gamut_compress = OutputGamutCompressSpec(algorithm="oklch")
        params.camera.auto_exposure = False
        params.camera.exposure_compensation_ev = change.get("film_ev", 0.0)
        params.debug.deactivate_spatial_effects = params.debug.deactivate_stochastic_effects = True
        params.enlarger.m_filter_shift = change.get("magenta", 0.0)
        params.enlarger.y_filter_shift = change.get("yellow", 0.0)
        params.film_render.dir_couplers.amount = change.get("couplers", 1.0)

        if stock_filters := (read_neutral_print_filters()[paper]["TH-KG3"]["kodak_vision3_500t"] if film == "cinestill_800t" else None):
            params.settings.neutral_print_filters_from_database = False
            params.enlarger.c_filter_neutral, params.enlarger.m_filter_neutral, params.enlarger.y_filter_neutral = stock_filters

        params = digest_params(params)

        if film == "fujifilm_velvia_50":
            # Same estimate as VELVIA_50_COUPLERS in film-model.ts.
            params.film_render.dir_couplers.gamma_samelayer_rgb = (0.0, 0.0, 0.0)
            params.film_render.dir_couplers.gamma_interlayer_r_to_gb = (0.24, 0.12)
            params.film_render.dir_couplers.gamma_interlayer_g_to_rb = (0.16, 0.12)
            params.film_render.dir_couplers.gamma_interlayer_b_to_rg = (0.12, 0.12)

        result = simulate(colors, params, digest_params_first=False)[0]
        out["cases"].append({"film": film, "paper": paper, "change": change, "srgb": np.round(result, 5).tolist()})

    for film in FILMS:
        info = load_film(film).info
        run(film, None if info.type == "positive" else info.target_print)

    run("kodak_portra_400", "kodak_portra_endura", film_ev=2.0)
    run("kodak_portra_400", "kodak_2383", magenta=8.0, yellow=-6.0)
    run("kodak_portra_400", "kodak_portra_endura", couplers=0.3)
    FIXTURES.mkdir(parents=True, exist_ok=True)

    with open(FIXTURES / "reference.json", "w") as file:
        json.dump(out, file)

    print("wrote", len(out["cases"]), "reference cases")


def main():
    SOURCE.mkdir(parents=True, exist_ok=True)

    if "--reference" in sys.argv:
        export_reference()
        return

    NEXT.mkdir(parents=True, exist_ok=True)
    papers, films = export_core(), [export_film(stock) for stock in FILMS]
    data = b"".join(path.read_bytes() for path in sorted(NEXT.glob("*.bin")))
    version = hashlib.sha256(data).hexdigest()[:12]

    for old in PUBLIC.glob("[0-9a-f]" * 12):
        shutil.rmtree(old)

    NEXT.rename(PUBLIC / version)
    manifest = {"version": version, "tcSize": TC_SIZE, "grainSamples": GRAIN_SAMPLES, "papers": papers, "films": films}

    with open(SOURCE / "manifest.json", "w") as file:
        json.dump(manifest, file, indent=2)
        file.write("\n")

    print("exported", len(FILMS), "films,", len(PAPERS), "papers,", len(data) // 1024, "KB")


if __name__ == "__main__":
    main()
