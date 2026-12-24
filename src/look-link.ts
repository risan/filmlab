import { DEFAULTS, RANGES, sanitizeSettings, type Settings } from "./engine/settings";
import { FILM_IDS, PAPER_IDS } from "./engine/stocks";
import { cleanName } from "./presets";

/**
 * A look as a link, such as /#look=3&film=kodak_gold_200&warmth=12. Browsers never send the part after # to a server.
 * It only holds what differs from the defaults. When a default changes, raise the version, and read older links with
 * the defaults of their time: a link that somebody has shared must keep its look.
 */
const VERSION = "3";

export interface LinkedLook {
  name: string;
  settings: Settings;
}

export function lookHash(settings: Settings, name = ""): string {
  const changed = (Object.keys(DEFAULTS) as (keyof Settings)[]).filter(
    (key) => key !== "film" && settings[key] !== DEFAULTS[key],
  );
  const values = new URLSearchParams([
    ["look", VERSION],
    ...(name ? [["name", name]] : []),
    ["film", settings.film],
    ...changed.map((key) => [key, String(settings[key])]),
  ]);

  // Commas are allowed there, and keep the link of a curve short.
  return `#${values.toString().replaceAll("%2C", ",")}`;
}

/**
 * Nothing when the address holds no look, and "unreadable" for a damaged one or one of a later version. Half of a look
 * is another look, so a single wrong value is enough for that.
 */
export function readLook(hash: string): LinkedLook | "unreadable" | undefined {
  const values = new URLSearchParams(hash.slice(1));

  if (!values.has("look")) {
    return undefined;
  }

  const { look, name, ...input } = Object.fromEntries(values);
  const isNumber = (key: string) => Object.hasOwn(RANGES, key);
  const settings = sanitizeSettings(
    Object.fromEntries(
      Object.entries(input).map(([key, value]) => [key, isNumber(key) ? Number(value) : value]),
    ),
    FILM_IDS,
    PAPER_IDS,
  );
  const isIntact = Object.entries(input).every(([key, value]) => {
    const read = Object.hasOwn(DEFAULTS, key) ? settings[key as keyof Settings] : undefined;

    return isNumber(key) ? value.trim() !== "" && Number(value) === read : value === read;
  });

  // Something that is there twice would hide the first one.
  if (look !== VERSION || !input.film || !isIntact || new Set(values.keys()).size < values.size) {
    return "unreadable";
  }

  return { name: cleanName(name), settings };
}
