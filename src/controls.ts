import type { IconName } from "./ui/kit/icons";
import { MIX_HUES } from "./engine/edit";
import { unusedControls } from "./engine/film-model";
import {
  AUTO_PAPER,
  CURVE_KEYS,
  DEFAULTS,
  MIX_COLORS,
  TONES,
  type NumericKey,
  type Settings,
} from "./engine/settings";

/** How a slider is presented. Ranges and defaults live with the engine's settings. */
export interface Control {
  key: NumericKey;
  label: string;
  hint?: string;
  unit?: string;
  /** CSS colours from left to right that show what the slider does. */
  colors?: string;
  /** The part of its group that it belongs to. */
  part?: string;
}

export interface ControlGroup {
  title: string;
  icon: IconName;
  about?: string;
  controls: Control[];
  /** Something else than sliders: a choice of papers, tone curves, or colours to pick from the photo. */
  tool?: "paper" | "curves" | "mixer";
  /** A long group shows the sliders of one part at a time. */
  parts?: { name: string; color: string }[];
  /** Open from the start. */
  open?: boolean;
}

export const isChanged = (settings: Settings, keys: (keyof Settings)[]): boolean =>
  keys.some((key) => settings[key] !== DEFAULTS[key]);

export const keysOf = (controls: Control[]): NumericKey[] => controls.map(({ key }) => key);

/** Controls that would do nothing for the current film are not shown. */
export function shownControls(controls: Control[], settings: Settings): Control[] {
  const unused = unusedControls(settings);

  return controls.filter(({ key }) => !unused.has(key));
}

/** Belongs to the choice of the film. */
export const FILM: Control[] = [
  { key: "strength", label: "Strength", unit: "%" },
  { key: "grain", label: "Grain", unit: "%" },
];

/** A colour with this hue in degrees. The stylesheet says how light and how strong each kind is. */
const color = (hue: number, kind: "clear" | "gray" | "deep" | "pale" = "clear") =>
  `oklch(var(--hue-${kind}) ${(hue + 360) % 360})`;
const RAINBOW = Array.from({ length: 13 }, (_, i) => color(i * 30)).join(", ");

export const EDIT: ControlGroup[] = [
  {
    title: "Light",
    icon: "light",
    open: true,
    controls: [
      { key: "brightness", label: "Brightness" },
      { key: "contrast", label: "Contrast" },
      { key: "highlights", label: "Highlights" },
      { key: "shadows", label: "Shadows" },
      { key: "whites", label: "Whites" },
      { key: "blacks", label: "Blacks" },
    ],
  },
  {
    title: "Colour",
    icon: "color",
    open: true,
    controls: [
      { key: "warmth", label: "Warmth", colors: "var(--track-warmth)" },
      { key: "tint", label: "Tint", colors: "var(--track-tint)" },
      {
        key: "vibrance",
        label: "Vibrance",
        colors: "var(--track-saturation)",
        hint: "Changes pale colours the most. Strong ones stay natural.",
      },
      { key: "saturation", label: "Saturation", colors: "var(--track-saturation)" },
    ],
  },
  {
    title: "Curves",
    icon: "curves",
    about: "Left is dark, right is bright. Pull the line up to make those tones lighter.",
    tool: "curves",
    controls: [],
  },
  {
    title: "Colour mixer",
    icon: "mixer",
    about: "Changes one colour and leaves the others alone.",
    tool: "mixer",
    parts: MIX_COLORS.map((name) => ({ name, color: color(MIX_HUES[name]) })),
    controls: MIX_COLORS.flatMap((part): Control[] => {
      const hue = MIX_HUES[part];

      return [
        {
          key: `mix${part}Hue`,
          part,
          label: `${part} hue`,
          colors: [-30, 0, 30].map((turn) => color(hue + turn)).join(", "),
        },
        {
          key: `mix${part}Saturation`,
          part,
          label: `${part} saturation`,
          colors: `${color(hue, "gray")}, ${color(hue)}`,
        },
        {
          key: `mix${part}Lightness`,
          part,
          label: `${part} lightness`,
          colors: `${color(hue, "deep")}, ${color(hue)}, ${color(hue, "pale")}`,
        },
      ];
    }),
  },
  {
    title: "Colour grading",
    icon: "grading",
    about: "Gives dark, middle and bright tones a tint of their own. Choose an amount, then a hue.",
    parts: [
      { name: "Shadows", color: "var(--tone-shadows)" },
      { name: "Midtones", color: "var(--tone-midtones)" },
      { name: "Highlights", color: "var(--tone-highlights)" },
    ],
    controls: [
      ...TONES.flatMap((part): Control[] => [
        { key: `tone${part}Amount`, part, label: `${part} amount` },
        { key: `tone${part}Hue`, part, label: `${part} hue`, unit: "°", colors: RAINBOW },
        { key: `tone${part}Lightness`, part, label: `${part} lightness` },
      ]),
      {
        key: "toneBalance",
        label: "Balance",
        hint: "To the right, more of the picture counts as bright.",
      },
    ],
  },
  {
    title: "Effects",
    icon: "effects",
    controls: [
      {
        key: "clarity",
        label: "Clarity",
        hint: "Stronger or softer contrast around larger shapes.",
      },
      { key: "vignette", label: "Vignette", hint: "Left makes the corners darker, right lighter." },
      { key: "vignetteSize", label: "Vignette start", hint: "How far from the middle it begins." },
      {
        key: "leak",
        label: "Light leak",
        hint: "Light that got into an old camera and onto the film.",
      },
      { key: "leakPlace", label: "Leak place", hint: "Moves the leak around the photo." },
      {
        key: "dust",
        label: "Dust and scratches",
        hint: "White on negatives, dark on slides, and different on each photo.",
      },
    ],
  },
];

