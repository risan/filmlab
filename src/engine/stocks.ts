import manifest from "./data/manifest.json";
import { TABLE_VALUES } from "./camera-table";
import type { CoreData, FilmData, FilmInfo, PaperData, PaperInfo } from "./types";

/** Folder of the data files. It changes with them, so an old open page can never read new files. */
export const STOCK_VERSION = manifest.version;
export const TC_SIZE = manifest.tcSize;
export const GRAIN_SAMPLES = manifest.grainSamples;
export const WAVELENGTHS = 81;
export const EXPOSURE_STEPS = 256;

export const FILMS = manifest.films as unknown as FilmInfo[];
export const PAPERS = manifest.papers as PaperInfo[];
export const FILM_IDS: ReadonlySet<string> = new Set(FILMS.map((film) => film.id));
/** Stands in for a paper when the negative is scanned by a photo lab and never printed. */
export const LAB_SCAN = "lab_scan";
export const PAPER_IDS: ReadonlySet<string> = new Set([
  LAB_SCAN,
  ...PAPERS.map((paper) => paper.id),
]);

const filmsById = new Map(FILMS.map((film) => [film.id, film]));

export function filmInfo(id: string): FilmInfo {
  const film = filmsById.get(id);

  if (!film) {
    throw new Error(`Unknown film: ${id}`);
  }

  return film;
}

/** Reads consecutive arrays from one binary file. */
class Reader {
  private offset = 0;

  constructor(private readonly buffer: ArrayBuffer) {}

  floats(count: number): Float32Array {
    const values = new Float32Array(this.buffer.slice(this.offset, this.offset + count * 4));
    this.offset += count * 4;

    return values;
  }

  /** A cut-off or outdated file must not turn into wrong colours. */
  finish(): void {
    if (this.offset !== this.buffer.byteLength) {
      throw new Error("The film data has the wrong size");
    }
  }

  /** Numbers of 16 bits, or half floats. */
  halves(count: number): Uint16Array<ArrayBuffer> {
    const values = new Uint16Array(this.buffer.slice(this.offset, this.offset + count * 2));
    this.offset += count * 2;

    return values;
  }
}

export function parseFilm(info: FilmInfo, buffer: ArrayBuffer): FilmData {
  const reader = new Reader(buffer);
  const film = {
    info,
    exposure: reader.halves(TC_SIZE * TC_SIZE * 3),
    density: reader.floats(EXPOSURE_STEPS * 3),
    grain: reader.floats(GRAIN_SAMPLES * 3),
    dyes: reader.floats(WAVELENGTHS * 3),
    base: reader.floats(WAVELENGTHS),
    sensitivity: reader.floats(WAVELENGTHS * 3),
    ...(info.table && { table: reader.halves(TABLE_VALUES) }),
  };
  reader.finish();

  return film;
}

export function parseCore(buffer: ArrayBuffer): CoreData {
  const reader = new Reader(buffer);
  const cmfs = reader.floats(WAVELENGTHS * 3);
  const lights = {
    D50: reader.floats(WAVELENGTHS),
    K75P: reader.floats(WAVELENGTHS),
    "TH-KG3": reader.floats(WAVELENGTHS),
  };
  const enlargerFilters = reader.floats(WAVELENGTHS * 3);
  const papers: Record<string, PaperData> = {};

  for (const info of PAPERS) {
    papers[info.id] = {
      info,
      sensitivity: reader.floats(WAVELENGTHS * 3),
      dyes: reader.floats(WAVELENGTHS * 3),
      base: reader.floats(WAVELENGTHS),
      centers: reader.floats(9),
      amplitudes: reader.floats(9),
      sigmas: reader.floats(9),
    };
  }

  reader.finish();

  return { cmfs, lights, enlargerFilters, papers };
}
