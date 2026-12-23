import { paperFor } from "./engine/film-model";
import type { NumericKey, Settings } from "./engine/settings";
import { filmInfo, LAB_SCAN } from "./engine/stocks";
import type { FilmInfo } from "./engine/types";

/** What the photo is made with: the film, and the paper it is printed on, LAB_SCAN, or null for slides. */
type Fits = (film: FilmInfo, paper: string | null) => boolean;

const inColor: Fits = (film) => !film.mono;
const negative: Fits = (_film, paper) => paper !== null;
const colorNegative: Fits = (film, paper) => paper !== null && !film.mono;
const onPaper: Fits = (_film, paper) => paper !== null && paper !== LAB_SCAN;

/** How a slider is presented. Ranges and defaults live with the engine's settings. */
export interface Control {
  key: NumericKey;
  label: string;
  hint?: string;
  unit?: string;
  /** Controls that would do nothing for the current film are not shown. */
  fits?: Fits;
}

export interface ControlGroup {
  title: string;
  about: string;
  controls: Control[];
  /** Has the choice between a lab scan and photo papers. */
  paper?: boolean;
}

export function shownControls(controls: Control[], settings: Settings): Control[] {
  const film = filmInfo(settings.film);
  const paper = paperFor(film, settings);

  return controls.filter(({ fits }) => !fits || fits(film, paper));
}

export const BASIC: Control[] = [
  { key: "strength", label: "Strength", unit: "%" },
  { key: "brightness", label: "Brightness" },
  { key: "contrast", label: "Contrast" },
  { key: "highlights", label: "Highlights" },
  { key: "shadows", label: "Shadows" },
  { key: "saturation", label: "Saturation", fits: inColor },
  { key: "warmth", label: "Warmth" },
  { key: "grain", label: "Grain", unit: "%" },
];

export const PRO: ControlGroup[] = [
  {
    title: "Photo",
    about: "Prepares the phone photo before it reaches the film.",
    controls: [
      {
        key: "flatten",
        label: "Undo phone contrast",
        unit: "%",
        hint: "Phones add contrast. Film needs the light of the real scene. Not used for RAW.",
      },
      { key: "tint", label: "Tint", hint: "Left is greener, right is pinker." },
      {
        key: "lights",
        label: "Brighter lamps",
        unit: "EV",
        hint: "Gives back brightness that the phone cut off. More glow around lights.",
      },
    ],
  },
  {
    title: "Exposure and development",
    about: "How much light the film gets, and how long it is developed.",
    controls: [
      {
        key: "filmExposure",
        label: "Film exposure",
        unit: "EV",
        hint: "Negatives are scanned or printed to the same brightness, so you see what the film does with more or less light. Slides get lighter or darker.",
      },
      {
        key: "development",
        label: "Development",
        unit: "%",
        hint: "Longer development gives more contrast and colour.",
      },
      { key: "redSpeed", label: "Red layer speed", unit: "EV", fits: inColor },
      { key: "greenSpeed", label: "Green layer speed", unit: "EV", fits: inColor },
      { key: "blueSpeed", label: "Blue layer speed", unit: "EV", fits: inColor },
    ],
  },
  {
    title: "Dye couplers",
    about:
      "Developed areas hold back their neighbours. This gives film its clean colours and crisp edges.",
    controls: [
      { key: "couplers", label: "Amount", unit: "%", fits: inColor },
      { key: "couplerRadius", label: "Reach", unit: "µm", fits: inColor },
    ],
  },
  {
    title: "Scan or print",
    about: "A lab scans the negative, or prints it on photo paper with an enlarger.",
    paper: true,
    controls: [
      { key: "shadowContrast", label: "Shadow contrast", fits: negative },
      { key: "highlightContrast", label: "Highlight contrast", fits: negative },
      { key: "filterCyan", label: "Cyan filter", unit: "CC", fits: colorNegative },
      { key: "filterMagenta", label: "Magenta filter", unit: "CC", fits: colorNegative },
      { key: "filterYellow", label: "Yellow filter", unit: "CC", fits: colorNegative },
      {
        key: "preflash",
        label: "Preflash",
        fits: onPaper,
        hint: "A short even flash on the paper. Softens the highlights.",
      },
    ],
  },
  {
    title: "Grain",
    about: "The amount comes from each film's data sheet. Set it under Look.",
    controls: [
      { key: "grainSize", label: "Size", unit: "%" },
      {
        key: "grainColor",
        label: "Colour",
        unit: "%",
        fits: inColor,
        hint: "At zero, grain is only light and dark.",
      },
    ],
  },
  {
    title: "Halation and sharpness",
    about:
      "Bright light bounces off the back of the film and returns as a glow, red on colour film.",
    controls: [
      { key: "halation", label: "Halation", unit: "%" },
      { key: "halationSize", label: "Glow size", unit: "%" },
      {
        key: "halationWarmth",
        label: "Glow colour",
        fits: inColor,
        hint: "Left is yellower, right is redder.",
      },
      {
        key: "softness",
        label: "Softness",
        unit: "%",
        hint: "Light spreads a little inside the film. Below zero sharpens instead.",
      },
    ],
  },
  {
    title: "Levels",
    about: "How the finished picture is turned into a file.",
    controls: [
      {
        key: "levels",
        label: "Full black and white",
        unit: "%",
        hint: "At zero you keep the dull black and white of the real print or slide.",
      },
    ],
  },
];