export const DARKROOM: ControlGroup[] = [
  {
    title: "Light of the scene",
    icon: "scene",
    about: "Turns the finished phone photo back into the light that the film would have seen.",
    controls: [
      {
        key: "flatten",
        label: "Undo phone contrast",
        unit: "%",
        hint: "Phones add contrast. Film needs the light of the real scene. Not used for RAW.",
      },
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
    icon: "exposure",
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
      { key: "redSpeed", label: "Red layer speed", unit: "EV" },
      { key: "greenSpeed", label: "Green layer speed", unit: "EV" },
      { key: "blueSpeed", label: "Blue layer speed", unit: "EV" },
    ],
  },
  {
    title: "Dye couplers",
    icon: "couplers",
    about:
      "Developed areas hold back their neighbours. This gives film its clean colours and crisp edges.",
    controls: [
      { key: "couplers", label: "Amount", unit: "%" },
      { key: "couplerRadius", label: "Reach", unit: "µm" },
    ],
  },
  {
    title: "Scan or print",
    icon: "print",
    about: "A lab scans the negative, or prints it on photo paper with an enlarger.",
    tool: "paper",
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
    icon: "grain",
    about: "The amount comes from each film's data sheet. Set it under Film.",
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
    icon: "halation",
    about:
      "Bright light bounces off the back of the film and returns as a glow, red on colour film.",
    controls: [
      { key: "halation", label: "Halation", unit: "%" },
      { key: "halationSize", label: "Glow size", unit: "%" },
      {
        key: "halationWarmth",
        label: "Glow colour",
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
    icon: "levels",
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

/**
 * The values that bring a whole group back to its start. Also those of hidden controls: a reset can bring them back
 * into view, for example when the usual paper returns.
 */
export function resetValues(title: string): Partial<Settings> {
  const { controls, tool } = [...EDIT, ...DARKROOM].find((group) => group.title === title)!;
  const keys = [...keysOf(controls), ...(tool === "curves" ? CURVE_KEYS : [])];

  return {
    ...Object.fromEntries(keys.map((key) => [key, DEFAULTS[key]])),
    ...(tool === "paper" && { paper: AUTO_PAPER }),
  };
}
