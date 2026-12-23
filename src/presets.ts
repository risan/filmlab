import { DEFAULTS, sanitizeSettings, type Settings } from "./engine/settings";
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
    levels: 0,
    contrast: -25,
    preflash: 30,
    grain: 160,
  }),
];

const FILE_KIND = "filmsim-presets";
const MAX_NAME = 60;

function cleanName(name: unknown): string {
  return typeof name === "string" ? name.trim().slice(0, MAX_NAME) : "";
}

/** Reads presets from saved data or an imported file. Damaged entries are left out. */
export function parsePresets(text: string): Preset[] {
  const data: unknown = JSON.parse(text);
  const list = typeof data === "object" && data !== null && "presets" in data ? data.presets : data;

  if (!Array.isArray(list)) {
    throw new TypeError("This file has no presets");
  }

  return list.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null || !("settings" in entry)) {
      return [];
    }

    const name = cleanName("name" in entry ? entry.name : "");

    return name ? [{ name, settings: sanitizeSettings(entry.settings, FILM_IDS, PAPER_IDS) }] : [];
  });
}

export function serializePresets(presets: Preset[]): string {
  return JSON.stringify({ kind: FILE_KIND, version: 1, presets }, null, 2);
}

/** Adds presets to a list. One with the same name is replaced. */
export function mergePresets(current: Preset[], added: Preset[]): Preset[] {
  const byName = new Map([...current, ...added].map((preset) => [preset.name, preset]));

  return [...byName.values()];
}
