import { DEFAULTS, fromFirstVersion, sanitizeSettings, type Settings } from "./engine/settings";
import { FILM_IDS, PAPER_IDS } from "./engine/stocks";

export interface Preset {
  name: string;
  settings: Settings;
}

const look = (name: string, change: Partial<Settings>): Preset => ({
  name,
  settings: { ...DEFAULTS, ...change },
});

export const BUILT_IN: Preset[] = [
  look("Portra, overexposed", {
    film: "kodak_portra_400",
    filmExposure: 2,
    brightness: 0.25,
    contrast: -15,
  }),
  look("Holiday gold", { film: "kodak_gold_200", filmExposure: 1, warmth: 12 }),
  look("Neon night", { film: "cinestill_800t", halation: 160, warmth: -18, grain: 130 }),
  look("Cinema print", { film: "kodak_vision3_500t", paper: "kodak_2383", contrast: -10 }),
  look("Airy wedding", {
    film: "fujifilm_pro_400h",
    filmExposure: 2,
    brightness: 0.4,
    contrast: -20,
  }),
  look("Faded album", {
    film: "kodak_ultramax_400",
    paper: "kodak_ektacolor_edge",
    levels: 0,
    contrast: -25,
    preflash: 30,
    grain: 160,
  }),
  look("Gritty black and white", { film: "kodak_tri_x_400", contrast: 25, grain: 150 }),
];

const FILE_KIND = "filmlab-presets";
const FILE_VERSION = 4;
/** Older files hold fewer settings. */
const READABLE: unknown[] = [1, 2, 3, FILE_VERSION];
const MAX_NAME = 60;
export const MAX_PRESETS = 1000;
/** In bytes. A thousand presets with the longest names and all curves need less than 4 MB. */
export const PRESET_FILE_LIMIT = 5_000_000;

export function cleanName(name: unknown): string {
  return typeof name === "string" ? name.trim().slice(0, MAX_NAME) : "";
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads presets from saved data or an imported file. Damaged entries are left out. */
export function parsePresets(text: string): Preset[] {
  const data: unknown = JSON.parse(text);

  if (
    !isObject(data) ||
    data.kind !== FILE_KIND ||
    !READABLE.includes(data.version) ||
    !Array.isArray(data.presets) ||
    data.presets.length > MAX_PRESETS
  ) {
    throw new TypeError("This is not a preset file");
  }

  const isFirst = data.version === 1;

  return data.presets.flatMap((entry: unknown) => {
    if (!isObject(entry) || !isObject(entry.settings)) {
      return [];
    }

    const name = cleanName(entry.name);
    const { film } = entry.settings;

    // Without a film we know, it would become the default film and could replace a good preset.
    if (!name || typeof film !== "string" || !FILM_IDS.has(film)) {
      return [];
    }

    const settings = sanitizeSettings(entry.settings, FILM_IDS, PAPER_IDS);

    return [{ name, settings: isFirst ? fromFirstVersion(settings) : settings }];
  });
}

export function serializePresets(presets: Preset[]): string {
  return JSON.stringify({ kind: FILE_KIND, version: FILE_VERSION, presets }, null, 2);
}

/** Adds presets to a list. One with the same name is replaced. */
export function mergePresets(current: Preset[], added: Preset[]): Preset[] {
  const byName = new Map([...current, ...added].map((preset) => [preset.name, preset]));

  return [...byName.values()];
}
