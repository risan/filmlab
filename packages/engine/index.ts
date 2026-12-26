import { MAX_ANGLE, WHOLE, type Crop } from "../../src/engine/crop";
import { Engine } from "../../src/engine/engine";
import { sanitizeSettings, type Settings } from "../../src/engine/settings";
import { FILM_IDS, PAPER_IDS } from "../../src/engine/stocks";
import { exportPhoto, type ExportOptions } from "../../src/io/export";

export { WHOLE, type Crop } from "../../src/engine/crop";
export { Engine, type Layout, type Look, type Photo, type Stage } from "../../src/engine/engine";
export {
  AUTO_PAPER,
  DEFAULTS,
  FORMATS,
  RANGES,
  type Range,
  type Settings,
} from "../../src/engine/settings";
export { FILMS, LAB_SCAN, PAPERS } from "../../src/engine/stocks";
export type { FilmInfo, PaperInfo } from "../../src/engine/types";
export { exportPhoto, type ExportOptions, type FileFormat } from "../../src/io/export";

export interface DevelopOptions extends Partial<ExportOptions> {
  crop?: Crop;
  /** Another number gives another pattern of grain and dust. The same number always gives the same picture. */
  seed?: number;
}

let engine: Engine | undefined;
/** The graphics card draws one photo at a time. It holds no result, so finished pictures can leave the memory. */
let last: Promise<void> = Promise.resolve();

function check(isRight: boolean, problem: string): void {
  if (!isRight) {
    throw new RangeError(problem);
  }
}

/** Calculations further on trust these values. A wrong one could freeze the page. */
function checkedCrop(crop: Crop): Crop {
  const { turns, flip, angle, x, y, width, height } = { ...WHOLE, ...crop };
  // Numbers like 0.7 + 0.3 are not always exactly 1.
  const edge = 1 + 1e-6;
  check(Number.isSafeInteger(turns), "crop.turns must be a whole number");
  check(Math.abs(angle) <= MAX_ANGLE, `crop.angle must be from -${MAX_ANGLE} to ${MAX_ANGLE}`);
  check(
    x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= edge && y + height <= edge,
    "crop must be a part of the photo, with x, y, width and height from 0 to 1",
  );

  return { turns: ((turns % 4) + 4) % 4, flip, angle, x, y, width, height };
}

function checkedSettings(settings: Partial<Settings>): Settings {
  const result = sanitizeSettings(settings, FILM_IDS, PAPER_IDS);

  for (const key of ["film", "paper", "format"] as const) {
    // Says so when there is no such film, instead of using another one.
    check(
      settings[key] === undefined || settings[key] === result[key],
      `Unknown ${key}: ${settings[key]}`,
    );
  }

  return result;
}

/** Gives a photo the look of a film. Settings that are left out keep their usual value. */
export async function develop(
  photo: Blob,
  settings: Partial<Settings> = {},
  {
    format = "jpeg",
    quality = 92,
    longSide = 0,
    removePlace = true,
    seed = 1,
    crop,
  }: DevelopOptions = {},
): Promise<Blob> {
  // All of this happens before the first wait, so changes that the caller makes later do not count.
  check(["jpeg", "png", "tiff"].includes(format), `Unknown file format: ${format}`);
  check(quality >= 1 && quality <= 100, "quality must be from 1 to 100");
  check(longSide === 0 || (longSide >= 1 && longSide < Infinity), "longSide must be 0 or more");
  check(Number.isFinite(seed), "seed must be a number");
  const look = checkedSettings(settings);
  // RAW files are only known by their name.
  const file = photo instanceof File ? photo : new File([photo], "photo", { type: photo.type });
  const job = { id: "photo", file, seed, crop: crop && checkedCrop(crop) };

  const result = last.then(() => {
    engine ??= new Engine(document.createElement("canvas"));

    return exportPhoto(engine, job, look, { format, quality, longSide, removePlace });
  });
  last = result.then(
    () => {},
    () => {},
  );

  return result;
}
