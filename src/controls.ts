import type { NumericKey } from "./engine/settings";

/** How a slider is presented. Ranges and defaults live with the engine's settings. */
export interface Control {
  key: NumericKey;
  label: string;
  hint?: string;
  unit?: string;
}

export interface ControlGroup {
  title: string;
  about: string;
  controls: Control[];
  /** Only useful for films that are printed on paper. */
  negativeOnly?: boolean;
}

export const BASIC: Control[] = [
  { key: "strength", label: "Strength", unit: "%" },
  { key: "brightness", label: "Brightness" },
  { key: "contrast", label: "Contrast" },
  { key: "highlights", label: "Highlights" },
  { key: "shadows", label: "Shadows" },
  { key: "saturation", label: "Saturation" },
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
        hint: "Negatives are printed to the same brightness, so you see what the film does with more or less light. Slides get lighter or darker.",
      },
      {
        key: "development",
        label: "Development",
        unit: "%",
        hint: "Longer development gives more contrast and colour.",
      },
      { key: "redSpeed", label: "Red layer speed", unit: "EV" },
      { key: "greenSpeed", label: "Green layer speed", unit: "EV" },
      { key: "blueSpeed", label: "Blue layer speed", unit: "EV" },
    ],
  },
  {
    title: "Dye couplers",
    about:
      "Developed areas hold back their neighbours. This gives film its clean colours and crisp edges.",
    controls: [
      { key: "couplers", label: "Amount", unit: "%" },
      { key: "couplerRadius", label: "Reach", unit: "µm" },
    ],
  },
  {
    title: "Print",
    about: "The negative is printed on photo paper with an enlarger.",
    negativeOnly: true,
    controls: [
      { key: "shadowContrast", label: "Shadow contrast" },
      { key: "highlightContrast", label: "Highlight contrast" },
      { key: "filterCyan", label: "Cyan filter", unit: "CC" },
      { key: "filterMagenta", label: "Magenta filter", unit: "CC" },
      { key: "filterYellow", label: "Yellow filter", unit: "CC" },
      {
        key: "preflash",
        label: "Preflash",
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
        hint: "At zero, grain is only light and dark.",
      },
    ],
  },
  {
    title: "Halation and sharpness",
    about: "Bright light bounces off the back of the film and returns as a red glow.",
    controls: [
      { key: "halation", label: "Halation", unit: "%" },
      { key: "halationSize", label: "Glow size", unit: "%" },
      { key: "halationWarmth", label: "Glow colour", hint: "Left is yellower, right is redder." },
      {
        key: "softness",
        label: "Softness",
        unit: "%",
        hint: "Light spreads a little inside the film. Below zero sharpens instead.",
      },
    ],
  },
  {
    title: "Scan",
    about: "How the finished picture is turned into a file.",
    controls: [
      {
        key: "levels",
        label: "Full black and white",
        unit: "%",
        hint: "At zero you keep the dull black and paper white of a real print.",
      },
    ],
  },
];
