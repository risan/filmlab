import { stockUrl } from "./stock-url";
import { filmInfo, parseCore, parseFilm } from "./stocks";
import type { CoreData, FilmData } from "./types";

const films = new Map<string, Promise<FilmData>>();
let core: Promise<CoreData> | undefined;

/** Messages of the errors below. They come from a worker, which can only pass on text. */
export const FILM_UNAVAILABLE = "film unavailable";
/** The site was updated while this page was open, and the data for this older page is gone. */
export const FILM_OUTDATED = "film outdated";

async function fetchStock(name: string): Promise<ArrayBuffer> {
  const response = await fetch(stockUrl(name)).catch(() => undefined);

  if (!response?.ok) {
    throw new Error(response?.status === 404 ? FILM_OUTDATED : FILM_UNAVAILABLE);
  }

  return response.arrayBuffer();
}

export function loadFilm(id: string): Promise<FilmData> {
  let film = films.get(id);

  if (!film) {
    film = fetchStock(id).then((buffer) => parseFilm(filmInfo(id), buffer));
    film.catch(() => films.delete(id));
    films.set(id, film);
  }

  return film;
}

export function loadCore(): Promise<CoreData> {
  if (!core) {
    core = fetchStock("core").then(parseCore);
    core.catch(() => {
      core = undefined;
    });
  }

  return core;
}
