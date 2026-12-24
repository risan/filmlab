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

/** Nothing when the address holds no look, and "unreadable" for a damaged one or one of a later version. */
export function readLook(hash: string): LinkedLook | "unreadable" | undefined {
  const values = new URLSearchParams(hash.slice(1));

  if (!values.has("look")) {
    return undefined;
  }

  const film = values.get("film");

  if (values.get("look") !== VERSION || !film || !FILM_IDS.has(film)) {
    return "unreadable";
  }

  const input = Object.fromEntries(
    [...values].map(([key, value]) => [
      key,
      Object.hasOwn(RANGES, key) && value.trim() !== "" ? Number(value) : value,
    ]),
  );

  return {
    name: cleanName(values.get("name")),
    settings: sanitizeSettings(input, FILM_IDS, PAPER_IDS),
  };
}
