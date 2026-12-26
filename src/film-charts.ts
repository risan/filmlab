import type { Series } from "./chart";
import { encodeSrgb } from "./engine/color";
import {
  cameraPicture,
  couplerMatrix,
  CURVE_SIZE,
  filmCurves,
  filmGamma,
  LOG_EXPOSURE_MAX,
  LOG_EXPOSURE_MIN,
} from "./engine/film-model";
import type { Settings } from "./engine/settings";
import { WAVELENGTHS } from "./engine/stocks";
import type { FilmData } from "./engine/types";
import { filmCard } from "./films";

export interface FilmChart {
  title: string;
  about: string;
  x: number[];
  series: Series[];
  xLabel: string;
  yLabel: string;
  xTicks: number[];
}

const LAYERS = [
  { name: "Red", color: "var(--layer-red)" },
  { name: "Green", color: "var(--layer-green)" },
  { name: "Blue", color: "var(--layer-blue)" },
];
const DYES = ["Cyan dye", "Magenta dye", "Yellow dye"];
/** Data sheets stop here too: such a layer sees less than a thousandth of the light. */
const NOT_SENSITIVE = -3.5;
/** What it sees is guessed from the colours of a photo, so there is no curve to show. */
const INFRARED_FILM = "kodak_aerochrome_1443";
const CURVE_STEP = 8;
const wavelengths = Array.from({ length: WAVELENGTHS }, (_, i) => 380 + i * 5);
const curveSamples = Array.from(
  { length: Math.floor((CURVE_SIZE - 1) / CURVE_STEP) + 1 },
  (_, i) => i * CURVE_STEP,
);
const exposures = curveSamples.map(
  (i) => LOG_EXPOSURE_MIN + ((LOG_EXPOSURE_MAX - LOG_EXPOSURE_MIN) * i) / (CURVE_SIZE - 1),
);

/** What the data sheet of a film shows, with the changes that the settings make to it. */
export function filmCharts(film: FilmData, settings: Settings): FilmChart[] {
  const { mono, id } = film.info;
  const { name } = filmCard(id);
  const { final } = filmCurves(film, couplerMatrix(film, settings), filmGamma(film.info, settings));
  // Black and white film has one layer. The engine holds it as three equal ones.
  const layers = (values: (layer: number) => (number | null)[], names?: string[]): Series[] =>
    mono
      ? [{ name: "Film", color: "var(--ink)", values: values(0) }]
      : LAYERS.map((layer, k) => ({ ...layer, name: names?.[k] ?? layer.name, values: values(k) }));
  const spectral = (data: Float32Array, k: number, missing = -Infinity) =>
    wavelengths.map((_, i) => (data[i * 3 + k]! > missing ? data[i * 3 + k]! : null));
  const overWavelengths = {
    x: wavelengths,
    xLabel: "Wavelength (nm)",
    xTicks: [400, 500, 600, 700],
  };

  if (film.info.type === "digital") {
    const show = cameraPicture(film);
    const grays = curveSamples.map((i) =>
      show([final[i * 3]!, final[i * 3 + 1]!, final[i * 3 + 2]!]),
    );

    return [
      {
        title: "Tone curve",
        about: "How bright the camera shows a gray thing with more light. Zero is middle gray.",
        x: exposures,
        series: [
          {
            name: "Signal",
            color: "var(--ink)",
            values: grays.map(([, green]) => encodeSrgb(green)),
          },
        ],
        xLabel: "Log exposure",
        yLabel: "Video signal",
        xTicks: [-4, -2, 0, 2, 4],
      },
    ];
  }

  const charts: FilmChart[] = [
    {
      title: "Characteristic curves",
      about: `How dark ${mono ? "" : "each layer of "}${name} gets with more light. Zero is middle gray.`,
      x: exposures,
      series: layers((k) => curveSamples.map((i) => final[i * 3 + k]!)),
      xLabel: "Log exposure",
      yLabel: "Density",
      xTicks: [-4, -2, 0, 2, 4],
    },
  ];

  if (id !== INFRARED_FILM) {
    charts.push({
      title: "Spectral sensitivity",
      about: `Which colours of light ${mono ? "the film" : "each layer"} reacts to, on a log scale. Zero is the strongest reaction.`,
      series: layers((k) => spectral(film.sensitivity, k, NOT_SENSITIVE)),
      yLabel: "Log sensitivity",
      ...overWavelengths,
    });
  }

  if (!mono) {
    charts.push({
      title: "Dyes",
      about: "Which light each dye in the developed film absorbs.",
      series: layers((k) => spectral(film.dyes, k), DYES),
      yLabel: "Density",
      ...overWavelengths,
    });
  }

  return charts;
}
