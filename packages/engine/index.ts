import type { Crop } from "../../src/engine/crop";
import { Engine } from "../../src/engine/engine";
import { DEFAULTS, sanitizeSettings, type Settings } from "../../src/engine/settings";
import { FILM_IDS, filmInfo, PAPER_IDS } from "../../src/engine/stocks";
import { exportPhoto, type ExportOptions } from "../../src/io/export";

export { WHOLE, type Crop } from "../../src/engine/crop";
export { Engine, type Layout, type Look, type Photo, type Stage } from "../../src/engine/engine";
export { AUTO_PAPER, DEFAULTS, RANGES, type Range, type Settings } from "../../src/engine/settings";
export { FILMS, LAB_SCAN, PAPERS } from "../../src/engine/stocks";
export type { FilmInfo, PaperInfo } from "../../src/engine/types";
export { exportPhoto, type ExportOptions, type FileFormat } from "../../src/io/export";

export interface DevelopOptions extends Partial<ExportOptions> {
  crop?: Crop;
  /** Another number gives another grain pattern. */
  seed?: number;
}

let engine: Engine | undefined;
/** The graphics card draws one photo at a time. */
let last: Promise<unknown> = Promise.resolve();

/** Gives a photo the look of a film. Settings that are left out keep their usual value. */
export function develop(
  photo: Blob,
  settings: Partial<Settings> = {},
  { crop, seed = 1, ...options }: DevelopOptions = {},
): Promise<Blob> {
  const run = async () => {
    // Says so when there is no such film, instead of using another one.
    if (settings.film !== undefined) {
      filmInfo(settings.film);
    }

    engine ??= new Engine(document.createElement("canvas"));
    // RAW files are only known by their name.
    const file = photo instanceof File ? photo : new File([photo], "photo", { type: photo.type });

    const look = sanitizeSettings({ film: DEFAULTS.film, ...settings }, FILM_IDS, PAPER_IDS);

    return exportPhoto(engine, { id: "photo", file, seed, crop }, look, {
      format: "jpeg",
      quality: 92,
      longSide: 0,
      removePlace: true,
      ...options,
    });
  };
  const result = last.then(run);
  last = result.catch(() => {});

  return result;
}
