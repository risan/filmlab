import { filmInfo, parseCore, parseFilm, STOCK_VERSION } from "./stocks";
import type { CoreData, FilmData } from "./types";

const films = new Map<string, Promise<FilmData>>();
let core: Promise<CoreData> | undefined;

async function fetchStock(name: string): Promise<ArrayBuffer> {
  const response = await fetch(`/stocks/${name}.bin?v=${STOCK_VERSION}`);

  if (!response.ok) {
    throw new Error(`Could not load film data (${response.status})`);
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
